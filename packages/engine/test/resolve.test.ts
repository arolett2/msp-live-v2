import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indexSchedule, resolveFlight } from '@msp-live/engine'
import type { ResolveInput, RouteClaim, ScheduleClaim } from '@msp-live/engine'
import type { AirportPack, Fact, Flight, Phase, RecordedStatus, Role, RunwayFact, ScheduleRow } from '@msp-live/model'

// An invented field at 60° north with one runway, landing north. Metres per degree as in the model.
const NOW = Date.UTC(2026, 0, 15, 18), MIN = 60_000, DEG = 111_320
const pack = {
  id: 'invented', iata: 'INV', icao: 'XINV', name: 'Invented Field', shortName: 'INV', center: { lat: 60, lon: 10 }, elevationMslFt: 500,
  runwayEnds: [{ name: '36', runway: '18/36', threshold: [10, 60], trueBearingDeg: 0, lengthM: 3000 }],
} as unknown as AirportPack
const seen = <T>(value: T, asOf = NOW - 1000, basis: Fact<T>['basis'] = 'observed'): Fact<T> => ({ value, basis, source: 'engine', asOf })
const status = (role: Role, phase: Phase, more: Partial<RecordedStatus> = {}): RecordedStatus =>
  ({ role: seen(role, NOW - 5000, 'inferred'), phase: seen(phase), goAround: false, liftedOffHere: false, landedHere: false, runway: { state: 'unknown', reason: 'not-applicable' }, ...more })
const runway = (relation: RunwayFact['relation'], asOf = NOW - 3000): Pick<RecordedStatus, 'runway'> => ({ runway: { state: 'known', ...seen<RunwayFact>({ name: '36', relation }, asOf) } })
const row = (more: Partial<ScheduleRow> = {}): ScheduleRow =>
  ({ rowId: 'r', direction: 'arrival', airlineCode: 'DL', flightNumber: 100, place: { iata: 'SEA' }, scheduledAt: NOW, state: 'scheduled', gate: 'A1', ...more })
const listing = (rows: ScheduleRow[], asOf = NOW - MIN): ScheduleClaim => ({ state: 'ok', source: 'board', asOf, index: indexSchedule(rows) })
const route: RouteClaim = { state: 'found', source: 'routes', asOf: NOW - 2000, route: { callsign: 'DAL100', origin: { iata: 'ORD' }, destination: { iata: 'DEN' } } }
// `beforeM` metres before the threshold on the centreline.
const at = (beforeM: number, more: Partial<ResolveInput['position']> = {}): ResolveInput['position'] => ({
  observedAt: NOW, receivedAt: NOW, movedAt: NOW, source: 'feed', method: 'adsb', lat: 60 - beforeM / DEG, lon: 10, ground: 'air', altBaroFt: 1500, trackDeg: 0, groundSpeedKt: 140, ...more,
})
const resolve = (more: Partial<ResolveInput>): Flight => resolveFlight({
  pack, now: NOW, mode: 'live', aircraftId: 'icao:a00001', kind: 'jet', position: at(7000), identity: { callsign: { value: 'DAL100', basis: 'reported', source: 'feed', asOf: NOW } },
  held: false, status: status('passing', 'level'), callsignShared: false, schedule: { state: 'source-off' }, route: { state: 'source-off' }, ...more,
})
const why = (fact: Flight['route'] | Flight['schedule'] | Flight['gate']): string => fact.state === 'known' ? 'known' : fact.reason

test('with no route source, an old listing is why the route is unknown; a route source answers for itself', () => {
  const old: ScheduleClaim = { state: 'stale', source: 'board', asOf: NOW - 20 * MIN }
  assert.deepEqual(resolve({ schedule: old }).route, { state: 'unknown', reason: 'stale', asOf: NOW - 20 * MIN })
  assert.equal(why(resolve({ schedule: listing([row()], NOW - 20 * MIN) }).route), 'stale') // aged since it was handed over
  assert.equal(why(resolve({ schedule: old, route: { state: 'pending' } }).route), 'pending')
  assert.equal(why(resolve({ schedule: old, route }).route), 'known')
  assert.equal(why(resolve({ schedule: old, identity: {} }).route), 'no-callsign')
  assert.equal(why(resolve({ schedule: { state: 'source-down' } }).route), 'source-off')
})

test('while the listing is ambiguous a database route is shown as best effort, and still gives way when disproved', () => {
  const schedule = listing([row({ rowId: 'in' }), row({ rowId: 'out', direction: 'departure', gate: 'B2' })])
  const open = resolve({ schedule, route })
  assert.deepEqual([why(open.schedule), why(open.gate)], ['ambiguous', 'ambiguous'])
  assert.ok(open.route.state === 'known')
  assert.deepEqual([open.route.source, open.route.value.shows, open.route.value.note], ['routes', 'route', 'best-effort'])
  const lands = resolve({ schedule, route, callsignShared: true, status: status('arriving', 'descending', runway('aligned')) })
  assert.equal(lands.route.state === 'known' && lands.route.value.shows, 'to-here')
  assert.equal(why(resolve({ schedule, route: { state: 'pending' } }).route), 'ambiguous')
})

test('a row without a gate gives no gate, and candidates hold only gates that are listed', () => {
  const { gate: _, ...plain } = row()
  assert.deepEqual(resolve({ schedule: listing([plain]) }).gate, { state: 'unknown', reason: 'not-found' })
  assert.deepEqual(resolve({ schedule: listing([plain, { ...plain, direction: 'departure' }]) }).gate, { state: 'unknown', reason: 'ambiguous' })
})

test('a ground flag that is unknown leaves the aircraft on the side the engine knew', () => {
  const schedule = listing([row()]), position = at(0, { ground: 'unknown' })
  assert.equal(resolve({ schedule, position, status: status('ground', 'taxiing') }).role.value, 'ground')
  assert.equal(resolve({ schedule, position }).role.value, 'arriving')
  // Two hours before its time a departure can be on the ground, but not in the air.
  const later = listing([row({ direction: 'departure', scheduledAt: NOW + 120 * MIN })])
  assert.equal(why(resolve({ schedule: later, position, status: status('ground', 'taxiing') }).schedule), 'known')
  assert.equal(why(resolve({ schedule: later, position }).schedule), 'not-found')
})

test('a guessed runway is shown for arrivals only, whoever says they are arriving', () => {
  const guess = status('arriving', 'descending', runway('likely'))
  assert.equal(resolve({ status: guess }).runway.state, 'known')
  assert.equal(resolve({ status: guess, schedule: listing([row({ direction: 'departure' })]) }).runway.state, 'unknown')
  assert.equal(resolve({ status: status('passing', 'descending', runway('aligned')) }).runway.state, 'known')
})

test('over the runway only an aircraft that was lined up with it disproves a route', () => {
  const low = at(-700, { altBaroFt: 550, trackDeg: 30 })
  const shows = (relation: RunwayFact['relation'], position = low): string | undefined => {
    const flight = resolve({ route, position, status: status('arriving', 'descending', runway(relation)) })
    return flight.route.state === 'known' ? flight.route.value.shows : undefined
  }
  assert.equal(shows('aligned'), 'to-here')
  assert.equal(shows('likely'), 'route')
  assert.equal(shows('aligned', { ...low, altBaroFt: 900 }), 'route') // 400 ft up is no flare
  const { trackDeg: _, ...undirected } = at(4000)
  assert.equal(shows('aligned', undirected), 'route')
})

test('a disproved route dates from the later of the answer and the evidence', () => {
  const flight = (asOf: number): Flight => resolve({ route, status: status('arriving', 'descending', runway('aligned', asOf)) })
  assert.equal(flight(NOW - 9000).route.asOf, NOW - 2000)
  assert.equal(flight(NOW - 500).route.asOf, NOW - 500)
})

test('a lift-off the engine has seen stays its own fact, with its own time', () => {
  const role = seen<Role>('departing', NOW - 40_000)
  const flight = resolve({ schedule: listing([row({ direction: 'departure' })]), status: status('departing', 'climbing', { liftedOffHere: true, role }) })
  assert.deepEqual(flight.role, role)
  assert.equal(flight.schedule.state === 'known' && flight.schedule.value.matchedBy, 'track')
})

test('an arrival by the listing alone has the runway it points at; without one the runway is still to come', () => {
  const ahead = (relation: RunwayFact['relation']): Fact<RunwayFact> => seen({ name: '36', relation }, NOW - 3000, relation === 'likely' ? 'inferred' : 'observed')
  const listed = { schedule: listing([row()]), runwayToward: ahead('likely') }
  assert.deepEqual(resolve(listed).runway, { state: 'known', ...ahead('likely') })
  assert.deepEqual(resolve({ ...listed, runwayToward: ahead('aligned') }).runway, { state: 'known', ...ahead('aligned') })
  assert.deepEqual(resolve({ schedule: listed.schedule }).runway, { state: 'unknown', reason: 'pending' })
  assert.deepEqual(resolve({ runwayToward: ahead('aligned') }).runway, { state: 'unknown', reason: 'not-applicable' }, 'it passes')
  assert.deepEqual(resolve({ ...listed, status: status('ground', 'taxiing'), position: at(0, { ground: 'ground' }) }).runway, { state: 'unknown', reason: 'not-applicable' })
  // The engine alone calls it arriving: its own answer counts, not a guess left from when it was passing.
  assert.deepEqual(resolve({ runwayToward: ahead('likely'), status: status('arriving', 'descending', { runway: { state: 'unknown', reason: 'pending' } }) }).runway, { state: 'unknown', reason: 'pending' })
  assert.deepEqual(resolve({ ...listed, status: status('arriving', 'descending', { runway: { state: 'unknown', reason: 'pending' } }) }).runway, { state: 'known', ...ahead('likely') }, 'listed too, so it does not go out when the engine agrees')
  // What the engine says itself stays.
  assert.deepEqual(resolve({ ...listed, status: status('arriving', 'descending', runway('aligned')) }).runway, { state: 'known', ...seen({ name: '36', relation: 'aligned' }, NOW - 3000) })
})

test('the flare is told by the drawn height: a pressure altitude 600 ft off brings no disproved route back', () => {
  const low = { ...pack, ellipsoidHeightM: 150 }, flare = (more: object): string | undefined => {
    const { route: shown } = resolve({ pack: low, route, status: status('arriving', 'descending', runway('aligned')), position: at(-740, { altBaroFt: 1175, altGeomHaeFt: 532, ...more }) })
    return shown.state === 'known' ? shown.value.shows : undefined
  }
  assert.equal(flare({}), 'to-here')
  assert.equal(flare({ altGeomHaeFt: 1000 }), 'route') // 500 ft up is no flare
})

test('a stream says each row at its own time: that is its age, and past 15 minutes it is not used', () => {
  const rows = [row(), row({ rowId: 'other', flightNumber: 999 })], claim = (minutes: number): ScheduleClaim => ({ ...listing(rows, NOW - 5000), saidAt: new Map([['r', NOW - minutes * MIN], ['other', NOW - 5000]]) } as ScheduleClaim)
  const young = resolve({ schedule: claim(10) })
  assert.deepEqual([young.gate, young.schedule, young.route].map((fact) => [why(fact), fact.asOf]), Array(3).fill(['known', NOW - 10 * MIN]))
  const old = resolve({ schedule: claim(16) })
  assert.deepEqual([old.gate, old.schedule].map((fact) => [why(fact), fact.asOf]), Array(2).fill(['stale', NOW - 16 * MIN]))
  assert.equal(old.role.value, 'passing')
  assert.equal(why(resolve({ schedule: claim(16), identity: { callsign: { value: 'DAL7', basis: 'reported', source: 'feed', asOf: NOW } } }).schedule), 'not-found')
})
