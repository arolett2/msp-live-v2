// RPL-1, the rules of a replay alone: the busiest hour, where a replay and a clip open, the offer when it is quiet.
// Numbers from the old js/replay.js:190-290 and js/flightbook.js:12-15, js/ui/flightbook.js:100.
import assert from 'node:assert/strict'
import { clipBounds } from '@msp-live/engine'
import type { HistoryIndex, Movement, Ms } from '@msp-live/model'
import { RATES, busiestHour, clipStart, quietOffer, startOf } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { HOUR, MIN, SEC, START } from '../fixtures/resolving.ts'

const TEN = 10 * MIN
// Counts of each ten minutes, the last of them ending at `to`.
const index = (to: Ms, counts: [arrivals: number, departures: number][], more: Partial<HistoryIndex> = {}): HistoryIndex => {
  const from = to - counts.length * TEN
  return {
    apiVersion: 1, airport: 'kmsp', mode: 'live', serverNow: to, enabled: true, from, to, frames: counts.length * 60, simulatedFrames: 0,
    buckets: counts.map(([arrivals, departures], i) => ({ t: from + i * TEN, arrivals, departures, aircraft: 9 })), movements3h: counts.slice(-18).reduce((sum, [a, d]) => sum + a + d, 0), ...more,
  }
}
const quiet = (n: number): [number, number][] => Array.from({ length: n }, () => [0, 0])
const flight = (direction: Movement['direction'], t: Ms, since: Ms, end: Ms, partial = false): Movement =>
  ({ id: `icao:a00101.${t}.${direction}`, aircraftId: 'icao:a00101', direction, partial, t, notBefore: t - 5 * SEC, since, end, aliases: [], simulated: false, ...(partial ? { gapMs: 60 * SEC } : { runway: '30L' }) })

acceptance('RPL-1', 'the busiest hour of the last three, and where a replay opens', { samples: 11 }, (check) => {
  assert.deepEqual([...RATES], [1, 10, 30, 60]); check.sample()
  // Seven movements from 40 min on, arrivals and departures together; five elsewhere.
  const day = index(START, [...quiet(2), [2, 3], ...quiet(6), [1, 1], [0, 1], [2, 0], [0, 0], [1, 0], [0, 1], ...quiet(3)])
  assert.deepEqual(busiestHour(day), { from: day.from! + 9 * TEN, to: day.from! + 15 * TEN, movements: 7 }); check.sample()
  // More than three hours ago does not count, however busy.
  const long = index(START, [[30, 30], ...quiet(3), [1, 0], ...quiet(17)])
  assert.deepEqual(busiestHour(long), { from: START - 18 * TEN, to: START - 12 * TEN, movements: 1 }); check.sample()
  assert.equal(busiestHour(index(START, [[30, 30], ...quiet(18)])), undefined, 'nothing in the last three hours')
  assert.equal(busiestHour(index(START, quiet(12))), undefined); check.sample()
  assert.deepEqual(busiestHour(index(START, [[1, 0], ...quiet(6), [1, 0]])), { from: START - 8 * TEN, to: START - 2 * TEN, movements: 1 }, 'the first of two alike'); check.sample()
  assert.deepEqual(busiestHour(index(START, [...quiet(3), [0, 0], [4, 0]])), { from: START - 5 * TEN, to: START, movements: 4 }, 'it ends with the recording'); check.sample()

  assert.equal(startOf(day, false), START - 30 * MIN, 'the last 30 minutes'); check.sample()
  assert.equal(startOf(day, true), day.from! + 9 * TEN, 'nothing moves now: the busiest hour'); check.sample()
  assert.equal(startOf(index(START, quiet(12)), true), START - 30 * MIN, 'nothing moved then either'); check.sample()
  const short = index(START, quiet(2))
  assert.deepEqual([startOf(short, false), startOf(short, true)], [short.from, short.from], 'never before the recording begins'); check.sample()
  assert.equal(startOf(index(START, [...quiet(1), [3, 0], ...quiet(1)]), true), START - 3 * TEN); check.sample()
})

acceptance('RPL-1', 'the part of a recording that is one flight, and where it opens', { samples: 10 }, (check) => {
  const t = START, early = t - HOUR, late = t + 4 * MIN
  for (const [what, movement, bounds, start] of [
    ['a landing', flight('arrival', t, early, late), [t - 5 * MIN, late], t - 90 * SEC], ['a take-off', flight('departure', t, early, late), [t - 2 * MIN, late], t - 33 * SEC],
    ['a landing heard for 60 s before', flight('arrival', t, t - 60 * SEC, late), [t - 60 * SEC, late], t - 60 * SEC], ['a take-off heard for 20 s before', flight('departure', t, t - 20 * SEC, late), [t - 20 * SEC, late], t - 20 * SEC],
    // A gap hid the take-off: it opens where the climb is first heard, even if that is after its time.
    ['a climb after a gap', flight('departure', t, t + 5 * SEC, late, true), [t + 5 * SEC, late], t + 5 * SEC], ['an approach before a gap', flight('arrival', t, early, t + 10 * SEC, true), [t - 5 * MIN, t + 10 * SEC], t - 90 * SEC],
    ['a climb heard long before', flight('departure', t, t - 100 * SEC, late, true), [t - 100 * SEC, late], t - 100 * SEC],
  ] as const) {
    assert.deepEqual(clipBounds(movement), { from: bounds[0], to: bounds[1] }, what); assert.equal(clipStart(movement), start, what); check.sample()
  }
  for (const direction of ['arrival', 'departure'] as const) {
    const it = flight(direction, t, t - 3 * MIN, late), { from, to } = clipBounds(it)
    assert.ok(clipStart(it) >= from && clipStart(it) <= to); check.sample()
  }
  assert.equal(clipStart(flight('departure', t, t - 10 * MIN, late, true)), t - 2 * MIN, 'never before the clip begins'); check.sample()
})

acceptance('RPL-1', 'the offer when no one arrives or departs', { samples: 12 }, (check) => {
  const hours = { from: '22:00', to: '06:30' }, noon = 12 * 60
  const five = index(START, [...quiet(3), [2, 0], [0, 3], ...quiet(4)]), four = index(START, [...quiet(3), [2, 0], [0, 2], ...quiet(4)])
  const kind = (history: HistoryIndex | undefined, moving: number, minutes: number): string | undefined => quietOffer(history, moving, minutes, hours)?.kind
  // In the pack's quiet hours, over midnight, to the minute.
  for (const [history, moving, minutes, want] of [
    [five, 0, noon, 'busy-hour'], [five, 0, 0, 'busy-hour'], [five, 1, noon, undefined], [four, 0, noon, undefined], [four, 1, 0, undefined],
    [four, 0, 22 * 60 - 1, undefined], [four, 0, 22 * 60, 'simulated-rush'], [four, 0, 0, 'simulated-rush'], [undefined, 0, 6 * 60 + 29, 'simulated-rush'], [undefined, 0, 6 * 60 + 30, undefined],
  ] as const) { assert.equal(kind(history, moving, minutes), want, `${history?.movements3h ?? 'no'} movements, ${moving} moving, minute ${minutes}`); check.sample() }
  const busy = quietOffer(five, 0, noon, hours)!, rush = quietOffer(four, 0, 0, hours)!
  assert.deepEqual([busy.open.at, busy.open.simulation, busy.open.rate ?? 30], [five.from, undefined, 30], 'the start of that hour, at the usual speed'); check.sample()
  assert.deepEqual([rush.open.simulation, rush.open.rate, rush.button], ['rush', 10, 'Simulated rush (synthetic)']); check.sample()
})
