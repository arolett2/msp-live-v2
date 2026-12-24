// The words of Takeoff Cam, and what the acceptance tests leave out of its rules. Invented aircraft.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NO_TYPES, createCatalog } from '@msp-live/engine/shared'
import type { Flight } from '@msp-live/model'
import { START_FILTERS, chooseDeparture, nextTakeoffStep, noDepartureWords, takeoffCardWords, takeoffOffers, takeoffReplayStart, whyNotDeparture } from '@msp-live/viewer'
import { takeoffLowerThird, takeoffRules } from '../src/camera/run-takeoff.ts'
import type { Film } from '../src/camera/studio.ts'
import type { CameraParts } from '../src/camera/subject-camera.ts'
import type { FrameInfo } from '../src/scene/frame.ts'
import type { PartName } from '../src/ui/captions.ts'
import { NOW, climbing, departing, drawnAt, flight, movement, onFinal, onRunway, pack } from '../../../tests/fixtures/camera-rules.ts'

const SEC = 1000, MIN = 60 * SEC
const left = (agoS: number) => ({ phase: 'airborne' as const, liftoff: { notBefore: NOW - (agoS + 5) * SEC, notAfter: NOW - agoS * SEC, groundSpeedKt: 148.6 } })
const routed = (one: Flight, from: string, to: string): Flight => ({
  ...one, route: { state: 'known', basis: 'reported', source: 'x', asOf: NOW, value: { shows: 'route', origin: { iata: from }, destination: { iata: to }, airline: 'Sample Air' } },
})

const takeoffParts = (...facts: Parameters<typeof takeoffLowerThird>) => takeoffLowerThird(...facts).sub as Partial<Record<PartName, string>>

test('the lower third: what it does, no height before it flies, an age always, and a route only if it begins here', () => {
  const lined = onRunway({ phase: 'lineup' }, { callsign: 'EDV5198', type: 'CRJ9', end: '17' })
  assert.deepEqual(takeoffParts(lined, '17', NOW, pack), {
    airline: 'Endeavor Air', type: 'CRJ9', route: 'from MSP', runway: 'Rwy 17 (inferred from its position)', state: 'lined up', speed: '0 kt', age: 'report 1 s old',
  })
  const rolls = takeoffParts(routed(onRunway({ phase: 'roll' }, { speedKt: 99, callsign: 'EDV5198' }), 'MSP', 'LAS'), '30L', NOW, pack)
  assert.deepEqual([rolls.airline, rolls.route, rolls.state, rolls.estimate], ['Sample Air', 'MSP → LAS', 'take-off roll', undefined])
  assert.equal(takeoffParts(routed(lined, 'LAS', 'MSP'), '17', NOW, pack).route, 'from MSP')
  // The ground flag has cleared and the wheels are still on the runway.
  const early = onRunway({ phase: 'roll' }, { speedKt: 101 }), flagged: Flight = { ...early, position: { ...early.position, ground: 'air', altBaroFt: 975 } }
  const fast = takeoffParts(flagged, '30L', NOW, pack)
  assert.deepEqual([fast.state, fast.altitude], ['take-off roll', undefined])
  assert.match(fast.estimate ?? '', /rotation drawn is an estimate/)
  const up = takeoffParts(climbing(left(11), 1.4), '30L', NOW, pack)
  assert.equal(up.state, undefined); assert.match(up.altitude ?? '', /^1,\d{3} ft$/); assert.ok(up.estimate)
  const late = takeoffParts(climbing({ phase: 'climb' }, 2), '', NOW, pack)
  assert.deepEqual([late.estimate, late.runway], [undefined, undefined])
  assert.equal(takeoffParts(climbing(left(12), 1.4), '30L', NOW, pack).estimate, undefined)
})

test('the end card says "took off" only when the lift-off was seen, and gives it between two reports', () => {
  const said = (ending: Parameters<typeof takeoffCardWords>[0], one: Flight, more = {}) => takeoffCardWords(ending, { name: 'DAL1', runway: '30L', flight: one, rollSeen: true, now: NOW, startedAt: NOW - 65 * SEC, ...more }, pack)
  assert.match(said('finished', climbing(left(22), 1.4)), /^DAL1 · took off from 30L · lift-off between 11:59:33 and 11:59:38, at about 149 kt · 1,[\d]{3} ft after 0:22$/)
  assert.match(said('finished', climbing({ phase: 'climb' }, 2)), /^DAL1 · lift-off not observed · likely Rwy 30L · 1,\d{3} ft after 1:05$/)
  assert.match(said('finished', climbing({ phase: 'climb' }, 2), { runway: '' }), /^DAL1 · lift-off not observed · 1,\d{3} ft/)
  assert.equal(said('lost', onRunway({ phase: 'roll' })), 'Lost contact with DAL1 · no take-off recorded')
  assert.equal(said('rejected', onRunway({ phase: 'rejected', why: 'slowed from 90 to 60 kt on the runway' })), 'DAL1 · take-off rejected: slowed from 90 to 60 kt on the runway · no departure')
  const off = onRunway({ phase: 'none', why: 'crossing the runway' })
  assert.equal(said('abandoned', off), 'DAL1 · roll abandoned: crossing the runway · no departure')
  assert.equal(said('abandoned', off, { rollSeen: false }), 'DAL1 · did not take off: crossing the runway · no departure')
  assert.equal(said('holding', onRunway({ phase: 'lineup' })), 'DAL1 · still holding on Rwy 30L after 4 minutes')
})

test('nobody to film: the filter is named, and why the selected aircraft is not it', () => {
  const catalog = createCatalog(), says = (one?: Flight, filters = START_FILTERS, at = pack) => noDepartureWords(one, NOW, filters, catalog, at)
  assert.equal(says(), 'No aircraft lined up or rolling on an MSP runway right now.')
  const final = onFinal(4, { callsign: 'DAL1' })
  assert.equal(says(final), 'No aircraft lined up or rolling on an MSP runway right now. DAL1 is not taking off from here.')
  assert.equal(says(final, START_FILTERS, { ...pack, shortName: 'XYZ' }), 'No aircraft lined up or rolling on an XYZ runway right now. DAL1 is not taking off from here.')
  assert.match(says(undefined, { ...START_FILTERS, types: { ...NO_TYPES, types: new Set(['B738']) } }), /^No B738.* aircraft lined up/)
  // The engine's word for these two does not follow "is".
  assert.equal(whyNotDeparture(climbing({ phase: 'climb', why: 'first seen already climbing' }, 5), NOW), 'already climbing away')
  assert.equal(whyNotDeparture(climbing(left(30), 3), NOW), 'already climbing away')
  assert.equal(whyNotDeparture(flight({ at: pack.center, ground: true }), NOW), 'not on a runway')
})

test('one first seen climbing has the runway the server names, or none', () => {
  const choose = (one: Flight) => chooseDeparture([one], pack, NOW, { allowed: () => true })?.runway, { takeoff: _, ...low } = climbing({ phase: 'climb' }, 2)
  const seen: Flight = { ...low, takeoff: { phase: 'climb', why: 'first seen already climbing' } }
  assert.equal(choose(seen), '30L')
  assert.equal(choose({ ...seen, runway: { state: 'unknown', reason: 'pending' } }), '')
})

test('the server taking its word back after 20 s of silence is a loss, whatever the page has counted', () => {
  const silent = onRunway({ phase: 'none', why: 'no report for 20 s' }, { ageMs: 19_700 })
  assert.deepEqual(nextTakeoffStep(departing('roll', silent)), { do: 'end', reason: 'lost' })
})

test('the last recorded take-off is offered for three hours, and opens 70 s before', () => {
  const ids = (agoMin: number) => takeoffOffers(movement('departure', NOW - agoMin * MIN), NOW, pack).map(({ id }) => id)
  assert.deepEqual([ids(179), ids(181)], [['watch', 'last-recorded', 'simulated'], ['watch', 'simulated']])
  const [, offer] = takeoffOffers(movement('departure', NOW - 40 * MIN, { simulated: true }), NOW, pack)
  assert.deepEqual([offer!.label, offer!.note], ['Replay last departure · 11:20', 'DAL909, as recorded (simulated history)'])
  assert.equal(takeoffReplayStart(movement('departure', NOW)), NOW - 70 * SEC)
  assert.equal(takeoffReplayStart(movement('departure', NOW, { since: NOW - 40 * SEC })), NOW - 35 * SEC)
})

// The runner with a film that only writes down what it is asked for.
function film(first: Flight) {
  const cuts: string[] = [], placed: string[] = [], ended: [string, string][] = []
  const state = { pack, replay: undefined as { atEnd: boolean } | undefined }
  const at = { flight: first, pose: drawnAt(first) }
  const place = (name: string) => () => { placed.push(name) }
  const fake = {
    shot: '', startedAt: NOW, aim() {}, who: () => ({ pose: at.pose, lengthM: 40 }),
    get subject() { return { aircraftId: at.flight.aircraftId, name: 'DAL1', runway: '30L', ...at } },
    shots: { fixedTrack: place('fixedTrack'), groundRide: place('groundRide'), chase: place('chase') },
    cut({ name }: { name: string }, begin: () => void) { cuts.push(name); fake.shot = name; begin() },
    finish(reason: string, words: string) { ended.push([reason, words]) },
  }
  const runner = takeoffRules.run(fake as unknown as Film, { aircraftId: first.aircraftId, runway: '30L' }, { store: { state }, shown: { now: () => NOW } } as unknown as CameraParts)
  const step = (next = at.flight, heightM = 0) => { Object.assign(at, { flight: next, pose: { ...drawnAt(next), wheelHeightM: heightM } }); runner.step({} as FrameInfo) }
  return { cuts, placed, ended, state, step }
}

test('the four shots, and a chase for one that has left the runway already', () => {
  const whole = film(onRunway({ phase: 'lineup' }))
  whole.step(); whole.step(onRunway({ phase: 'roll' }, { speedKt: 40 })); whole.step(onRunway({ phase: 'roll' }, { speedKt: 96 })); whole.step(climbing(left(1), 1.3), 13)
  assert.deepEqual([whole.cuts, whole.placed], [['lineup', 'roll', 'rotation', 'climb'], ['fixedTrack', 'groundRide', 'groundRide', 'fixedTrack']])
  const late = film(climbing(left(5), 1.3))
  late.step(); late.step()
  assert.deepEqual([late.cuts, late.placed, late.ended], [['climb'], ['chase'], []])
})

test('a recording that ends in the roll shows no take-off, and one that ends in the climb does', () => {
  const rolls = film(onRunway({ phase: 'roll' }, { speedKt: 60 })), flies = film(climbing(left(5), 1.3))
  for (const one of [rolls, flies]) { one.step(); one.state.replay = { atEnd: true }; one.step() }
  assert.deepEqual(rolls.ended, [['lost', 'Lost contact with DAL1 · no take-off recorded']])
  assert.equal(flies.ended[0]![0], 'finished'); assert.match(flies.ended[0]![1], /took off from 30L/)
})
