import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine, kindOf, seedEngine } from '@msp-live/engine'
import { createField } from '@msp-live/model'
import type { AcceptedPosition, AircraftId, AirportPack, Engine, Ms, RecordedFrame, RecordedStatus } from '@msp-live/model'

// A made-up airport at 1,000 ft with one runway, landing and taking off north.
const pack = {
  id: 'invented', center: { lat: 0, lon: 0 }, elevationMslFt: 1000, ellipsoidHeightM: 290,
  runwayEnds: [{ name: '36', runway: '18/36', threshold: [0, 0], trueBearingDeg: 0, lengthM: 3000 }, { name: '18', runway: '18/36', threshold: [0, 3000 / 111_320], trueBearingDeg: 180, lengthM: 3000 }],
  nearbyFields: [],
  classifier: { rangeNm: 45, farNm: 20, behindNm: 12, fitLow: -1, fitHigh: 1.3,
    climbTable: [[0, -300, 0, 800], [5, 2100, 2850, 4200], [20, 8500, 10300, 14000], [90, 11250, 30150, 37750]],
    bands: { arrMin: { baseFt: -700, ftPerNm: 230 }, arrMax: { baseFt: 8000, ftPerNm: 400 }, lvlMax: { baseFt: 2500, ftPerNm: 450 }, lvlAny: { baseFt: 9000, ftPerNm: 400 },
      depMin: { baseFt: -1500, ftPerNm: 420, fromNm: 4, capFt: 9000 }, depMax: { baseFt: 12000, ftPerNm: 600 } } },
} as unknown as AirportPack
const field = createField(pack.center), ID: AircraftId = 'icao:f00001'

interface At { s: number; y: number; x?: number; ground?: 'ground' | 'air' | 'unknown'; ft?: number; kt: number; fpm?: number; track?: number } // metres from the threshold of 36
const position = ({ s, y, x = 0, ground = 'ground', ft, kt, fpm, track = 0 }: At): AcceptedPosition => ({
  observedAt: s * 1000, receivedAt: s * 1000, movedAt: s * 1000, source: 'invented', method: 'adsb', ...field.toLatLon({ x, y }), ground,
  groundSpeedKt: kt, trackDeg: track, ...(ft === undefined ? {} : { altBaroFt: 1000 + ft }), ...(fpm === undefined ? {} : { verticalRateFpm: fpm }),
})
const hear = (engine: Engine, ...reports: At[]): RecordedStatus[] => reports.map((report) => {
  engine.accept({ aircraftId: ID, report: position(report), identity: { category: 'A3', callsign: 'TST1' } })
  return engine.status(ID)!
})
const last = (statuses: RecordedStatus[]): RecordedStatus => statuses.at(-1)!
const runwayOf = ({ runway }: RecordedStatus): string => (runway.state === 'known' ? `${runway.value.name} ${runway.value.relation}` : runway.reason)
const from = (s: number, reports: At[]): At[] => reports.map((r) => ({ ...r, s: r.s + s }))

const ROLL: At[] = [{ s: 0, y: 60, kt: 8 }, { s: 5, y: 120, kt: 35 }, { s: 10, y: 300, kt: 70 }, { s: 15, y: 550, kt: 100, ground: 'air', ft: 0 }, { s: 20, y: 850, kt: 130, ground: 'air', ft: 0 }]
const CLIMB: At[] = [{ s: 25, y: 1200, kt: 150, ground: 'air', ft: 150, fpm: 1800 }, { s: 30, y: 1600, kt: 155, ground: 'air', ft: 300, fpm: 1800 }]
const APPROACH: At[] = [5, 4, 3, 2, 1, 0].map((n, i) => ({ s: i * 10, y: -n * 750 - 100, kt: 140, ground: 'air', ft: n * 130 + 30, fpm: -700 }))
const ROLLOUT: At[] = [{ s: 55, y: 400, kt: 120 }, { s: 60, y: 700, kt: 90 }, { s: 65, y: 900, kt: 50 }, { s: 70, y: 1000, kt: 15 }]

test('kinds', () => {
  assert.deepEqual(['C1', 'C2', 'A7', 'A1', 'B1', 'B4', 'A3', 'C3', undefined].map(kindOf), ['vehicle', 'vehicle', 'heli', 'light', 'light', 'light', 'jet', 'jet', 'jet'])
})

test('a take-off is one departure from the first roll on: no "lifted off" while rolling, no "on the ground" in the climb', () => {
  const engine = createEngine(pack), said = hear(engine, ...ROLL, ...CLIMB)
  assert.deepEqual(said.map((s) => s.role.value), ['ground', 'departing', 'departing', 'departing', 'departing', 'departing', 'departing'])
  assert.deepEqual(said.map((s) => s.liftedOffHere), [false, false, false, false, false, true, true])
  assert.deepEqual(said.map((s) => s.role.asOf), [0, 5000, 5000, 5000, 5000, 5000, 5000])
  assert.equal(last(said).role.basis, 'observed')
  assert.equal(said[4]!.takeoff?.phase, 'roll', 'a status given out does not change later')
  assert.deepEqual(engine.takeMovements().map((m) => [m.direction, m.runway]), [['departure', '36']])
})

test('it stays departing at the first report of the climb, when only the take-off rule knows that it flies', () => {
  const said = hear(createEngine(pack), ...ROLL.map(({ ft: _, ...r }) => ({ ...r, ground: 'ground' as const })), ...CLIMB)
  assert.deepEqual(said.slice(1).map((s) => s.role.value), Array(6).fill('departing'))
  assert.ok(said.slice(1).every((s) => s.role.asOf === 5000))
})

test('a rejected take-off whose flag had cleared, and a flicker at the gate, are no landing', () => {
  const rejected = hear(createEngine(pack), ...ROLL, { s: 25, y: 1100, kt: 105, ground: 'air', ft: 0 }, { s: 30, y: 1300, kt: 60 }, { s: 35, y: 1400, kt: 20 })
  assert.ok(rejected.some((s) => s.takeoff?.phase === 'rejected'))
  assert.ok(rejected.every((s) => !s.landedHere)); assert.equal(last(rejected).role.value, 'ground')
  const gate = { y: 1500, x: 900, kt: 0 }
  assert.ok(hear(createEngine(pack), { ...gate, s: 0 }, { ...gate, s: 5, ground: 'air', ft: 20 }, { ...gate, s: 10, ground: 'air', ft: 0 }, { ...gate, s: 15 }).every((s) => !s.landedHere))
})

test('a touch-and-go lifted off here, though it was never slow on the ground', () => {
  const engine = createEngine(pack)
  const said = hear(engine, ...APPROACH, { s: 55, y: 400, kt: 120 }, { s: 60, y: 700, kt: 110 }, { s: 65, y: 1000, kt: 120, ground: 'air', ft: 20, fpm: 0 }, { s: 70, y: 1300, kt: 130, ground: 'air', ft: 120, fpm: 1500 })
  assert.deepEqual([last(said).landedHere, last(said).liftedOffHere, last(said).takeoff?.phase], [true, true, 'none'])
  assert.deepEqual(engine.takeMovements().map((m) => m.direction), ['arrival', 'departure'])
})

test('the next take-off ends the landing before it', () => {
  const engine = createEngine(pack), landed = last(hear(engine, ...APPROACH, ...ROLLOUT))
  assert.deepEqual([runwayOf(landed), landed.landedHere], ['36 landed', true])
  const parked = Array.from({ length: 30 }, (_, i): At => ({ s: 80 + i * 10, y: 1500, x: 900, kt: 0 }))
  assert.equal(last(hear(engine, ...parked)).landedHere, true)
  const said = hear(engine, ...from(400, [...ROLL, ...CLIMB]))
  assert.deepEqual([runwayOf(said[1]!), said[1]!.landedHere], ['36 on', false])
  assert.deepEqual([last(said).role.value, last(said).landedHere, last(said).liftedOffHere], ['departing', false, true])
  assert.notEqual(runwayOf(last(said)), '36 landed')
})

test('first heard climbing out low, it is a climb; an aircraft that was heard flying before is not', () => {
  const climbing = CLIMB.map((r) => ({ ...r, y: r.y + 3000, ft: r.ft! + 500 }))
  assert.deepEqual(hear(createEngine(pack), ...climbing).map((s) => s.takeoff?.phase), ['climb', 'climb'])
  assert.ok(hear(createEngine(pack), { s: 20, y: 3500, kt: 150, ground: 'air', ft: 500, fpm: 0 }, ...climbing).every((s) => s.takeoff?.phase === 'none'))
})

test('a report that does not say proves no lift-off, whatever its height and speed, and no rejected take-off', () => {
  const engine = createEngine(pack)
  const said = hear(engine, ...ROLL, ...CLIMB.map((r) => ({ ...r, ground: 'unknown' as const })))
  assert.equal(last(said).takeoff?.phase, 'roll'); assert.equal(last(said).liftedOffHere, false); assert.deepEqual(engine.takeMovements(), [])
  const up = last(hear(engine, { s: 35, y: 2000, kt: 160, ground: 'air', ft: 500, fpm: 1800 }))
  assert.deepEqual([up.takeoff?.phase, up.takeoff?.liftoff], ['airborne', { notBefore: 30_000, notAfter: 35_000, groundSpeedKt: 160 }])
  // Nor is it the second report in the air that the classifier waits for.
  const fast = { x: 900, kt: 100, ft: 100 }, two = createEngine(pack)
  assert.equal(last(hear(two, { s: 0, y: 0, x: 900, kt: 10 }, { ...fast, s: 5, y: 200, ground: 'air' }, { ...fast, s: 10, y: 450, ground: 'unknown' })).role.value, 'ground')
  assert.notEqual(last(hear(two, { ...fast, s: 15, y: 700, ground: 'air' })).role.value, 'ground')
  // The flag goes silent before it clears, and the aircraft leaves the runway behind.
  const silent = hear(createEngine(pack), ...ROLL.slice(0, 3), { s: 15, y: 1500, kt: 150, ground: 'unknown' }, { s: 20, y: 4000, kt: 160, ground: 'unknown', ft: 700, fpm: 1800 })
  assert.ok(silent.every((s) => s.takeoff?.phase !== 'rejected'))
})

test('time passing lets go of an old take-off and of nothing else', () => {
  const engine = createEngine(pack), rolling = last(hear(engine, ...ROLL))
  engine.tick(40_000); assert.deepEqual(engine.status(ID), rolling)
  engine.tick(40_001)
  assert.deepEqual(engine.status(ID), { ...rolling, takeoff: { phase: 'none', why: 'no report for 20 s' } })
})

// ---------------------------------------------------------------- after a restart

const frame = (report: At | undefined, s = report!.s, simulated = false): RecordedFrame => ({
  t: s * 1000, simulated, runwaysInUse: [],
  aircraft: report ? [{ aircraftId: ID, kind: 'jet', identity: { category: { value: 'A3', basis: 'reported', source: 'invented', asOf: 0 as Ms } }, position: position(report), status: {} as RecordedStatus }] : [],
})
const seeded = (...frames: RecordedFrame[]): Engine => { const engine = createEngine(pack); seedEngine(engine, frames); return engine }

test('recorded frames give the state and the runways, and no movement again', () => {
  const engine = seeded(...[...APPROACH, ...ROLLOUT.slice(0, 2)].map((r) => frame(r)))
  assert.equal(engine.status(ID)?.landedHere, true)
  assert.deepEqual(engine.runwaysInUse(60_000).map((r) => r.name), ['36'])
  hear(engine, ...ROLLOUT.slice(2))
  assert.deepEqual(engine.takeMovements(), [])
})

test('made-up frames are left out, and so is an aircraft that was on the ground and then gone for 2 minutes', () => {
  assert.equal(seeded(frame(APPROACH[0]!, 0, true)).status(ID), undefined)
  const parked = frame({ s: 0, y: 1500, x: 900, kt: 0 }), without = (s: number) => frame(undefined, s)
  assert.equal(seeded(parked, without(60), without(119)).status(ID)?.role.value, 'ground')
  assert.equal(seeded(parked, without(60), without(121)).status(ID), undefined)
  // Back again, it starts anew: in the air at 60 kt, which would not end an old state on the ground.
  const back = frame({ s: 200, y: 1500, x: 900, kt: 60, ground: 'air', ft: 100 })
  assert.equal(seeded(parked, without(121), back).status(ID)?.role.value, 'passing')
  // In the air it may only have been out of what history keeps.
  assert.equal(seeded(frame(APPROACH[0]!), without(60), without(200)).status(ID)?.role.value, 'arriving')
})

test('the first report long after the recorded ones is taken at its word', () => {
  const away: At = { s: 200, y: 90_000, kt: 300, ground: 'air', ft: 30_000, fpm: 0 }
  assert.equal(last(hear(seeded(frame(APPROACH[0]!)), away)).role.value, 'passing')
  assert.equal(last(hear(seeded(frame(APPROACH[0]!)), { ...away, s: 15 })).role.value, 'arriving')
})

test('an aircraft known only from before a restart is let go once the others are back', () => {
  const engine = createEngine(pack)
  hear(engine, ...APPROACH)
  const again = createEngine(pack, engine.save()), other: AircraftId = 'icao:f00002'
  again.tick(1_000_000); assert.ok(again.status(ID), 'nobody was heard yet')
  again.accept({ aircraftId: other, report: position({ s: 1000, y: 0, kt: 0 }), identity: {} })
  again.tick(1_090_000); assert.ok(again.status(ID))
  again.tick(1_090_001); assert.equal(again.status(ID), undefined); assert.ok(again.status(other))
})

test('a saved state is plain JSON and shares nothing with the engine', () => {
  const engine = createEngine(pack)
  hear(engine, ...APPROACH)
  const saved = engine.save(), text = JSON.stringify(saved)
  assert.deepEqual(JSON.parse(text), saved)
  hear(engine, ...ROLLOUT)
  assert.equal(JSON.stringify(saved), text)
})
