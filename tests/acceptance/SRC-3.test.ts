// SRC-3: "429 with Retry-After of 60 s, of 20 min, and as a date; 500s in a row. No early request; one at the first allowed
// poll; 5 s doubling to 5 min."
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import type { Ms } from '@msp-live/model'
import { retryAfterMs, systemClock } from '@msp-live/server'
import { acceptance, createFakeFetch, createTestApp } from '../harness/index.ts'
import type { FakeReply } from '../harness/index.ts'
import { MINUTE, SECOND, START, configured, gaps, runScheduler, webSource } from '../fixtures/scheduler.ts'
import type { Run } from '../fixtures/scheduler.ts'

const INTERVAL = 2000, LAG = 150
const good: FakeReply = { body: { positions: [] }, afterMs: LAG }
const refused = (retryAfter?: string, status = 429): FakeReply =>
  ({ status, body: 'slow down', afterMs: LAG, ...(retryAfter === undefined ? {} : { headers: { 'Retry-After': retryAfter } }) })
const source = () => webSource('feed', { intervalMs: INTERVAL, idleIntervalMs: 10_000, limits: { minRequestGapMs: 100 } })

// Answers from the list in order, then well.
const answering = (replies: (FakeReply | ((now: Ms) => FakeReply))[], options: { viewers?: number } = {}): Promise<Run> =>
  runScheduler([configured(source())], { ...options, web(web, clock) {
    web.on(/./, (_, nth) => { const reply = replies[nth - 1] ?? good; return typeof reply === 'function' ? reply(clock.now()) : reply })
  } })
const times = (run: Run): Ms[] => run.web.requests().map((r) => r.at - START)

// After a refusal received at `from`, nothing for `wait`, then one request no later than one interval on.
function waited(all: Ms[], index: number, wait: Ms, what: string): void {
  const from = all[index]! + LAG, next = all[index + 1]
  assert.ok(next !== undefined, `${what}: never asked again`)
  assert.ok(next >= from + wait, `${what}: asked after ${next - from} ms, before ${wait}`)
  assert.ok(next <= from + wait + INTERVAL, `${what}: asked after ${next - from} ms, long after ${wait}`)
}

acceptance('SRC-3', 'Retry-After is obeyed to the end, in seconds and as a date, and then one request goes out', { samples: 18 }, async (check) => {
  const cases: [name: string, reply: FakeReply | ((now: Ms) => FakeReply), wait: Ms][] = [
    ['60 s', refused('60'), MINUTE],
    ['20 min', refused('1200'), 20 * MINUTE],
    // The whole second at or after 90 s from the request; it is received LAG later.
    ['a date', (now) => refused(new Date(now + 90 * SECOND).toUTCString()), 90 * SECOND - LAG],
    ['a date hours away', (now) => refused(new Date(now + 3 * 60 * MINUTE).toUTCString()), 3 * 60 * MINUTE - LAG],
    // Shorter than the usual 5 s: the provider said when, and the old feeds.mjs did not wait longer either.
    ['2 s', refused('2'), 2 * SECOND],
    ['503 with 2 min', refused('120', 503), 2 * MINUTE],
  ]
  for (const [name, reply, wait] of cases) {
    const run = await answering([good, good, reply])
    await run.clock.advance(5 * SECOND)
    assert.equal(run.web.requests().length, 3, name)
    if (wait > 5 * SECOND) {
      const { state, retryAt, lastError } = run.health('feed')
      assert.equal(state, 'resting', name)
      assert.ok(Math.abs(retryAt! - (START + 4000 + LAG + wait)) <= INTERVAL, `${name}: says it tries again at ${retryAt! - START}`)
      if (name !== '503 with 2 min') assert.equal(lastError, 'rate-limited', name)
    }
    await run.clock.advance(wait + 2 * INTERVAL)
    waited(times(run), 2, wait, name)
    await run.clock.advance(MINUTE)
    const after = times(run).slice(3)
    assert.ok(after.length >= 27 && after.length <= 34, `${name}: the usual rate afterwards, ${after.length} in about a minute`)
    assert.equal(run.health('feed').state, 'ok', name)
    run.scheduler.stop()
    check.sample()
  }

  // Tabs opened and closed during the rest do not shorten it.
  const app = await createTestApp({ sources: [source()], fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, (_, nth) => nth === 1 ? refused('1200') : good); return web } })
  check.after(() => app.close())
  // Some closed for over a minute, so that the server goes idle and wakes again.
  for (const closed of [30, 90, 30, 90, 90, 30, 90, 30, 90, 30, 90]) { const tab = app.viewer(); await app.advance(30 * SECOND); tab.close(); await app.advance(closed * SECOND) }
  assert.equal(app.web.requests().length, 1)
  app.viewer()
  await app.advance(20 * MINUTE + LAG + INTERVAL - (app.clock.now() - START))
  assert.ok(app.web.requests().length >= 2)
  assert.ok(app.web.requests()[1]!.at - START >= 20 * MINUTE + LAG)
  check.sample()

  // Nor do they shorten the waits after failures.
  const failing = await answering(Array.from({ length: 100 }, () => refused(undefined, 500)))
  for (let i = 0; i < 25; i++) { failing.scheduler.setViewers(0); await failing.clock.advance(70 * SECOND); failing.scheduler.setViewers(1); await failing.clock.advance(5 * SECOND) }
  for (const [i, gap] of gaps(times(failing)).entries()) { const wait = Math.min(300, 5 * 2 ** i) * SECOND; assert.ok(gap >= LAG + wait, `failure ${i + 1}: asked after ${gap} ms, before ${wait}`); check.sample() }
  failing.scheduler.stop()
})

acceptance('SRC-3', 'a refusal without a usable Retry-After, and every other failure, waits 5 s, doubling to 5 min', { samples: 32 }, async (check) => {
  const expected = [5, 10, 20, 40, 80, 160, 300, 300, 300].map((s) => s * SECOND)
  for (const [name, reply] of [['500', refused(undefined, 500)], ['429 alone', refused()], ['429 with nonsense', refused('soon')]] as const) {
    const run = await answering(Array.from({ length: expected.length + 1 }, () => reply))
    await run.clock.advance(25 * MINUTE)
    const all = times(run)
    for (const [i, wait] of expected.entries()) { waited(all, i, wait, `${name}, failure ${i + 1}`); check.sample() }
    run.scheduler.stop()
  }

  // A success starts the count again; the first failure after it waits 5 s, not where the last series ended.
  const bad = refused(undefined, 500), reset = await answering([bad, bad, bad, good, bad, bad, good])
  await reset.clock.advance(2 * MINUTE)
  for (const [i, wait] of [[0, 5], [1, 10], [2, 20], [4, 5], [5, 10]] as const) { waited(times(reset), i, wait * SECOND, `request ${i + 1}`); check.sample() }
  assert.equal(times(reset)[4]! - times(reset)[3]!, INTERVAL, 'the usual interval after a success')
  assert.equal(reset.health('feed').consecutiveFailures, 0)
  reset.scheduler.stop()
})

acceptance('SRC-3', 'health says how long and why while it waits', { samples: 3 }, async (check) => {
  const bad = refused(undefined, 500), run = await answering([good, bad, bad, bad])
  await run.clock.advance(2000 + LAG)
  // Failures at 2.15 s, and then 5, 10 and 20 s apart.
  for (const [failures, wait] of [[1, 5], [2, 10], [3, 20]] as const) {
    const now = run.clock.now(), health = run.health('feed')
    assert.equal(health.state, 'failing')
    assert.equal(health.lastError, 'http-error')
    assert.equal(health.consecutiveFailures, failures)
    assert.equal(health.lastOkAt, START + LAG, 'the last good answer stays known')
    assert.ok(health.retryAt! >= now && health.retryAt! <= now + wait * SECOND + INTERVAL, `${health.retryAt! - now}`)
    check.sample()
    const before = run.web.requests().length
    for (let i = 0; run.web.requests().length === before && i < 40; i++) await run.clock.advance(SECOND)
    await run.clock.advance(LAG)
  }
  run.scheduler.stop()
})

acceptance('SRC-3', 'with no tab open the wait is the longer of the back-off and the idle interval', { samples: 4 }, async (check) => {
  const bad = refused(undefined, 500), run = await answering([bad, bad, bad, good], { viewers: 0 })
  await run.clock.advance(2 * MINUTE)
  const all = times(run)
  // 5 s and 10 s of back-off are within the 10 s between idle polls; 20 s is not.
  assert.ok(all[1]! >= all[0]! + 10_000 && all[1]! <= all[0]! + 10_000 + LAG + INTERVAL, `${all[1]}`); check.sample()
  assert.ok(all[2]! >= all[1]! + LAG + 10_000 && all[2]! <= all[1]! + LAG + 10_000 + INTERVAL, `${all[2]}`); check.sample()
  assert.ok(all[3]! >= all[2]! + LAG + 20_000 && all[3]! <= all[2]! + LAG + 20_000 + 10_000, `${all[3]}`); check.sample()
  run.scheduler.stop()

  const resting = await answering([refused('1200')], { viewers: 0 })
  await resting.clock.advance(20 * MINUTE)
  assert.equal(resting.web.requests().length, 1); check.sample()
  resting.scheduler.stop()
})

acceptance('SRC-3', 'reading Retry-After', { samples: 9 }, (check) => {
  const now = START + 250
  const is = (header: string | null, expected: number | undefined): void => { assert.equal(retryAfterMs(header, now), expected, String(header)); check.sample() }
  is('60', 60_000)
  is('1200', 1_200_000)
  is('2592000', 30 * 86_400_000)
  is('Thu, 15 Jan 2026 18:20:00 GMT', 20 * MINUTE - 250)
  is('Sat, 14 Feb 2026 18:00:00 GMT', 30 * 86_400_000 - 250)
  is(null, undefined)
  is('', undefined)
  is('soon', undefined)
  // A date that has passed asks for no wait. Never a negative one.
  assert.ok((retryAfterMs('Thu, 15 Jan 2026 17:00:00 GMT', now) ?? 0) === 0); check.sample()
})

// Node fires a timer of more than 2^31 - 1 ms at once, so this Retry-After would have become a flood of requests.
acceptance('SRC-3', 'a Retry-After of 30 days neither fires at once nor stays behind when cancelled', { samples: 4 }, async (check) => {
  const wait = retryAfterMs('2592000', START)!, clock = systemClock(), pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const waiting = (): number => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length
  const before = waiting()
  let fired = 0, short = 0, dropped = 0
  const cancel = clock.setTimer(() => { fired++ }, wait), cancelExact = clock.setTimer(() => { fired++ }, 2 ** 31)
  clock.setTimer(() => { short++ }, 10)
  clock.setTimer(() => { dropped++ }, 10)()
  await pause(50)
  assert.equal(fired, 0, 'not fired after 50 ms'); check.sample()
  assert.deepEqual([short, dropped], [1, 0], 'while a short one fires, unless cancelled'); check.sample()
  cancel(); cancel(); cancelExact()
  assert.equal(waiting(), before, 'nothing is left waiting'); check.sample()

  // The same with 30 days played through in no time. By the second: a mocked timer runs at the end of the tick in which it
  // falls due, so one set from inside another would be late by up to a tick, which real ones are not.
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START })
  try {
    let at: Ms[] = []
    const played = systemClock()
    played.setTimer(() => { at.push(Date.now() - START) }, wait)
    for (let second = 0; second < wait / SECOND + 60; second++) mock.timers.tick(SECOND)
    assert.equal(at.length, 1, 'once')
    assert.ok(at[0]! >= wait && at[0]! <= wait + 2 * SECOND, `when it is due, not after ${at[0]} ms`)
    at = []
    const stop = played.setTimer(() => { at.push(Date.now()) }, wait)
    for (let day = 0; day < 26; day++) mock.timers.tick(86_400_000)
    stop() // after the first piece of the wait has run
    for (let day = 0; day < 6; day++) mock.timers.tick(86_400_000)
    assert.deepEqual(at, [])
    check.sample()
  } finally { mock.timers.reset() }
})
