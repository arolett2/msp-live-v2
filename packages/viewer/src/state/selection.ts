// Choosing an aircraft, the same from the map, the list, a link and the panel.
import type { AircraftId } from '@msp-live/model'
import type { Store } from './store.ts'

/** Select an aircraft on screen, or none. Another one, or none, ends Follow and opens the details in full (P-D12). `[`
 * and `]` keep Follow: they switch it on again afterwards. */
export function selectAircraft(store: Pick<Store, 'state' | 'shown' | 'setUi'>, id: AircraftId | undefined): void {
  const selected = id !== undefined && store.shown?.flights.has(id) ? id : undefined
  if (selected !== store.state.ui.selected) store.setUi({ selected, following: false, panelSmall: false })
}
