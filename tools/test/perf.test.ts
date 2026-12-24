// The measurement itself needs the old app and a window; here is what decides whether it is a fair one.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { viewNames } from '../../tests/fixtures/pairs.ts'
import { checkReport } from '../../tests/fixtures/speed.ts'
import type { SpeedReport } from '../../tests/fixtures/speed.ts'
import { repositoryRoot, testPack } from '../../tests/harness/index.ts'
import { TRIAL, createOpened, createRush, measureFrames, minutesFor, turns, waitForCalm } from '../perf.ts'

const pack = testPack('kmsp')

test('the old app and right after it the new one, in both sizes, three times, within the hour that PERF-1 gives', () => {
  const all = turns(3)
  assert.equal(all.length, 12)
  for (let i = 0; i < all.length; i += 2) assert.deepEqual([all[i]!.app, all[i + 1]!.app, all[i]!.size, all[i]!.run], ['old', 'new', all[i + 1]!.size, all[i + 1]!.run])
  assert.equal(new Set(all.map(({ app, size, run }) => `${app} ${size.width} ${run}`)).size, 12)
  const minutes = minutesFor(all.length, viewNames(pack).length)
  assert.ok(minutes > (12 * 13 * 10) / 60 && minutes <= 55, `${minutes} minutes`)
})

test('the rush is the same whenever it starts, and has enough aircraft from the first moment', () => {
  const HOUR = 3_600_000, early = createRush(pack, HOUR), late = createRush(pack, 9 * HOUR + 123)
  for (const into of [0, 2000, 4100, 60_000, 250_000]) {
    const { now, ac } = early.answer(HOUR + into)
    assert.equal(now, HOUR + into)
    assert.deepEqual(late.answer(9 * HOUR + 123 + into).ac, ac)
    assert.ok(ac.length >= 100, `${ac.length} aircraft`)
    for (const row of ac as { seen_pos: number }[]) assert.ok(row.seen_pos >= 0 && row.seen_pos < 60)
  }
})

test('every time between two frames is kept, until the time is over', async () => {
  const kept = Object.fromEntries(['document', 'requestAnimationFrame'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])), real = Date.now
  const at = [5, 21, 38, 138, 155, 172], listeners = new Set<() => void>(), page = { hidden: false, addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn) }
  let next = 0
  Object.assign(globalThis, { document: page, requestAnimationFrame: (frame: (at: number) => void) => setImmediate(() => {
    const now = at[next++]!
    Date.now = () => 1_000_000 + now
    if (now === 138) { page.hidden = true; for (const fn of listeners) fn(); page.hidden = false } // hidden for a moment only
    frame(now)
  }) })
  try {
    assert.deepEqual(await measureFrames(150), { startedAt: 1_000_005, endedAt: 1_000_155, frameMs: [16, 17, 100, 17], hidden: true })
    assert.equal(listeners.size, 0)
  } finally {
    Date.now = real
    for (const [name, was] of Object.entries(kept)) if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name)
  }
})

test('a busy computer is refused with its load and the limit, unless it becomes calm in time', async () => {
  const loads = [0.9, 0.42, 0.05]
  assert.equal(await waitForCalm(async () => loads.shift()!), 0.05)
  let asked = 0
  await assert.rejects(waitForCalm(async () => { asked++; return 0.42 }, 3), /busy: 42% .* limit is 15%/)
  assert.equal(asked, 3)
})

test('everything is closed, the newest first, also what was still starting or failed; a second call waits for the first', async () => {
  const opened = createOpened(), closed: string[] = []
  const thing = (name: string) => ({ close: async () => { await new Promise(setImmediate); closed.push(name) } })
  let started = (_: ReturnType<typeof thing>): void => {}
  await opened.add(Promise.resolve(thing('feed')))
  await assert.rejects(opened.add(Promise.reject<ReturnType<typeof thing>>(new Error('no port'))))
  void opened.add(Promise.resolve({ close: async () => { throw new Error('stuck') } }))
  void opened.add(new Promise<ReturnType<typeof thing>>((resolve) => { started = resolve }))
  const first = opened.close().catch(String), second = opened.close().then(() => [...closed])
  started(thing('page'))
  assert.match(String(await first), /Not everything was closed: Error: stuck/)
  assert.deepEqual(await second, ['page', 'feed'])
})

test('PERF-1 refuses a trial, even one with every measurement in it', () => {
  const report = (traffic: string): SpeedReport => ({ traffic, userAgent: { old: 'Chrome', new: 'Chrome' }, renderer: { old: 'M', new: 'M' }, errors: [], runs: [] })
  assert.throws(() => checkReport(report(TRIAL), []), /a trial without a window/)
  assert.doesNotThrow(() => checkReport(report('rush'), []))
})

test('it says at once what is missing, before it opens anything', () => {
  const said = (args: string[], OLD_APP = ''): string => {
    const { status, stderr } = spawnSync(process.execPath, [join(repositoryRoot, 'tools/perf.ts'), ...args], { env: { ...process.env, OLD_APP }, encoding: 'utf8' })
    assert.equal(status, 1)
    return stderr
  }
  assert.match(said([]), /--out <file\.json>/)
  assert.match(said(['--out', 'x.json', '--views', 'Airport']), /add --headless/)
  assert.match(said(['--out', 'x.json', '--headless', '--views', 'Moon']), /no view "Moon"/)
  assert.match(said(['--out', 'x.json']), /OLD_APP/)
})
