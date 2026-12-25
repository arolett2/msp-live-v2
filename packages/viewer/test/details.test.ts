import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog } from '@msp-live/engine/shared'
import type { AcceptedPosition, AirportPack, Fact, Flight, Resolved, ScheduleFact, ScheduleRow, SourceHealth, UnknownReason } from '@msp-live/model'
import { detailLines, identityWords, spokenWords } from '../src/state/details.ts'
import type { DetailFacts } from '../src/state/details.ts'

const NOW = 1_000_000_000, SEC = 1000
const geometry = { gates: [{ ref: 'A1', at: [0, 0.2] }, { ref: 'A2', at: [0.00005, 0.2] }], runways: [], taxiways: [{ ref: 'B', coords: [[0, 0.1], [0, 0.11]] }] } as unknown as AirportPack['geometry']
const pack = { center: { lat: 0, lon: 0 }, shortName: 'TST', icao: 'KTST', geometry } as AirportPack
const sources = [{ id: 'feed', name: 'The feed' }, { id: 'board', name: 'The listing' }] as SourceHealth[]
const facts: DetailFacts = { pack, catalog: createCatalog(), sources, now: NOW }
const said = <T>(value: T, source = 'feed', agoS = 3): Fact<T> => ({ value, basis: 'reported', source, asOf: NOW - agoS * SEC })
const unknown = (reason: UnknownReason) => ({ state: 'unknown', reason }) as const
const position = (more: Partial<AcceptedPosition> = {}): AcceptedPosition => ({
  observedAt: NOW - 1500, receivedAt: NOW, movedAt: NOW, source: 'feed', method: 'adsb', lat: 0.2, lon: 0, ground: 'air', altBaroFt: 9400, groundSpeedKt: 250.4, trackDeg: 359.7, trueHeadingDeg: 12, verticalRateFpm: -1200, ...more,
})
const flight = (more: Partial<Flight> = {}): Flight => ({
  aircraftId: 'icao:a1b2c3', kind: 'jet', position: position(), held: false, callsign: said('DAL1'), typeCode: said('A321'), role: said('passing'), phase: { ...said('level'), basis: 'observed', source: 'engine' }, goAround: false,
  liftedOffHere: false, landedHere: false, runway: unknown('pending'), route: unknown('pending'), schedule: unknown('not-found'), gate: unknown('not-found'), conflicts: [], ...more,
})
const lines = (of: Flight, more: Partial<DetailFacts> = {}) => new Map(detailLines(of, { ...facts, ...more }).map((line) => [line.id, line]))
const row: ScheduleRow = { rowId: 'r', direction: 'departure', airlineCode: 'DL', flightNumber: 1, place: { iata: 'ORD' }, scheduledAt: NOW, statusText: 'Boarding', state: 'boarding' }
const listed = (of: ScheduleRow): Resolved<ScheduleFact> => ({ state: 'known', ...said<ScheduleFact>({ row: of, matchedBy: 'only', behind: false }, 'board', 20) })

test('the lines, in the order of the old panel, each with who said it and when', () => {
  const all = lines(flight({ squawk: said('1200', 'feed', 40) }))
  assert.deepEqual([...all.values()].map(({ id, label, text }) => [id, label, text]), [
    ['status', 'Status', 'Airborne · level'], ['role', 'Flight', 'Passing or local'], ['altitude', 'Pressure altitude', '9,400 ft'], ['speed', 'Speed', '250 kt'], ['length', 'Length', '146 ft'], ['wingspan', 'Wingspan', '117 ft'],
    ['heading', 'Heading', '0°'], ['rate', 'Vert. rate', '-1,200 fpm'], ['squawk', 'Squawk', '1200'], ['distance', 'From TST', '12.0 nm'], ['age', 'Pos. age', '1.5 s'], ['source', 'Source', 'ADS-B · A1B2C3'],
  ])
  assert.equal(all.get('squawk')!.title, 'reported · The feed · 40 s ago')
  assert.equal(all.get('status')!.title, 'observed · from its track · 3 s ago')
})

test('on the ground: no direction, no rate, and the nose instead of the track', () => {
  const all = lines(flight({ role: said('ground'), phase: said('stopped'), position: position({ ground: 'ground', groundSpeedKt: 0 }) }))
  assert.deepEqual(['role', 'altitude', 'speed', 'heading', 'rate'].map((id) => all.get(id as 'role')?.text), [undefined, 'ground', '0 kt', '12°', '—'])
  const bare = lines(flight({ typeCode: said('ZZZZ'), position: { observedAt: NOW, receivedAt: NOW, movedAt: NOW, source: 'feed', method: 'other', lat: 0, lon: 0, ground: 'air' } }))
  assert.deepEqual(['altitude', 'speed', 'length', 'heading', 'rate', 'squawk', 'source'].map((id) => bare.get(id as 'role')?.text), ['—', '—', undefined, '—', '—', '—', '— · A1B2C3'])
})

test('on the ground the nearest gate, taxiway or runway on the map, also beside a listed gate; in the air none', () => {
  const at = (lat: number, more: Partial<Flight> = {}) => lines(flight({ position: position({ ground: 'ground', lat }), ...more }))
  assert.deepEqual([at(0.2), at(0.105), at(0.3), lines(flight())].map((all) => all.get('place')?.text), ['Gate A1 or A2', 'Taxiway B', undefined, undefined])
  assert.equal(at(0.2).get('place')!.title, 'The nearest on the map to its position · reported · The feed · 2 s ago')
  const both = at(0.2, { schedule: listed({ ...row, gate: 'T1A1' }), gate: { state: 'known', ...said('T1A1', 'board', 20) } })
  assert.deepEqual([both.get('gate')!.text, both.get('place')!.text], ['T1A1', 'Gate A1 or A2'])
})

test('a listing line only for a listed aircraft, or when the listing is at fault or cannot decide', () => {
  const of = (reason: UnknownReason) => { const all = lines(flight({ schedule: unknown(reason), gate: unknown(reason) })); return [all.get('schedule')?.text, all.get('gate')?.text] }
  for (const reason of ['not-found', 'source-off', 'pending', 'no-callsign', 'simulated', 'historical', 'not-applicable'] as const) assert.deepEqual(of(reason), [undefined, undefined], reason)
  assert.deepEqual(of('source-down'), ['Flight schedule unavailable', 'its source is not answering'])
  assert.deepEqual(of('stale'), ['Flight schedule copy is too old: not used', 'the last copy is too old'])
  assert.deepEqual(of('ambiguous'), ['Multiple possible matches', 'Multiple possible matches · Gate withheld'])
  const known = lines(flight({ schedule: listed({ ...row, gate: 'T1A1' }), gate: { state: 'known', ...said('T1A1', 'board', 20) } }))
  assert.deepEqual([known.get('schedule')!.text, known.get('schedule')!.title], ['Boarding · gate T1A1 · read 20 s ago', 'Departure DL 1 · reported · The listing · 20 s ago'])
  assert.deepEqual([known.get('gate')!.text, known.get('gate')!.wide], ['T1A1', undefined])
  assert.equal(lines(flight({ schedule: listed(row) })).get('gate')!.text, 'No gate listed')
})

test('a runway says how it is known, a camera’s estimate is a line of its own, and an old report is noted', () => {
  const runway = (relation: 'landed' | 'aligned' | 'likely') => lines(flight({ runway: { state: 'known', ...said({ name: '30L', relation }) } })).get('runway')!.text
  assert.deepEqual([runway('landed'), runway('aligned'), runway('likely')], ['Rwy 30L · observed', 'Rwy 30L · lined up', 'likely Rwy 30L · estimated from its track'])
  const estimate = { sinceMs: 12_400, runway: '30L', onSurface: true, altMslFt: 841 }
  assert.equal(lines(flight(), { estimate }).get('estimate')!.text, 'No report for 12 s · position estimated · touchdown not observed')
  assert.equal(lines(flight({ position: position({ ground: 'ground' }) }), { estimate }).get('estimate')!.text, 'No report for 12 s · position estimated')
  const held = lines(flight({ held: true, conflicts: [{ field: 'role', code: 'listed-both-ways', sources: ['board'] }, { field: 'route', code: 'route-disproved', sources: ['routes', 'engine'] }] }))
  assert.equal(held.get('note')!.text, 'The flight schedule lists this number both arriving and departing; the direction shown is from its flight path. The position feed is not answering; this is the last report')
  assert.equal(held.get('note')!.title, 'From The listing, The feed')
  assert.equal(held.get('age')!.text, '1.5 s (feed down)')
})

test('what is said aloud and who it is', () => {
  assert.equal(spokenWords(flight(), pack), 'DAL1, A321, Passing/local, 9,400 feet, 12.0 nautical miles from TST')
  assert.equal(spokenWords(flight({ role: said('arriving'), goAround: true, position: position({ ground: 'ground', lat: 0 }) }), pack), 'DAL1, A321, Arriving, go-around, on the ground, 0.0 nautical miles from TST')
  assert.equal(identityWords(flight({ registration: said('N1'), operator: said('Someone') })), 'N1 · A321 · Someone')
  const { typeCode: _, ...untyped } = flight()
  assert.equal(identityWords(untyped), 'No registration data')
  assert.equal(identityWords({ ...untyped, kind: 'vehicle' }), 'Airport ground vehicle')
  const truck = (category: string) => ({ ...untyped, kind: 'vehicle' as const, role: said('vehicle' as const), callsign: said('OPS7'), category: said(category), registration: said('N1'), operator: said('Some Airport') })
  assert.deepEqual([identityWords(truck('C1')), identityWords(truck('C2'))], ['Emergency vehicle · N1 · Some Airport', 'Service vehicle · N1 · Some Airport'])
  assert.equal(spokenWords({ ...truck('C1'), position: position({ ground: 'ground', lat: 0 }) }, pack), 'OPS7, Emergency vehicle, on the ground, 0.0 nautical miles from TST')
})

test('a code that calls for help is explained, and said', () => {
  const calling = flight({ squawk: said('7700', 'feed', 30) })
  assert.deepEqual([lines(calling).get('squawk')!.text, lines(calling).get('squawk')!.title], ['7700 · emergency', 'reported · The feed · 30 s ago'])
  assert.equal(spokenWords(calling, pack), 'DAL1, A321, Passing/local, squawk 7700, emergency, 9,400 feet, 12.0 nautical miles from TST')
})
