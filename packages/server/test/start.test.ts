import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { StartupError, createVirtualClock, readArgs, start } from '@msp-live/server'
import type { StartOptions } from '@msp-live/server'

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const folders: string[] = []
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }) })

function project(settings?: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'msp-start-'))
  folders.push(root)
  symlinkSync(join(repository, 'airports'), join(root, 'airports'))
  if (settings !== undefined) writeFileSync(join(root, 'config.json'), JSON.stringify(settings))
  return root
}
const lines: string[] = []
const options = (root: string, change: Partial<StartOptions> = {}): StartOptions => ({
  root, epoch: 'e1', args: [], env: { PORT: '0' }, clock: createVirtualClock(1_000_000), fetch: async () => assert.fail('a request'), log: (line) => { lines.push(line) }, ...change,
})

test('starts from the settings file, answers 404 to everything and closes, twice if asked', async () => {
  const { url, app, close } = await start(options(project({ airport: 'testfield' })))
  assert.equal(lines.at(-1), `Testfield Live: ${url}`)
  for (const path of ['/', '/api/v1/flights', '/../package.json']) {
    const reply = await fetch(url + path)
    assert.equal(reply.status, 404)
    assert.equal((await reply.json() as { error: { code: string } }).error.code, 'not-found')
  }
  assert.deepEqual([app.flights(), app.state().sources, app.state().positions], [[], [], { ok: false }])
  assert.equal(await app.listen(), await app.listen())
  await Promise.all([close(), close()])
  await assert.rejects(fetch(url))
  await assert.rejects(app.listen(), /after close/)
})

test('CONFIG_PATH names another file, from the project folder, and must exist', async () => {
  const root = project({ airport: 'kmsp' })
  writeFileSync(join(root, 'other.json'), '{"airport":"testfield"}')
  const { close } = await start(options(root, { env: { PORT: '0', CONFIG_PATH: 'other.json' } }))
  await close()
  assert.match(lines.at(-1)!, /^Testfield Live/)
  await assert.rejects(start(options(root, { env: { PORT: '0', CONFIG_PATH: 'missing.json' } })), (error) => error instanceof StartupError && /missing\.json/.test(error.message))
})

test('builds the pages before it listens, and does not listen when that fails', async () => {
  const root = project(), built: string[] = [], before = lines.length
  await assert.rejects(start(options(root, { buildPages: async (outDir) => { built.push(outDir); throw new Error('no build') } })), /no build/)
  assert.deepEqual(built, [join(root, 'dist')])
  assert.equal(lines.length, before)
})

test('a port in use, an unknown airport and a bad setting are StartupErrors', async () => {
  const root = project(), first = await start(options(root))
  await assert.rejects(start(options(root, { env: { PORT: new URL(first.url).port } })), StartupError)
  await first.close()
  await assert.rejects(start(options(project({ airport: 'nowhere' }))), StartupError)
  await assert.rejects(start(options(project({ airprot: 'kmsp' }))), StartupError)
})

test('--simulate takes a known scenario and a whole seed', () => {
  assert.equal(readArgs([]), undefined)
  assert.deepEqual(readArgs(['--simulate', 'rush']), { scenario: 'rush', seed: 7 })
  assert.deepEqual(readArgs(['--simulate=thin', '--seed', '12']), { scenario: 'thin', seed: 12 })
  for (const [args, message] of [[['--simulate', 'storm'], /rush, thin/], [['--simulate'], /npm start/], [['--simulat', 'rush'], /npm start/], [['rush'], /npm start/],
    [['--seed', '1'], /needs --simulate/], [['--simulate', 'rush', '--seed', '1.5'], /--seed/], [['--simulate', 'rush', '--seed', ''], /--seed/]] as const) {
    assert.throws(() => readArgs([...args]), (error) => error instanceof StartupError && message.test(error.message), args.join(' '))
  }
})

function npmStart(env: Record<string, string>) {
  const child = spawn(process.execPath, [join(repository, 'packages/server/src/main.ts')], { env: { PATH: process.env['PATH'] ?? '', PORT: '0', ...env } })
  let out = '', err = ''
  child.stdout.on('data', (chunk: Buffer) => { out += chunk })
  child.stderr.on('data', (chunk: Buffer) => { err += chunk })
  const ended = new Promise<number | null>((resolve) => child.on('exit', resolve))
  const address = new Promise<string>((resolve) => child.stdout.on('data', () => { const url = /http:\S+/.exec(out)?.[0]; if (url) resolve(url) }))
  return { child, ended, address, err: () => err }
}

test('main.ts serves until it is told to end, and says a problem in one sentence', { timeout: 30_000 }, async () => {
  const settings = join(project({ airport: 'testfield' }), 'config.json')
  const good = npmStart({ CONFIG_PATH: settings })
  const url = await Promise.race([good.address, good.ended.then((code) => assert.fail(`ended with ${code}: ${good.err()}`))])
  assert.equal((await fetch(url)).status, 404)
  good.child.kill('SIGTERM')
  assert.equal(await good.ended, 0)

  const bad = npmStart({ CONFIG_PATH: settings, PORT: 'x' })
  assert.equal(await bad.ended, 1)
  assert.match(bad.err(), /^The environment variable PORT .*\n$/)
})
