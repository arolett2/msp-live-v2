// Invented tracks at an invented airport, 1,000 ft high, with one runway landing north.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMovementDetector, legDirectionAt, MOVEMENT, splitLegs } from '@msp-live/engine'
import type { MovementSample } from '@msp-live/engine'
import { createField } from '@msp-live/model'
import type { AircraftId, AirportPack, Movement } from '@msp-live/model'

const center = { lat: 40, lon: 10 }, field = createField(center), T0 = Date.UTC(2026, 0, 15, 18), SEC = 1000, MIN = 60_000
const at = (north: number, east = 0) => field.toLatLon({ x: east, y: north })
const threshold = at(-1500)
const pack = {
  center, elevationMslFt: 1000,
  runwayEnds: [
    { name: '36', runway: '18/36', threshold: [threshold.lon, threshold.lat], trueBearingDeg: 0, lengthM: 3000 },
    { name: '18', runway: '18/36', threshold: [at(1500).lon, at(1500).lat], trueBearingDeg: 180, lengthM: 3000 },
  ],
} as unknown as AirportPack
const ID: AircraftId = 'icao:e00001'

type Leg = Partial<MovementSample> & { north: number; onGround: boolean }
// A report each 2 s from `t`. Heights are written here above the field; a report has them above sea level.
const track = (t: number, count: number, make: (k: number) => Leg): MovementSample[] => Array.from({ length: count }, (_, k) => {
  const { north, altFt, ...rest } = make(k)
  return { t: t + k * 2000, ...at(north), groundSpeedKt: 0, trackDeg: 0, callsign: 'TST1', ...rest, ...(altFt === undefined ? {} : { altFt: altFt + pack.elevationMslFt }) }
})
const roll = (t: number, more: Partial<MovementSample> = {}) => track(t, 10, (k) => ({ north: -1400 + 6 * k * k, onGround: true, groundSpeedKt: 10 * k, ...more })) // to 90 kt
const flat = (t: number, more: Partial<MovementSample> = {}) => track(t, 5, (k) => ({ north: -900 + 100 * k, onGround: false, altFt: 25, groundSpeedKt: 100 + 10 * k, verticalRateFpm: 0, ...more }))
const climb = (t: number, count: number, more: Partial<MovementSample> = {}) => track(t, count, (k) => ({ north: 150 * k, onGround: false, altFt: 100 + 60 * k, groundSpeedKt: 160, verticalRateFpm: 1800, ...more }))
const approach = (t: number, count: number, more: Partial<MovementSample> = {}) => track(t, count, (k) => ({ north: -1300 - 140 * (count - k), onGround: false, altFt: 20 + 24 * (count - k), groundSpeedKt: 140, verticalRateFpm: -720, ...more }))
const rollout = (t: number, count: number, more: Partial<MovementSample> = {}) => track(t, count, (k) => ({ north: Math.min(1000, -1200 + 60 * k), onGround: true, groundSpeedKt: Math.max(0, 120 - 5 * k), ...more }))
const feed = (samples: MovementSample[], detector = createMovementDetector(pack)): Movement[] => samples.flatMap((sample) => detector.step(ID, sample) ?? [])

const departure = [...roll(T0), ...flat(T0 + 20 * SEC), ...climb(T0 + 30 * SEC, 120)] // the wheels leave after 30 s

test('a lift-off is confirmed by the climb, not by the ground flag that clears 10 s earlier', () => {
  const [first, ...later] = feed(departure)
  assert.deepEqual(first, {
    id: `${ID}.${T0 + 30 * SEC}.departure`, aircraftId: ID, direction: 'departure', partial: false, t: T0 + 30 * SEC, notBefore: T0 + 28 * SEC,
    since: T0, end: T0 + 30 * SEC, callsign: 'TST1', aliases: ['TST1'], runway: '36', simulated: false,
  })
  // Its clip grows with each report for two minutes, under the same id.
  assert.equal(later.length, MOVEMENT.clipAfterMs / 2000)
  assert.deepEqual(later.at(-1), { ...first, end: first!.t + MOVEMENT.clipAfterMs })
  assert.equal(first!.end, T0 + 30 * SEC, 'what was given out does not change')
})

test('without a vertical rate, the climb is 60 ft above the first height reported after the ground flag cleared', () => {
  const heights = [undefined, 25, 25, 45, 65, 84, 85]
  const [first] = feed([...roll(T0), ...track(T0 + 20 * SEC, heights.length, (k) => {
    const altFt = heights[k]
    return { north: -800 + 150 * k, onGround: false, groundSpeedKt: 140, ...(altFt === undefined ? {} : { altFt }) }
  })])
  assert.equal(first?.t, T0 + 32 * SEC)
})

test('nothing for a flickering flag without a climb, for a vehicle, or for a landing first seen on the ground', () => {
  assert.deepEqual(feed([...roll(T0), ...flat(T0 + 20 * SEC), ...rollout(T0 + 30 * SEC, 20)]), [])
  assert.deepEqual(feed(departure.map((s) => ({ ...s, category: 'C2' }))), [])
  assert.deepEqual(feed(rollout(T0, 20)), [])
})

test('a landing elsewhere is not ours, though the leg records it', () => {
  const away = [...approach(T0, 30), ...rollout(T0 + MIN, 10)].map((s) => ({ ...s, lat: s.lat + 6 / 60 }))
  assert.deepEqual(feed(away), [])
  const [leg] = splitLegs(ID, away, pack)
  assert.deepEqual([leg!.landings, leg!.arrivedHere, legDirectionAt(leg!, T0)], [[{ t: T0 + MIN, notBefore: T0 + 58 * SEC, here: false }], undefined, undefined])
})

test('the limits are heights above the field: a ground report below 2,059 ft of it is a landing, above it is not', () => {
  const down = (altFt: number) => [...track(T0, 10, () => ({ north: -1000, onGround: false, altFt, groundSpeedKt: 120, verticalRateFpm: -700 })), ...rollout(T0 + 20 * SEC, 5)]
  assert.deepEqual([2050, 2070].map((altFt) => feed(down(altFt)).length > 0), [true, false])
  assert.deepEqual([2050, 2070].map((altFt) => splitLegs(ID, down(altFt), pack)[0]!.landings.length), [1, 0])
})

test('a callsign that comes after the lift-off names that flight, also when its clip has ended', () => {
  const late = departure.map((s) => (s.t < T0 + 3 * MIN ? { ...s, callsign: 'OLD9' } : s))
  const last = feed(late).at(-1)!
  assert.deepEqual([last.callsign, last.aliases, last.end], ['OLD9', ['OLD9', 'TST1'], T0 + 30 * SEC + MOVEMENT.clipAfterMs])
  const early = feed(departure.map((s) => (s.t < T0 + MIN ? { ...s, callsign: 'OLD9' } : s)))
  const three = feed(departure.map((s) => ({ ...s, callsign: s.t < T0 + MIN ? 'OLD9' : s.t < T0 + 70 * SEC ? 'MID5' : 'TST1' })))
  assert.deepEqual(three.at(-1)!.aliases, ['OLD9', 'MID5', 'TST1'])
  const named = early.slice(early.findIndex((m) => m.aliases.length === 2))
  assert.ok(named.length > 40 && named.every((m, i) => m.aliases.length === 2 && m.end === T0 + MIN + i * 2 * SEC), 'both the name and the longer clip are kept')
})

test('after a landing, a new callsign on the ground begins the next flight', () => {
  const landed = [...approach(T0, 30), ...rollout(T0 + MIN, 20)]
  const out = (callsign: string) => [...track(T0 + 100 * SEC, 20, () => ({ north: -1400, onGround: true, callsign })), ...departure.map((s) => ({ ...s, t: s.t + 140 * SEC, callsign }))]
  const second = (samples: MovementSample[]) => feed(samples).findLast((m) => m.direction === 'departure')!
  assert.deepEqual([second([...landed, ...out('TST2')]).aliases, second([...landed, ...out('TST2')]).since], [['TST2'], T0 + 100 * SEC])
  assert.deepEqual([second([...landed, ...out('TST1')]).aliases, second([...landed, ...out('TST1')]).since], [['TST1'], T0])
})

test('saved as JSON at any report and loaded again, it goes on as if nothing had happened', () => {
  // A landing, a turnaround, a lift-off with a late callsign, a gap that begins on the ground and a partial climb.
  const samples = [
    ...approach(T0, 30), ...rollout(T0 + MIN, 20), ...departure.map((s) => ({ ...s, t: s.t + 2 * MIN, callsign: s.t < T0 + MIN ? 'OLD9' : 'TST2' })),
    ...roll(T0 + 60 * MIN), ...climb(T0 + 61 * MIN, 30),
  ]
  const whole = feed(samples)
  assert.deepEqual([...new Set(whole.map((m) => `${m.partial ? 'partial ' : ''}${m.direction}`))], ['arrival', 'departure', 'partial departure'])
  for (let cut = 1; cut < samples.length; cut++) {
    const first = createMovementDetector(pack), before = feed(samples.slice(0, cut), first)
    const after = feed(samples.slice(cut), createMovementDetector(pack, { from: JSON.parse(JSON.stringify(first.save())) }))
    assert.deepEqual([...before, ...after], whole, `cut at ${cut}`)
  }
})

test('closed clips are not given again, and the next event still is', () => {
  const detector = createMovementDetector(pack)
  assert.ok(feed([...approach(T0, 30), ...rollout(T0 + MIN, 3)], detector).length > 0)
  detector.closeClips()
  assert.deepEqual(feed(rollout(T0 + MIN + 6 * SEC, 17), detector), [])
  detector.step(ID, { ...departure[0]!, t: T0 + 2 * MIN - SEC })
  assert.equal(feed(departure.map((s) => ({ ...s, t: s.t + 2 * MIN })), detector)[0]?.t, T0 + 2 * MIN + 30 * SEC)
  // The name of a flight that left before the clips were closed is history's business too.
  detector.closeClips()
  assert.equal(detector.step(ID, { ...departure.at(-1)!, t: T0 + 2 * MIN + 272 * SEC, callsign: 'NEW1' }), undefined)
})

test('simulated movements say so in their id; a forgotten aircraft starts anew; an old one is not saved', () => {
  assert.equal(feed(departure, createMovementDetector(pack, { simulated: true }))[0]!.id, `${ID}.${T0 + 30 * SEC}.departure.s`)
  const detector = createMovementDetector(pack)
  feed(departure.slice(0, 15), detector)
  detector.forget(ID)
  assert.deepEqual(feed(departure.slice(15), detector), [])
  detector.step('icao:e00002', { ...departure[0]!, t: T0 + 60 * MIN })
  assert.equal((detector.save() as unknown[]).length, 1)
  assert.deepEqual(createMovementDetector(pack).save(), [])
})

test('legs: reports in any order, none at all, and the later of two callsigns held equally long', () => {
  assert.deepEqual(splitLegs(ID, [], pack), [])
  assert.deepEqual(splitLegs(ID, departure.toReversed(), pack), splitLegs(ID, departure, pack))
  const [leg] = splitLegs(ID, climb(T0, 21).map((s, k) => ({ ...s, callsign: k < 10 ? 'AAA1' : 'BBB1' })), pack)
  assert.equal(leg!.callsign, 'BBB1')
})

test('legs: a turnaround is cut at a new callsign, else after the longest hole, else in the longest stop', () => {
  const stand = (from: number, to: number, callsign = 'TST1', groundSpeedKt = 0) => track(T0 + from * MIN, (to - from) * 30, () => ({ north: 500, onGround: true, groundSpeedKt, callsign }))
  const out = (minutes: number) => departure.map((s) => ({ ...s, t: s.t + minutes * MIN }))
  const cut = (between: MovementSample[]) => {
    const legs = splitLegs(ID, [...approach(T0, 30), ...rollout(T0 + MIN, 30), ...between, ...out(40)], pack)
    assert.equal(legs.length, 2)
    assert.equal(legs[0]!.uncertain.boundary, legs[1]!.uncertain.boundary)
    return [(legs[1]!.start - T0) / MIN, legs[1]!.uncertain.boundary]
  }
  assert.deepEqual(cut([...stand(2, 12), ...stand(20, 30), ...stand(37, 38, 'TST2'), ...stand(38, 40, 'TST2')]), [37, false])
  assert.deepEqual(cut([...stand(2, 12), ...stand(20, 32), ...stand(38, 40)]), [20, true])
  assert.deepEqual(cut([...stand(2, 6), ...stand(6, 8, 'TST1', 10), ...stand(8, 28), ...stand(28, 40, 'TST1', 10)]), [18, true])
})
