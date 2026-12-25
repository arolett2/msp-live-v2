import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NO_TYPES, createCatalog, toggleType } from '@msp-live/engine/shared'
import type { AircraftId, AirportPack, Fact, Flight, Role } from '@msp-live/model'
import { START_FILTERS, listMessage, hiddenBy, isShown, listRows, nameOf } from '@msp-live/viewer'
import type { Filters, ListFacts, Traffic, UiState } from '@msp-live/viewer'
import { selectAircraft } from '../src/state/selection.ts'

const NOW = 1_000_000, catalog = createCatalog()
// A field at 0°, 0°: one minute of arc is one nautical mile. The airport is 1.2 nm across.
const pack = { center: { lat: 0, lon: 0 }, surfaceBounds: { west: -0.01, east: 0.01, south: -0.01, north: 0.01 }, shortName: 'TST', runwayEnds: [] as AirportPack['runwayEnds'] } as AirportPack
const said = <T>(value: T): Fact<T> => ({ value, basis: 'reported', source: 'feed', asOf: NOW })
interface Made { nm?: number; role?: Role; kind?: Flight['kind']; call?: string; reg?: string; type?: string; category?: string; ageS?: number }
const make = (id: string, { nm = 5, role = 'passing', kind = 'jet', call, reg, type, category, ageS = 1 }: Made = {}): Flight => {
  const ground = role === 'ground' || role === 'vehicle' ? 'ground' : 'air', none = { state: 'unknown', reason: 'pending' } as const
  return {
    aircraftId: `icao:${id}`, kind, held: false, goAround: false, liftedOffHere: false, landedHere: false, runway: none, route: none, schedule: none, gate: none, conflicts: [],
    role: said(role), phase: said('level' as const),
    position: { observedAt: NOW - ageS * 1000, receivedAt: NOW, movedAt: NOW, source: 'feed', method: 'adsb', lat: nm / 60, lon: 0, ground },
    ...(call && { callsign: said(call) }), ...(reg && { registration: said(reg) }), ...(type && { typeCode: said(type) }), ...(category && { category: said(category) }),
  }
}
const traffic = (...flights: Flight[]): Traffic => ({
  kind: 'live', simulated: false, at: NOW, flights: new Map(flights.map((f) => [f.aircraftId, f])), counts: { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }, runwaysInUse: [],
})
const ui = (change: Partial<UiState> = {}): UiState => ({
  following: false, filters: START_FILTERS, layers: { labels: true, trails: true, stems: true, surface: true }, lighting: 'auto', search: '', sort: 'group', groundOnly: true, panelSmall: false, hudHidden: false, openGroups: [], ...change,
})
const only = (...on: Role[]): Filters => ({ ...START_FILTERS, groups: Object.fromEntries(Object.keys(START_FILTERS.groups).map((role) => [role, on.includes(role as Role)])) as Filters['groups'] })
const ofType = (...ids: string[]) => ids.reduce((selection, id) => toggleType(selection, { kind: 'type', id }), NO_TYPES)
const ids = (of: Traffic, state: UiState): string[] => listRows(of, state, pack, catalog, NOW).map(({ aircraftId, hiddenBy }) => aircraftId.slice(5) + (hiddenBy ? ` ${hiddenBy}` : ''))
const says = (of: Traffic | undefined, state: UiState, more: Partial<ListFacts> = {}) => {
  const message = listMessage(of ? listRows(of, state, pack, catalog, NOW) : [], of, state, { pack, catalog, waiting: false, ...more })
  return message && `${message.text}${message.action ? ` [${message.action.id}: ${message.action.label}]` : ''}`
}

test('a filter hides by group first, then by type; vehicles have no type to filter by', () => {
  const filters: Filters = { groups: { ...START_FILTERS.groups, arriving: false, vehicle: true }, types: ofType('A321') }
  const cases: [Flight, string | undefined][] = [
    [make('a', { role: 'arriving', type: 'A321' }), 'group'], [make('b', { type: 'A320' }), 'type'], [make('c', { type: 'a321' }), undefined], [make('d'), 'type'], [make('e', { role: 'vehicle', kind: 'vehicle' }), undefined],
  ]
  for (const [flight, why] of cases) assert.equal(hiddenBy(flight, filters, catalog), why, flight.aircraftId)
  assert.equal(hiddenBy(make('v', { role: 'vehicle', kind: 'vehicle' }), START_FILTERS, catalog), 'group', 'vehicles are off at the start')
  assert.deepEqual([isShown(cases[1]![0], filters, catalog, 'icao:b'), isShown(cases[1]![0], filters, catalog, 'icao:c'), isShown(cases[2]![0], filters, catalog, undefined)], [true, false, true])
})

test('groups in order and nearest first, whatever order they come in', () => {
  const sky = traffic(make('v', { role: 'vehicle', nm: 0 }), make('p', { nm: 1 }), make('g', { role: 'ground', nm: 0.1 }), make('d', { role: 'departing', nm: 9 }), make('a2', { role: 'arriving', nm: 12 }), make('a1', { role: 'arriving', nm: 7 }))
  assert.deepEqual(ids(sky, ui({ filters: only('arriving', 'departing', 'ground', 'passing', 'vehicle') })), ['a1', 'a2', 'd', 'g', 'p', 'v'])
  assert.deepEqual(ids(sky, ui({ filters: only('departing'), selected: 'icao:a2' })), ['a2 group', 'd'], 'the selected one keeps its place')
  const calls = { ...make('m', { nm: 30 }), squawk: { ...said('7600'), asOf: NOW - 60_000 } }
  assert.deepEqual(ids(traffic(make('a', { role: 'arriving' }), calls), ui({ filters: only('arriving') })), ['m', 'a'], 'who calls for help comes first, and no filter hides it')
})

test('landing: nobody lined up, or a filter hides the arrivals', () => {
  const sky = traffic(make('a', { role: 'arriving', nm: 7 }), make('d', { role: 'departing', nm: 9 })), state = (change: Partial<UiState> = {}) => ui({ sort: 'landing', ...change })
  assert.deepEqual([ids(sky, state()), says(sky, state())], [[], 'No recent report from anyone lined up with a runway.'])
  assert.equal(says(sky, state({ filters: only('departing') })), 'No arrival that Show lets through is lined up with a runway [show-all: Show all]')
  assert.equal(says(sky, state({ filters: { ...START_FILTERS, types: ofType('A388') } })), 'No arrival that Show lets through is lined up with a runway [clear-types: Clear type filter]')
  assert.equal(says(sky, state({ search: 'nothing' })), 'No aircraft match “nothing” [clear-search: Clear]')
  assert.equal(says(sky, state({ search: 'd' })), 'No match for “d” among those lined up with a runway [clear-search: Clear]')
})

test('the search looks at name, registration and type, not at the address of one that has a name', () => {
  const sky = traffic(make('abc123', { call: 'DAL1', reg: 'N9XY', type: 'A321' }), make('abc124', { reg: 'N7' }), make('abc125'))
  assert.deepEqual(['dal', ' n9x ', '321', 'abc12', 'N', ''].map((search) => ids(sky, ui({ search })).join(' ')), ['abc123', 'abc123', 'abc123', 'abc125', 'abc123 abc124', 'abc123 abc124 abc125'])
  assert.deepEqual([...sky.flights.values()].map(nameOf), ['DAL1', 'N7', 'ABC125'])
  assert.equal(nameOf({ ...make('x'), aircraftId: 'local:my-feed:t:7' as AircraftId }), 'T:7')
  assert.deepEqual(ids(sky, ui({ search: 'N7', selected: 'icao:abc123' })), ['abc124'], 'a search also leaves out the selected one')
})

test('by size: at the airport only at first, old and unknown last; a van or helicopter has no size', () => {
  const field = { role: 'ground', nm: 0.3 } as const
  const sky = traffic(make('small', { ...field, type: 'C172' }), make('old', { ...field, type: 'B748', ageS: 20.1 }), make('big', { ...field, type: 'A321', ageS: 20 }), make('none', { ...field }),
    make('heli', { ...field, kind: 'heli', type: 'B748' }), make('far', { role: 'ground', nm: 3, type: 'B748' }), make('air', { type: 'A388' }))
  assert.deepEqual(ids(sky, ui({ sort: 'largest' })), ['big', 'small', 'heli', 'none', 'old'])
  assert.deepEqual(ids(sky, ui({ sort: 'smallest', groundOnly: false })), ['small', 'big', 'air', 'far', 'heli', 'none', 'old'])
  assert.equal(ids(sky, ui()).length, 7, '"ground only" does nothing when sorted by group')
})

test('an empty list says why, the first reason that applies', () => {
  const none = traffic(), sky = traffic(make('a', { role: 'arriving', type: 'A321' }), make('b', { call: 'DAL2', role: 'departing', type: 'B738' }))
  assert.equal(says(undefined, ui({ search: 'x' })), 'Waiting for data…')
  assert.equal(says(none, ui(), { waiting: true }), 'Waiting for data…')
  assert.equal(says(none, ui({ search: 'x' })), 'No aircraft in range right now.')
  assert.equal(says(none, ui(), { quietOffer: 'Simulated rush' }), 'No aircraft in range right now. [quiet-offer: Simulated rush]')
  assert.equal(says(sky, ui(), { waiting: true }), undefined, 'held aircraft stay')
  assert.equal(says(sky, ui({ search: ' Zz ', filters: only() })), 'No aircraft match “Zz” [clear-search: Clear]')
  assert.equal(says(sky, ui({ filters: only() })), 'All groups hidden [show-all: Show all]')
  assert.equal(says(sky, ui({ filters: only('passing') })), '2 aircraft hidden by the Show filters [show-all: Show all]')
  assert.equal(says(sky, ui({ filters: only('passing'), selected: 'icao:a' })), '2 aircraft hidden by the Show filters [show-all: Show all]', 'the pinned row does not count')
  const wide = { ...START_FILTERS, types: ofType('B744') }
  assert.equal(says(sky, ui({ filters: wide })), 'No B744 in range right now [clear-types: Clear type filter]')
  assert.equal(says(sky, ui({ filters: { ...wide, groups: only('arriving', 'vehicle').groups } })), 'No B744 in the groups shown right now [clear-types: Clear type filter]')
})

test('by size, an empty list offers all traffic, and a list without lengths says so', () => {
  const sky = traffic(make('air', { type: 'A388' }), make('odd', { role: 'ground', nm: 0.2, type: 'ZZZZ' }), make('old', { role: 'ground', nm: 0.2, type: 'B748', ageS: 30 }))
  assert.equal(says(sky, ui({ sort: 'largest', search: 'A388' })), 'No matching aircraft on the TST surface. [include-all: Include all traffic]')
  assert.equal(says(sky, ui({ sort: 'largest', search: 'nothing' })), 'No aircraft match “nothing” [clear-search: Clear]')
  assert.equal(says(sky, ui({ sort: 'largest' })), 'No current planes with known lengths.')
  assert.equal(says(sky, ui({ sort: 'largest', groundOnly: false })), undefined)
})

test('selecting another aircraft or none ends Follow and opens the details; the same one changes nothing', () => {
  const changes: object[] = [], shown = traffic(make('a'), make('b'))
  const store = { state: { ui: ui({ selected: 'icao:a', following: 'normal' }) }, shown, setUi: (change: object) => { changes.push(change) } } as unknown as Parameters<typeof selectAircraft>[0]
  selectAircraft(store, 'icao:a')
  assert.deepEqual(changes, [])
  selectAircraft(store, 'icao:b')
  selectAircraft(store, 'icao:gone')
  assert.deepEqual(changes, [{ selected: 'icao:b', following: false, panelSmall: false }, { selected: undefined, following: false, panelSmall: false }])
})
