// MRG-4: the preferred source stops for 60 s and returns.
import assert from 'node:assert/strict'
import type { Ms, PositionReport } from '@msp-live/model'
import { acceptance, createTestApp, pushedSource } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { aircraft, feed, mustHave, rowAt, seconds, START, trueTime, watch, watchUntil } from '../fixtures/merge.ts'

const ID = aircraft(1)
type Stop = 'fails' | 'leaves it out' | 'repeats an old report'

interface Limits {
  takesOverWithinMs: number            // of the stop
  behindMs: number                     // how much older the last accepted report must be before another source may take over
  staysMs: number; backWithinMs: number // of the return: the preferred source must first send good reports for a while
}
const NORMAL: Limits = { takesOverWithinMs: 8_000, behindMs: 4_000, staysMs: 8_000, backWithinMs: 14_000 }

const run = async (check: Check, stop: Stop, mainLag: number, spareLag: number, limits = NORMAL, merge = {}): Promise<void> => {
  const what = `main ${stop}, ${mainLag} ms behind, other ${spareLag} ms behind`
  let stopped = false; let lastGood: PositionReport | undefined
  const main = feed('main', (now) => {
    if (stopped && stop === 'leaves it out') return []
    if (stopped && stop === 'repeats an old report') return [lastGood!]
    return [lastGood = rowAt(1, now - mainLag)]
  })
  // The other source hears it a little later, so that the start is the same in every order of polling.
  const spare = feed('spare', (now) => now < START + 6_000 ? [] : [rowAt(1, now - spareLag, {}, 0.001)])
  const app = await createTestApp({
    pack: 'testfield', startMs: START, sources: [main.source, spare.source], settings: { priority: { positions: ['main', 'spare'] }, merge },
  })
  check.after(() => app.close())

  let shown = mustHave(app, ID, 'at the start').position
  const switches: { at: Ms; to: string; aheadMs: number }[] = []
  const look = (now: Ms) => {
    const flight = mustHave(app, ID, `${what}, ${seconds(START, now)}`)
    const { position } = flight
    assert.ok(position.observedAt >= shown.observedAt, `${what}: went back by ${shown.observedAt - position.observedAt} ms`)
    assert.ok(Math.abs(trueTime(position.lat) - position.observedAt) < 5, `${what}: the place and the time are from different reports`)
    // Until the other source takes over, its own source has failed and it may be marked so.
    if (position.source === 'spare' || !main.down) assert.equal(flight.held, false, `${what}: held though its source works`)
    if (position.source !== shown.source) switches.push({ at: now, to: position.source, aheadMs: position.observedAt - shown.observedAt })
    shown = position
    check.sample()
  }

  await watch(app, 30_000, look)
  assert.equal(switches.length, 0, `${what}: left the preferred source while it worked`)
  assert.equal(shown.source, 'main')

  // The stop begins right after an answer, which is the longest wait for the next.
  const stopAt = main.good.at(-1)!
  stopped = true; main.down = stop === 'fails'
  await watch(app, stopAt + 60_000 - app.clock.now(), (now) => {
    look(now)
    if (now - stopAt >= limits.takesOverWithinMs) assert.equal(shown.source, 'spare', `${what}: not taken over ${seconds(stopAt, now)} after the stop`)
  })
  assert.equal(switches.length, 1, `${what}: ${JSON.stringify(switches)}`)
  assert.ok(switches[0]!.aheadMs >= limits.behindMs, `${what}: taken over with a report only ${switches[0]!.aheadMs} ms newer`)

  stopped = false; main.down = false
  await watchUntil(app, 5 * 60_000, 'the first good answer after the stop', () => main.good.at(-1)! > stopAt + 60_000 - 1, look)
  const backAt = main.good.find((at) => at >= stopAt + 60_000)!
  await watch(app, 60_000, (now) => {
    look(now)
    // An old report sent again and again may or may not count as a good one, so only a real silence sets the earliest time.
    if (stop !== 'repeats an old report' && now - backAt <= limits.staysMs) assert.equal(shown.source, 'spare', `${what}: back after only ${seconds(backAt, now)}`)
    // When its reports are the older ones it may never win, because an older report is never accepted.
    if (mainLag <= spareLag && now - backAt >= limits.backWithinMs) assert.equal(shown.source, 'main', `${what}: not back ${seconds(backAt, now)} after the return`)
  })
  assert.ok(switches.length <= 2, `${what}: ${switches.length} switches: ${JSON.stringify(switches)}`)
  await app.close()
}

for (const stop of ['fails', 'leaves it out', 'repeats an old report'] as const) {
  acceptance('MRG-4', `the preferred source ${stop} for 60 s: taken over within 8 s, at most 2 switches`, { samples: 280, timeoutMs: 60_000 }, async (check) => {
    await run(check, stop, 200, 1_500)
    // The other source is always 1.3 s fresher, which must not be enough to win.
    await run(check, stop, 1_500, 200)
  })
}

acceptance('MRG-4', 'the times come from the settings', { samples: 140, timeoutMs: 60_000 }, (check) =>
  run(check, 'leaves it out', 200, 1_500, { takesOverWithinMs: 26_000, behindMs: 20_000, staysMs: 28_000, backWithinMs: 34_000 }, { switchAfterMs: 20_000, preferAfterMs: 30_000 }))

acceptance('MRG-4', 'the limits themselves: at 4 s another takes over, and after 10 s of good reports the preferred one', { samples: 16 }, async (check) => {
  const voices = { main: pushedSource({ id: 'main', provides: ['positions'] }), spare: pushedSource({ id: 'spare', provides: ['positions'] }) }
  const app = await createTestApp({ pack: 'testfield', startMs: START, sources: [voices.main.source, voices.spare.source], settings: { priority: { positions: ['main', 'spare'] } } })
  check.after(() => app.close())
  // `at` counts from the start. Every report is made at the moment it arrives.
  const says = async (at: Ms, voice: 'main' | 'spare', n: number, shown: 'main' | 'spare', about: string) => {
    await app.advance(START + at - app.clock.now())
    const now = app.clock.now()
    voices[voice].push({ providerNow: now, positions: [rowAt(n, now, {}, voice === 'main' ? 0 : 0.001)] })
    await app.advance(0)
    assert.equal(mustHave(app, aircraft(n), about).position.source, shown, about)
    check.sample()
  }
  await says(1_000, 'main', 1, 'main', 'the first report')
  await says(4_999, 'spare', 1, 'main', 'the last accepted report is 3.999 s older')
  await says(5_000, 'spare', 1, 'spare', 'the last accepted report is 4 s older')

  // Another one, which the preferred source hears for the first time at 11 s.
  await says(10_000, 'spare', 2, 'spare', 'the first report')
  for (let at = 11_000; at < 21_000; at += 2_000) {
    await says(at, 'main', 2, 'spare', `${(at - 11_000) / 1000} s of good reports`)
    await says(at + 1_000, 'spare', 2, 'spare', 'the other goes on')
  }
  await says(20_999, 'main', 2, 'spare', '9.999 s of good reports')
  await says(21_000, 'main', 2, 'main', '10 s of good reports')
})
