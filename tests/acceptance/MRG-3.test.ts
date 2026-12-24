// MRG-3: the age of a report when the provider's clock is wrong. Expected times come from the formula in SPEC section 7:
// observedAt = receivedAt - max(0, receivedAt - report time, providerNow - report time).
import assert from 'node:assert/strict'
import type { Batch, Ms } from '@msp-live/model'
import { readReadsb } from '@msp-live/source-kit'
import { acceptance, controlledSource, createTestApp, pushedSource, testPack } from '../harness/index.ts'
import type { Check, TestApp } from '../harness/index.ts'
import { aircraft, clockSuspect, feed, flightOf, mustHave, POLL_MS, rowAt, START, trueTime } from '../fixtures/merge.ts'

const AGES = [400, 7_000] // how old aircraft 1 and 2 are, truly, in every reply
const near = (actual: number, expected: number, message: string) => assert.ok(Math.abs(actual - expected) <= 2, `${message}: ${actual}, expected ${expected}`)

// A provider whose clock is wrong by `skew(reply number)`. Each step of the test is one reply, looked at as soon as it is in.
const skewed = async (check: Check, skew: (reply: number) => number) => {
  let reply = 0
  const provider = feed('provider', (now) => {
    const wrong = skew(++reply)
    return AGES.map((age, i) => { const row = rowAt(i + 1, now - age); return { ...row, observedAt: row.observedAt + wrong } })
  }, (now) => now + skew(reply + 1))
  const app = await createTestApp({ pack: 'testfield', startMs: START, sources: [provider.source] })
  check.after(() => app.close())
  assert.equal(provider.good.length, 1, 'one reply at the start')
  return { app, next: async () => {
    const before = provider.good.length
    await app.advance(POLL_MS)
    assert.equal(provider.good.length, before + 1, 'one reply for each interval')
  } }
}
// Never understated by more than 2 s, measured by the place, which says when it was true.
const notUnderstated = (check: Check, app: TestApp, when: string) => {
  for (const i of AGES.keys()) {
    const { position } = mustHave(app, aircraft(i + 1), when)
    const understated = position.observedAt - trueTime(position.lat)
    assert.ok(understated <= 2000, `${when}: ${aircraft(i + 1)} looks ${Math.round(understated)} ms newer than it is`)
    assert.ok(position.observedAt <= app.clock.now(), `${when}: seen in the future`)
    check.sample()
  }
}

acceptance('MRG-3', 'a clock 30 s fast is corrected and flagged from the first reply', { samples: 60 }, async (check) => {
  const { app, next } = await skewed(check, () => 30_000)
  for (let reply = 1; reply <= 30; reply++) {
    const now = app.clock.now()
    notUnderstated(check, app, `fast, reply ${reply}`)
    for (const [i, age] of AGES.entries()) {
      const { position } = mustHave(app, aircraft(i + 1), 'with a fast clock')
      near(position.observedAt, now - age, `fast, reply ${reply}`)
      assert.equal(position.receivedAt, now)
    }
    assert.equal(clockSuspect(app, 'provider'), true, `fast, reply ${reply}: not flagged`)
    await next()
  }
})

acceptance('MRG-3', 'a clock 30 s slow makes data look old, never new, and is flagged', { samples: 60 }, async (check) => {
  const { app, next } = await skewed(check, () => -30_000)
  for (let reply = 1; reply <= 30; reply++) {
    const now = app.clock.now()
    notUnderstated(check, app, `slow, reply ${reply}`)
    for (const [i, age] of AGES.entries()) near(mustHave(app, aircraft(i + 1), 'with a slow clock').position.observedAt, now - age - 30_000, `slow, reply ${reply}`)
    if (reply >= 20) assert.equal(clockSuspect(app, 'provider'), true, `slow, reply ${reply}: not flagged`)
    await next()
  }
})

acceptance('MRG-3', 'a jumping clock: never too new, and updates resume after a jump back', { samples: 200 }, async (check) => {
  // Reply numbers at which the clock changes, and to what.
  const changes: [reply: number, skew: number][] = [[1, 0], [26, 30_000], [41, 0], [66, -30_000], [101, 30_000], [116, -30_000]]
  const skew = (reply: number) => changes.findLast(([from]) => reply >= from)![1]
  const { app, next } = await skewed(check, skew)
  const observed = () => mustHave(app, aircraft(1), 'during the jumps').position.observedAt
  let changedAt = START; let atChange = 0; let shown = 0
  for (let reply = 1; reply <= 150; reply++) {
    const now = app.clock.now(); const at = observed()
    notUnderstated(check, app, `jumping, reply ${reply}`)
    assert.ok(at >= shown, `reply ${reply}: went back by ${shown - at} ms`)
    const change = changes.find(([from]) => from === reply)
    if (change) { changedAt = now; atChange = shown }
    const since = now - changedAt

    // Fast or right: the age is exact from the first reply. After fast it may first have to catch up.
    const exact = skew(reply) === 30_000 || (skew(reply) === 0 && (reply < 41 || since >= 34_000))
    if (exact) near(at, now - AGES[0]!, `reply ${reply}, clock ${skew(reply)} ms off`)
    if (skew(reply) === 30_000) assert.equal(clockSuspect(app, 'provider'), true, `reply ${reply}: fast and not flagged`)
    if (skew(reply) === -30_000) {
      // Set back: 30 s of reports look older than the one accepted before. Then they are news again, 30 s old.
      if (since <= 28_000) assert.equal(at, atChange, `reply ${reply}: accepted ${since} ms after the clock was set back`)
      if (since >= 34_000) near(at, now - AGES[0]! - 30_000, `reply ${reply}: not resumed`)
      if (since >= 40_000) assert.equal(clockSuspect(app, 'provider'), true, `reply ${reply}: slow and not flagged`)
    }
    shown = at
    await next()
  }
})

acceptance('MRG-3', 'an old copy sent again is not news, whatever the clock', { samples: 33 }, async (check) => {
  // The provider's cache repeats one reply, its own time included. On a fast clock only the age by its own clock counts,
  // and that stands still: taken as a new report, the aircraft would never age.
  for (const wrong of [30_000, 0, -10_000]) {
    let copy: Batch | undefined
    const provider = controlledSource((now) => (copy ??= { providerNow: now + wrong, positions: [{ ...rowAt(1, now - 1000), observedAt: now - 1000 + wrong }] }),
      { id: 'provider', provides: ['positions'], intervalMs: POLL_MS, idleIntervalMs: POLL_MS })
    const app = await createTestApp({ pack: 'testfield', startMs: START, sources: [provider.source] })
    check.after(() => app.close())
    const first = mustHave(app, aircraft(1), 'at first').position
    for (let reply = 2; reply <= 15; reply++) {
      await app.advance(POLL_MS)
      const { position } = mustHave(app, aircraft(1), 'while the copy is repeated')
      assert.deepEqual([position.observedAt, position.receivedAt, position.movedAt], [first.observedAt, first.receivedAt, first.movedAt], `clock ${wrong} ms off, copy ${reply}: taken as a new report`)
      check.sample()
    }
    // Over 60 s old it counts as absent, and 30 s later it is gone, though the copy still says that it is 1 s old.
    await app.advance(100_000 - (app.clock.now() - first.observedAt))
    assert.equal(flightOf(app, aircraft(1)), undefined, `clock ${wrong} ms off: still there, with a position 100 s old`)
    check.sample()
    await app.close()
  }
})

acceptance('MRG-3', 'without a provider time a report from the future is set to now, and flagged', { samples: 4 }, async (check) => {
  const make = (id: string) => pushedSource({ id, provides: ['positions'] })
  const future = make('future'); const past = make('past')
  const app = await createTestApp({ pack: 'testfield', startMs: START, sources: [future.source, past.source] })
  check.after(() => app.close())
  await app.advance(20_000)
  const now = app.clock.now()
  future.push({ positions: [{ ...rowAt(1, now), observedAt: now + 30_000 }] })
  past.push({ positions: [rowAt(2, now - 12_000)] })
  await app.advance(0)
  assert.equal(mustHave(app, aircraft(1), 'when from the future').position.observedAt, now); check.sample()
  assert.equal(clockSuspect(app, 'future'), true); check.sample()
  assert.equal(mustHave(app, aircraft(2), 'when 12 s old').position.observedAt, now - 12_000); check.sample()
  assert.equal(clockSuspect(app, 'past'), false); check.sample()
})

acceptance('MRG-3', 'when the clock is flagged and when the flag clears', { samples: 100 }, async (check) => {
  // `offset` is receivedAt - providerNow, for each reply in turn. `flags`: what the flag must be after that many replies.
  const repeat = (count: number, offset: number): number[] => Array.from({ length: count }, () => offset)
  const cases: { id: string; offsets: number[]; flags: Record<number, boolean> }[] = [
    { id: 'little-fast', offsets: repeat(25, -1_900), flags: { 1: false, 25: false } },
    { id: 'fast', offsets: repeat(3, -2_100), flags: { 1: true, 3: true } },
    // The limits themselves are still normal: the flag is for below -2 s, and for a median above 5 s.
    { id: 'just-not-fast', offsets: repeat(25, -2_000), flags: { 1: false, 25: false } },
    { id: 'just-not-slow', offsets: repeat(30, 5_000), flags: { 1: false, 20: false, 30: false } },
    // One fast reply is enough, and 20 normal ones clear it.
    { id: 'once-fast', offsets: [...repeat(5, 0), -2_100, ...repeat(21, 0)], flags: { 5: false, 6: true, 7: true, 25: true, 26: false, 27: false } },
    { id: 'twice-fast', offsets: [-2_100, ...repeat(15, 0), -2_100, ...repeat(20, 0)], flags: { 16: true, 17: true, 22: true, 36: true, 37: false } },
    // Slow needs most of the last 20: a few late replies are only a slow network.
    { id: 'little-slow', offsets: repeat(30, 4_900), flags: { 1: false, 20: false, 30: false } },
    { id: 'slow', offsets: repeat(30, 5_100), flags: { 20: true, 30: true } },
    { id: 'some-slow', offsets: [...repeat(20, 0), ...repeat(9, 30_000), ...repeat(20, 0)], flags: { 20: false, 21: false, 29: false, 40: false, 49: false } },
    { id: 'turns-slow', offsets: [...repeat(20, 0), ...repeat(11, 5_100), ...repeat(20, 0)], flags: { 20: false, 29: false, 31: true, 32: true, 50: true, 51: false } },
  ]
  const sources = cases.map(({ id }) => pushedSource({ id, provides: ['positions'] }))
  const app = await createTestApp({ pack: 'testfield', startMs: START, sources: sources.map(({ source }) => source) })
  check.after(() => app.close())
  for (let reply = 1; reply <= 51; reply++) {
    await app.advance(1000)
    const now = app.clock.now()
    for (const [i, { offsets }] of cases.entries()) {
      const offset = offsets[reply - 1]
      if (offset !== undefined) sources[i]!.push({ providerNow: now - offset, positions: [{ ...rowAt(1, now), observedAt: now - offset }] })
    }
    await app.advance(0)
    for (const { id, offsets, flags } of cases) {
      if (reply > offsets.length) continue
      // Between two listed replies with the same answer the flag must not change either.
      const listed = Object.keys(flags).map(Number)
      const before = listed.findLast((n) => n <= reply); const after = listed.find((n) => n >= reply)
      if (before === undefined || after === undefined || flags[before] !== flags[after]) continue
      assert.equal(clockSuspect(app, id), flags[before], `${id}, reply ${reply}`)
      check.sample()
    }
  }
})

acceptance('MRG-3', 'provider time in seconds or milliseconds, and an age for each position', { samples: 8 }, async (check) => {
  await check.row('P-A03', async () => {
    const { center } = testPack('testfield')
    for (const unit of ['seconds', 'milliseconds']) {
      const seenPos = [0, 1.7, 12.3, 59, 61, -3]
      const provider = controlledSource((now) => readReadsb({
        now: unit === 'seconds' ? now / 1000 : now,
        ac: seenPos.map((seen_pos, i) => ({ hex: `a0000${i + 1}`, lat: center.lat + 0.02 * i, lon: center.lon, alt_baro: 3000, gs: 100, track: 90, type: 'adsb_icao', seen: 0, seen_pos })),
      }, { sourceId: 'provider', list: 'ac' }), { id: 'provider', provides: ['positions'], intervalMs: POLL_MS, idleIntervalMs: POLL_MS })
      const app = await createTestApp({ pack: 'testfield', startMs: START, sources: [provider.source] })
      check.after(() => app.close())
      const now = app.clock.now()
      const observedAt = (n: number) => mustHave(app, aircraft(n), `with a time in ${unit}`).position.observedAt
      near(observedAt(1), now, `${unit}, 0 s old`); check.sample()
      near(observedAt(2), now - 1_700, `${unit}, 1.7 s old`); check.sample()
      near(observedAt(3), now - 12_300, `${unit}, 12.3 s old`); check.sample()
      near(observedAt(4), now - 59_000, `${unit}, 59 s old`); check.sample()
      // Over 60 s is too old to show (js/traffic.js:125), and an age below nothing counts as nothing (js/traffic.js:124).
      assert.equal(flightOf(app, aircraft(5)), undefined, `${unit}: shown though 61 s old`); check.sample()
      near(observedAt(6), now, `${unit}, from the future`); check.sample()
      assert.equal(clockSuspect(app, 'provider'), false); check.sample()
      await app.close()
    }
  })
})
