import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agoWords, altitudeWords, conflictWords, factWords, gateWords, liftoffWords, localTimeWords, movementWords, recordedMovementWords, routeWords, runwaysInUseWords, scheduleWords, weatherWords } from '@msp-live/model'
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
