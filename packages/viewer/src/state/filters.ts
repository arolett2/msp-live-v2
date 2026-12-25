// One answer to "is this aircraft shown" for the map, labels, trails, list, replay and automatic camera choices.
import type { Catalog, TypedAircraft, TypeSelection } from '@msp-live/engine/shared'
import { NO_TYPES, passesTypeFilter } from '@msp-live/engine/shared'
import type { AircraftId, Flight, Role } from '@msp-live/model'
import { emergencyOf } from '@msp-live/model'

export interface Filters { readonly groups: Readonly<Record<Role, boolean>>; readonly types: TypeSelection }

export const START_FILTERS: Filters = {
  groups: { arriving: true, departing: true, ground: true, passing: true, vehicle: false },
  types: NO_TYPES,
}

export type HiddenBy = 'group' | 'type'
/** Why a filter hides this aircraft, or undefined. None hides who calls for help. Vehicles ignore the type filter. */
export function hiddenBy(flight: Flight, filters: Filters, catalog: Catalog): HiddenBy | undefined {
  if (emergencyOf(flight)) return undefined
  if (!filters.groups[flight.role.value]) return 'group'
  return flight.kind === 'vehicle' || passesTypeFilter(filters.types, catalog, typedOf(flight)) ? undefined : 'type'
}
/** Shown on the map: not hidden, or selected. */
export function isShown(flight: Flight, filters: Filters, catalog: Catalog, selected: AircraftId | undefined): boolean {
  return flight.aircraftId === selected || hiddenBy(flight, filters, catalog) === undefined
}

/** What the type filter and the sort by size look at. */
export function typedOf({ typeCode, category }: Flight): TypedAircraft {
  return { typeCode: typeCode?.value, category: category?.value }
}
