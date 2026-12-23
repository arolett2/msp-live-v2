// Which aircraft the list shows, in what order, and what it says when there are none.
import type { Catalog } from '@msp-live/engine/shared'
import type { AircraftId, AirportPack, Flight, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'
import type { HiddenBy } from './filters.ts'
import type { Traffic, UiState } from './store.ts'

export interface ListRow {
  aircraftId: AircraftId
  flight: Flight
  hiddenBy?: HiddenBy                  // listed only because it is selected
  stale: boolean
}
export interface ListMessage { text: string; action?: { id: ListAction; label: string } }
export type ListAction = 'clear-search' | 'show-all' | 'clear-types' | 'include-all' | 'quiet-offer'

export function listRows(traffic: Traffic, ui: UiState, pack: AirportPack, catalog: Catalog, now: Ms): ListRow[] { return notBuilt('listRows') }
export function listMessage(rows: readonly ListRow[], traffic: Traffic | undefined, ui: UiState, state: { failing: boolean; quietOffer?: string }): ListMessage | undefined {
  return notBuilt('listMessage')
}
