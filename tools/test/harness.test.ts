import assert from 'node:assert/strict'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createVirtualClock } from '@msp-live/server'
import type { PartResult } from '../../tests/harness/acceptance.ts'
import { createFakeFetch } from '../../tests/harness/fake-fetch.ts'
import { repositoryRoot, temporaryFolder } from '../../tests/harness/folders.ts'
import { runTestFile } from '../acceptance-run.ts'
import type { FileRun } from '../acceptance-run.ts'

// Runs parts written here as the file of one ID, the way verify does.
async function runParts(code: string, { name = 'PUB-3.test.ts', env = {}, timeoutMs = 60_000 }: { name?: string; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<FileRun> {
  const folder = temporaryFolder('parts')
  const harness = join(repositoryRoot, 'tests/harness')
  writeFileSync(join(folder, name), `import assert from 'node:assert/strict'
import { acceptance, failPart } from ${JSON.stringify(`${harness}/acceptance.ts`)}
import { temporaryFolder } from ${JSON.stringify(`${harness}/folders.ts`)}
import { createFakeFetch } from ${JSON.stringify(`${harness}/fake-fetch.ts`)}
import { createVirtualClock } from '@msp-live/server'
const part = (claim, run, options = {}) => acceptance('PUB-3', claim, { samples: 1, ...options }, run)
${code}`)
  return runTestFile(join(folder, name), { root: repositoryRoot, logs: join(folder, 'logs'), env, timeoutMs })
}
const byClaim = (run: FileRun): Record<string, PartResult> => Object.fromEntries(run.parts.map((part) => [part.claim, part]))

test('a part reports what happened, and nothing can hide a failure', async () => {
  const run = await runParts(`
    const order = []
    part('cleans', (check) => { check.after(() => { order.push('first') }); check.after(() => { order.push('last') }); assert.fail('body') })
    part('cleaned', (check) => { assert.deepEqual(order, ['last', 'first']); check.sample() })
    part('bad cleanup', (check) => { check.after(() => { throw new Error('left open') }); check.sample() })
    part('swallowed row', async (check) => { check.sample(); await check.row('P-A01', () => assert.equal(1, 2)).catch(() => {}) })
    part('forgotten row', (check) => { check.sample(); check.row('P-A02', async () => { await new Promise((r) => setTimeout(r, 20)); assert.fail('late') }) })
    part('good row', async (check) => { check.sample(); await check.row('P-A03', () => {}) })
    part('NaN', (check) => { check.sample(NaN) })
    part('one short', (check) => { check.sample() }, { samples: 2 })
    part('unknown address', async (check) => {
      const web = createFakeFetch(createVirtualClock(0)); check.sample()
      await web.fetch('https://provider.example/', { headers: {}, signal: new AbortController().signal }).catch(() => {})
    })
    part('own finding first', (check) => { failPart(new Error('noticed')); assert.fail('found') })
    part('slow', async (check) => { check.after(() => { order.push('slow') }); await new Promise((r) => setTimeout(r, 400)); check.after(() => { order.push('later') }) }, { timeoutMs: 100 })
    part('after slow', async (check) => { check.sample(); await new Promise((r) => setTimeout(r, 600)); assert.deepEqual(order.slice(2), ['slow', 'later']) })
    part('later', () => {}, { step: 5 })
  `, { env: { MSP_THROUGH: '1' } })
  const parts = byClaim(run)
  const outcomes = Object.fromEntries(Object.entries(parts).map(([claim, part]) => [claim, part.outcome]))
  assert.deepEqual(outcomes, {
    'cleans': 'assertion', 'cleaned': 'pass', 'bad cleanup': 'error', 'swallowed row': 'assertion', 'forgotten row': 'assertion',
    'good row': 'pass', 'NaN': 'error', 'one short': 'error', 'unknown address': 'error', 'own finding first': 'assertion',
    'slow': 'timeout', 'after slow': 'pass', 'later': 'not-due',
  })
  assert.deepEqual(parts['good row']!.rows, ['P-A03'])
  assert.deepEqual(parts['swallowed row']!.rows, [])
  assert.match(parts['unknown address']!.message!, /https:\/\/provider\.example\//)
  assert.equal(run.crash, undefined)
})

test('a part in the wrong file, of an unknown ID or that needs no samples is refused', async () => {
  for (const [code, message, name] of [
    [`part('x', () => {}, { browser: true })`, /belongs in PUB-3\.browser\.test\.ts/],
    [`part('x', () => {})`, /belongs in PUB-3\.test\.ts/, 'PUB-3.browser.test.ts'],
    [`acceptance('ABC-1', 'x', { samples: 1 }, () => {})`, /not in tests\/registry/],
    [`part('x', () => {}, { samples: 0 })`, /at least 1/],
    // A part that never falls due would never run, and nothing would say so. SRC-1 falls due in step 1.
    ...['99', '-1', '1.5', 'NaN', "'5'"].map((step) => [`part('x', () => {}, { step: ${step} })`, /step must be/] as const),
    [`acceptance('SRC-1', 'x', { samples: 1, step: 0 }, () => {})`, /step must be a whole number from 1 to 9/, 'SRC-1.test.ts'],
  ] as const) assert.match((await runParts(code, name ? { name } : {})).crash ?? '', message)
})

test('a hanging process is stopped with what it started; browser parts wait without Chromium; folders go', async () => {
  const hanging = await runParts(`import { spawn } from 'node:child_process'
    part('hangs', (check) => { check.sample(); spawn('sleep', ['300'], { stdio: 'inherit' }); setInterval(() => {}, 1000) })`, { timeoutMs: 3000 })
  assert.match(hanging.crash!, /stopped after 3 s/)
  assert.ok(hanging.ms < 15_000)

  const waiting = await runParts(`part('page', () => assert.fail('ran'), { browser: true })`, { name: 'PUB-3.browser.test.ts', env: { MSP_NO_CHROMIUM: '1' } })
  assert.deepEqual([waiting.crash, waiting.parts, waiting.planned], [undefined, [], [{ planned: 'PUB-3', browser: true, due: true }]])

  const before = await runParts(`import { existsSync } from 'node:fs'
    part('folder', (check) => { const folder = temporaryFolder('gone'); assert.ok(existsSync(folder)); check.sample(); throw new Error(folder) })`)
  const folder = before.parts[0]!.message!
  assert.ok(folder.startsWith(join(repositoryRoot, 'test-results/tmp/gone-')))
  assert.equal(existsSync(folder), false)
  assert.deepEqual(readdirSync(temporaryFolder('empty')), [])
})

test('the fake web answers by the newest rule, on the test\'s clock', async () => {
  const clock = createVirtualClock(1000)
  const web = createFakeFetch(clock)
  const ask = (url: string, signal = new AbortController().signal): Promise<Response> => web.fetch(url, { headers: { a: 'b' }, signal })
  web.on(/a/g, { status: 500 })
  web.on('https://a/', (request, nth) => ({ body: { nth, url: request.url }, headers: { 'retry-after': '3' } }))
  const first = await ask('https://a/')
  assert.deepEqual([first.status, first.headers.get('content-type'), first.headers.get('retry-after')], [200, 'application/json', '3'])
  assert.deepEqual(await first.json(), { nth: 1, url: 'https://a/' })
  assert.equal((await (await ask('https://a/')).json()).nth, 2)
  assert.equal((await ask('https://a/2')).status, 500)
  assert.equal((await ask('https://a/2')).status, 500, 'a g flag does not skip every second one')

  web.on('https://slow/', { afterMs: 500, body: new Uint8Array([104, 105]) })
  web.on('https://gone/', { fails: 'network', afterMs: 200 })
  web.on('https://never/', { fails: 'never' })
  const stop = new AbortController()
  const settled: string[] = []
  const slow = ask('https://slow/').then(async (reply) => { settled.push(`${await reply.text()} ${clock.now()}`) })
  const gone = ask('https://gone/').catch((error: Error) => { settled.push(`${error.name} ${clock.now()}`) })
  const never = ask('https://never/', stop.signal).catch((error: Error) => { settled.push(`${error.name} ${clock.now()}`) })
  await clock.advance(1000)
  stop.abort()
  await Promise.all([slow, gone, never])
  assert.deepEqual(settled, ['TypeError 1200', 'hi 1500', 'AbortError 2000'])
  assert.equal(web.mostAtOnce(), 3)
  assert.equal(web.mostAtOnce(/a\//), 1, 'one after the other')
  assert.deepEqual(web.requests('https://slow/'), [{ url: 'https://slow/', at: 1000, endedAt: 1500, headers: { a: 'b' } }])
  await assert.rejects(ask('https://slow/', stop.signal), { name: 'AbortError' })
  assert.equal(web.requests('https://slow/').length, 1, 'nothing is sent when it was stopped before')
  assert.equal(clock.pendingTimers(), 0)
})
