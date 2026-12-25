// Which aircraft the list shows, in what order, and what it says when there are none.
import type { Catalog, PlaneSize } from '@msp-live/engine/shared'
import { planeSize, sortBySize, typeFilterActive, typeFilterWords } from '@msp-live/engine/shared'
import type { AircraftId, AirportPack, Flight, Ms, Role } from '@msp-live/model'
import { createField, emergencyOf } from '@msp-live/model'
import { hiddenBy, typedOf } from './filters.ts'
import type { HiddenBy } from './filters.ts'
import { nextToLand } from './landing.ts'
import type { Landing } from './landing.ts'
import type { SortOrder, Traffic, UiState } from './store.ts'

export interface ListRow {
  aircraftId: AircraftId
  flight: Flight
  hiddenBy?: HiddenBy                  // listed only because it is selected
  stale: boolean
  landing?: Landing                    // in the list of who lands next
}
export interface ListMessage { text: string; action?: { id: ListAction; label: string } }
export type ListAction = 'clear-search' | 'show-all' | 'clear-types' | 'include-all' | 'quiet-offer'

const STALE_MS = 20_000                // also where an old aircraft begins to fade on the map

/** The groups in list order: their symbol, their name, and the ending of the colour's name in the style sheet. */
export const GROUPS: Readonly<Record<Role, { order: number; symbol: string; name: string; colour: string }>> = {
  arriving: { order: 0, symbol: '↓', name: 'Arriving', colour: 'arr' },
  departing: { order: 1, symbol: '↑', name: 'Departing', colour: 'dep' },
  ground: { order: 2, symbol: '•', name: 'On ground', colour: 'gnd' },
  passing: { order: 3, symbol: '→', name: 'Passing/local', colour: 'air' },
  vehicle: { order: 4, symbol: '▪', name: 'Vehicles', colour: 'veh' },
}

/** 'A1B2C3', or a source's own id for an aircraft without an ICAO address. */
export function addressOf(id: AircraftId): string { return id.replace(/^(icao|local:[^:]*):/, '').toUpperCase() }
/** What an aircraft is called: its callsign, else its registration, else its address. */
export function nameOf({ callsign, registration, aircraftId }: Flight): string { return callsign?.value ?? registration?.value ?? addressOf(aircraftId) }

/** Its real size; none for vehicles, helicopters and types the catalog does not know. */
export function sizeOf(flight: Flight, catalog: Catalog): PlaneSize | undefined {
  return flight.kind === 'vehicle' || flight.kind === 'heli' ? undefined : planeSize(catalog, typedOf(flight))
}

const searchOf = (ui: UiState): string => ui.search.trim()
const matches = (flight: Flight, search: string): boolean => {
  const wanted = search.toUpperCase()
  return [nameOf(flight), flight.registration?.value, flight.typeCode?.value].some((text) => text?.toUpperCase().includes(wanted))
}
const isAtAirport = ({ position: { ground, lat, lon } }: Flight, { surfaceBounds: { west, south, east, north } }: Pick<AirportPack, 'surfaceBounds'>): boolean =>
  ground === 'ground' && lon >= west && lon <= east && lat >= south && lat <= north
export const isBySize = (sort: SortOrder): sort is 'largest' | 'smallest' => sort === 'largest' || sort === 'smallest'
const onlyAtAirport = (ui: UiState): boolean => isBySize(ui.sort) && ui.groundOnly

/** The search and "ground only" affect the list alone. The selected aircraft stays, whatever filter hides it. */
export function listRows(traffic: Traffic, ui: UiState, pack: AirportPack, catalog: Catalog, now: Ms): ListRow[] {
  const search = searchOf(ui), rows: ListRow[] = []
  for (const [aircraftId, flight] of traffic.flights) {
    const hidden = hiddenBy(flight, ui.filters, catalog)
    if ((hidden && aircraftId !== ui.selected) || !matches(flight, search) || (onlyAtAirport(ui) && !isAtAirport(flight, pack))) continue
    rows.push({ aircraftId, flight, ...(hidden && { hiddenBy: hidden }), stale: now - flight.position.observedAt > STALE_MS })
  }
  if (ui.sort === 'landing') return nextToLand(rows, pack, now)
  if (isBySize(ui.sort)) {
    return sortBySize(rows, ui.sort, ({ aircraftId, flight, hiddenBy, stale }) => {
      const size = sizeOf(flight, catalog)
      return { id: aircraftId, filteredOut: hiddenBy !== undefined, old: stale, ...(size && { size }) }
    })
  }
  const { nmFromCenter } = createField(pack.center), order = ({ flight }: ListRow): number => emergencyOf(flight) ? -1 : GROUPS[flight.role.value].order // who calls for help comes first
  const distance = new Map(rows.map((row) => [row, nmFromCenter(row.flight.position)]))
  return rows.sort((a, b) => order(a) - order(b) || distance.get(a)! - distance.get(b)!)
}

export interface ListFacts {
  pack: Pick<AirportPack, 'shortName'>
  catalog: Catalog
  waiting: boolean                     // no good positions yet, or not any more
  quietOffer?: string                  // the words of its button, when something is on offer
}
/** What the list says instead of, or above, its rows. A selected aircraft that a filter hides does not count as a row. */
export function listMessage(rows: readonly ListRow[], traffic: Traffic | undefined, ui: UiState, { pack, catalog, waiting, quietOffer }: ListFacts): ListMessage | undefined {
  const first = rows.find((row) => !row.hiddenBy), search = searchOf(ui)
  // Unknown sizes and old reports come last, so when the first row is one of them all are.
  if (first) return isBySize(ui.sort) && (first.stale || !sizeOf(first.flight, catalog)) ? { text: 'No current planes with known lengths.' } : undefined

  if (!traffic?.flights.size) {
    if (!traffic || waiting) return { text: 'Waiting for data…' }
    return { text: 'No aircraft in range right now.', ...(quietOffer !== undefined && { action: { id: 'quiet-offer', label: quietOffer } }) }
  }
  const all = [...traffic.flights.values()].map((flight) => ({ flight, hidden: hiddenBy(flight, ui.filters, catalog) }))
  if (onlyAtAirport(ui) && all.some(({ flight, hidden }) => !hidden && matches(flight, search))) {
    return { text: `No matching aircraft on the ${pack.shortName} surface.`, action: { id: 'include-all', label: 'Include all traffic' } }
  }
  if (ui.sort === 'landing' && search && all.some(({ flight, hidden }) => !hidden && matches(flight, search))) {
    return { text: `No match for “${search}” among those lined up with a runway`, action: { id: 'clear-search', label: 'Clear' } }
  }
  if (search) return { text: `No aircraft match “${search}”`, action: { id: 'clear-search', label: 'Clear' } }
  if (ui.sort === 'landing') {
    const why = all.find(({ flight, hidden }) => hidden && flight.role.value === 'arriving')?.hidden
    if (!why) return { text: 'No recent report from anyone lined up with a runway.' }
    return { text: 'No arrival that Show lets through is lined up with a runway', action: why === 'type' ? { id: 'clear-types', label: 'Clear type filter' } : { id: 'show-all', label: 'Show all' } }
  }
  const { groups, types } = ui.filters
  if (!Object.values(groups).includes(true)) return { text: 'All groups hidden', action: { id: 'show-all', label: 'Show all' } }
  if (typeFilterActive(types) && all.some(({ hidden }) => hidden === 'type')) {
    const everyGroup = groups.arriving && groups.departing && groups.ground && groups.passing // vehicles have no type to look for
    return { text: `No ${typeFilterWords(types, catalog)} ${everyGroup ? 'in range' : 'in the groups shown'} right now`, action: { id: 'clear-types', label: 'Clear type filter' } }
  }
  return { text: `${all.length} aircraft hidden by the Show filters`, action: { id: 'show-all', label: 'Show all' } }
}
