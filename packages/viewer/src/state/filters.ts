// One answer to "is this aircraft shown" for the map, labels, trails, list, replay and automatic camera choices.
import type { Catalog, TypeSelection } from '@msp-live/engine/shared'
import { NO_TYPES } from '@msp-live/engine/shared'
import type { AircraftId, Flight, Role } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface Filters { readonly groups: Readonly<Record<Role, boolean>>; readonly types: TypeSelection }

export const START_FILTERS: Filters = {
  groups: { arriving: true, departing: true, ground: true, passing: true, vehicle: false },
  types: NO_TYPES,
}

export type HiddenBy = 'group' | 'type'
/** Why a filter hides this aircraft, or undefined. Vehicles ignore the type filter. */
export function hiddenBy(flight: Flight, filters: Filters, catalog: Catalog): HiddenBy | undefined { return notBuilt('hiddenBy') }
/** Shown on the map: not hidden, or selected. */
export function isShown(flight: Flight, filters: Filters, catalog: Catalog, selected: AircraftId | undefined): boolean { return notBuilt('isShown') }
