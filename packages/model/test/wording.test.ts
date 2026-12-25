import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agoWords, altitudeWords, cloudsWords, conflictWords, emergencyOf, factWords, gateWords, liftoffWords, localTimeWords, movementWords, pressureWords, recordedMovementWords, routeWords, runwaysInUseWords, runwayWindWords, scheduleWords, visibilityWords, weatherWords, windWords } from '@msp-live/model'
import type { AcceptedPosition, Flight, Movement, RouteFact, ScheduleRow } from '@msp-live/model'

const T = Date.UTC(2026, 0, 15, 6, 5, 9), names = { shortName: 'INV', iata: 'INV', icao: 'XINV' }
const position: AcceptedPosition = { observedAt: T, receivedAt: T, movedAt: T, source: 'feed', method: 'adsb', lat: 60, lon: 10, ground: 'air' }
const fact = <V>(value: V, source = 'engine') => ({ value, basis: 'reported' as const, source, asOf: T })
const flight: Flight = {
  aircraftId: 'icao:a00001', kind: 'jet', position, held: false, role: fact('arriving'), phase: fact('level'), goAround: false, liftedOffHere: false, landedHere: false,
  runway: { state: 'unknown', reason: 'pending' }, route: { state: 'unknown', reason: 'pending' }, schedule: { state: 'unknown', reason: 'pending' }, gate: { state: 'unknown', reason: 'pending' }, conflicts: [],
}
const row = (more: Partial<ScheduleRow> = {}): ScheduleRow =>
  ({ rowId: 'r', direction: 'arrival', airlineCode: 'DL', flightNumber: 100, place: { iata: 'SEA', city: 'Seattle' }, scheduledAt: T, state: 'scheduled', ...more })
const listed = (it: ScheduleRow) => fact({ row: it, matchedBy: 'only' as const, behind: false }, 'board')

test('ages change unit at 90 seconds and 90 minutes, and are never negative', () => {
  assert.deepEqual([-5000, 42_000, 89_000, 90_000, 5_399_000, 9_000_000].map(agoWords), ['0 s ago', '42 s ago', '89 s ago', '2 min ago', '90 min ago', '2.5 h ago'])
})

test('the route line says where it came from', () => {
  const detail = (value: RouteFact, more: Partial<Flight> = {}): string => routeWords({ ...flight, route: { state: 'known', ...fact(value) }, ...more }, names).detail
  const ends = { origin: { iata: 'ORD', city: 'Chicago' }, destination: { icao: 'KDEN' } }
  assert.equal(detail({ shows: 'route', ...ends, airline: 'Sample Air', note: 'overflight' }), 'Sample Air · Chicago to ? · overflight, route database')
  assert.equal(detail({ shows: 'route', ...ends, note: 'likely-outdated' }), 'Chicago to ? · route database does not show INV, so this is likely out of date')
  assert.equal(detail({ shows: 'to-here', ...ends, note: 'overruled' }), "landing at INV (observed); the route database's ORD → KDEN is out of date")
  assert.equal(detail({ shows: 'to-here', ...ends }, { position: { ...position, ground: 'ground' } }), "landed at INV (observed); the route database's ORD → KDEN is out of date")
  assert.equal(detail({ shows: 'from-here' }), 'took off from INV (observed); the route database does not say so')
  const scheduled: RouteFact = { shows: 'route', origin: { iata: 'SEA' }, destination: { iata: 'INV' }, airline: 'Delta', note: 'scheduled' }
  assert.equal(detail(scheduled, { schedule: { state: 'known', ...listed(row()) } }), 'Delta DL 100 · from Seattle · scheduled, INV flight schedule')
  assert.equal(detail({ ...scheduled }, { schedule: { state: 'known', ...listed(row({ direction: 'departure', place: {} })) } }), 'Delta DL 100 · scheduled, INV flight schedule')
})

test('why there is no listing line', () => {
  const words = (schedule: Flight['schedule']): string => scheduleWords({ ...flight, schedule }, T + 960_000)
  assert.equal(words({ state: 'unknown', reason: 'stale', asOf: T }), 'Flight schedule copy is 16 min old: not used')
  assert.equal(words({ state: 'unknown', reason: 'stale' }), 'Flight schedule copy is too old: not used')
  assert.equal(words({ state: 'unknown', reason: 'source-down' }), 'Flight schedule unavailable')
  assert.equal(words({ state: 'unknown', reason: 'not-applicable' }), '')
  const doubt = (...rows: ScheduleRow[]): string => words({ state: 'unknown', reason: 'ambiguous', candidates: rows.map(listed) })
  assert.equal(doubt(row(), row({ direction: 'departure' })), 'Listed arriving and departing · read 16 min ago')
  assert.equal(doubt(row(), row({ airlineCode: 'UA' })), 'Multiple possible matches · read 16 min ago')
  assert.equal(doubt(row()), 'Another aircraft sends the same callsign · read 16 min ago')
  assert.equal(gateWords({ state: 'unknown', reason: 'ambiguous' }), 'Multiple possible matches · Gate withheld')
})

test('a conflict names both sides', () => {
  const words = (direction: ScheduleRow['direction']): string =>
    conflictWords({ field: 'role', code: 'path-against-schedule', sources: [] }, { ...flight, schedule: { state: 'known', ...listed(row({ direction })) } }, names)
  assert.equal(words('departure'), 'Its flight path looks like an arrival; the flight schedule lists a departure')
  assert.equal(words('arrival'), 'Its flight path looks like a departure; the flight schedule lists an arrival')
})

test('altitudes are grouped by thousands, and zero is a height', () => {
  assert.deepEqual(altitudeWords({ ...position, altBaroFt: 9400.4 }), { text: '9,400 ft', label: 'pressure altitude' })
  assert.deepEqual(altitudeWords({ ...position, altBaroFt: 200, altCorrectedFt: 0 }), { text: '0 ft', label: 'altitude' })
})

test('local times: midnight is 00, and the day is the airport\'s', () => {
  assert.equal(localTimeWords(T, 'America/New_York', 'clock'), '01:05')
  assert.equal(localTimeWords(T, 'America/Denver', 'clock-seconds'), '23:05:09')
  assert.equal(localTimeWords(T - 6 * 3_600_000, 'UTC', 'clock'), '00:05')
  assert.equal(localTimeWords(T, 'America/Denver', 'date'), 'Jan 14, 2026')
  assert.equal(liftoffWords({ phase: 'airborne', why: '', liftoff: { notBefore: T - 5000, notAfter: T, groundSpeedKt: 140 } }, 'UTC'), 'between 06:05:04 and 06:05:09')
  assert.equal(liftoffWords({ phase: 'roll', why: '' }, 'UTC'), '')
})

test('movements, runways, weather and where a fact came from', () => {
  const movement: Movement = { id: 'm', aircraftId: 'icao:a00001', direction: 'departure', partial: true, t: T, notBefore: T, since: T, end: T, gapMs: 45_000, aliases: [], simulated: false }
  assert.deepEqual(recordedMovementWords(movement), { text: 'Climb only', detail: 'movement unconfirmed · 45 s gap' })
  assert.deepEqual(recordedMovementWords({ ...movement, direction: 'arrival', partial: false, runway: '36' }), { text: 'Arrival', detail: 'Runway 36' })
  assert.equal(movementWords('departure', { observed: true, runway: { name: '36', relation: 'likely' } }), 'took off · likely Rwy 36')
  assert.equal(movementWords('arrival', { observed: true }), 'landed')
  assert.equal(runwaysInUseWords(['36', '18']), 'Landing 36/18')
  assert.equal(runwaysInUseWords([]), '')
  assert.equal(factWords(fact(1, 'feed'), [{ id: 'feed', name: 'My feed' }], T + 12_000), 'reported · My feed · 12 s ago')
  assert.equal(factWords(fact(1), [], T), 'reported · from its track · 0 s ago')
  assert.equal(weatherWords({ state: 'known', ...fact({ observedAt: T, qnhHpa: 1018.4 }) }, T + 600_000), 'Pressure 1018 hPa · observed 10 min ago')
  assert.equal(weatherWords({ state: 'unknown', reason: 'source-off' }, T), 'No weather report · no source is switched on')
})

test('the codes that call for help, once positions 10 s apart came with one', () => {
  const of = (code: string, ageMs = 10_000) => emergencyOf({ position, squawk: { ...fact(code, 'feed'), asOf: T - ageMs } })
  assert.deepEqual(['7500', '7600', '7700'].map((code) => of(code)?.meaning), ['hijack code', 'radio failure', 'emergency'])
  assert.equal(of('7700')!.code, '7700')
  assert.deepEqual([of('7700', 9999), of('1200'), of('7000'), of('77'), emergencyOf({ position })], [undefined, undefined, undefined, undefined, undefined])
})

test('the weather report in words, and its wind along a runway', () => {
  const gusty = { fromDeg: 310, speedKt: 18, gustKt: 29 }, still = { fromDeg: 0, speedKt: 0 }, variable = { fromDeg: 'variable', speedKt: 4 } as const
  assert.deepEqual([gusty, { fromDeg: 5, speedKt: 7 }, { fromDeg: 0, speedKt: 7 }, variable, still, { ...still, gustKt: 15 }].map(windWords), ['310° 18 kt, gusts 29 kt', '005° 7 kt', '360° 7 kt', 'Variable 4 kt', 'Calm', '360° 0 kt, gusts 15 kt'])
  const along = (wind: Parameters<typeof runwayWindWords>[0], trueBearingDeg: number) => runwayWindWords(wind, { trueBearingDeg })
  assert.equal(along(gusty, 300), '18 kt headwind · 3 kt crosswind from the right')
  assert.equal(along(gusty, 120), '18 kt tailwind · 3 kt crosswind from the left')
  assert.deepEqual([along({ fromDeg: 10, speedKt: 10 }, 100), along({ fromDeg: 350, speedKt: 10 }, 350), along(still, 300), along(variable, 300)], ['10 kt crosswind from the left', '10 kt headwind', '', ''])
  assert.deepEqual([{ statuteMi: 2.5 }, { statuteMi: 10, orMore: true }].map(visibilityWords), ['2.5 mi', '10+ mi'])
  assert.equal(cloudsWords([{ cover: 'few', baseFt: 4500 }, { cover: 'broken', baseFt: 25000 }, { cover: 'overcast' }]), 'Few 4,500 ft · Broken 25,000 ft · Overcast')
  assert.deepEqual([cloudsWords([]), cloudsWords([{ cover: 'obscured', baseFt: 200 }]), cloudsWords([{ cover: 'obscured' }])], ['None reported', 'Sky hidden, seen up to 200 ft', 'Sky hidden'])
  assert.equal(pressureWords(1013.25), '29.92 inHg · 1013 hPa')
})
