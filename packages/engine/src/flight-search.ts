// Finding a recorded flight, and the part of it to play. Ports the first half of js/flightbook.js. Imported messages
// (its second half) belong to the viewer.
import { notBuilt } from '@msp-live/model'
import type { Movement, Ms } from '@msp-live/model'
import type { Catalog } from './catalog.ts'

export interface SearchableFlight {
  movement: Movement
  title: string                        // callsign, else registration, else the id in capitals
  date: string; time: string           // local to the airport
  ticketHints: string[]                // 'DL3686'
  words: string[]                      // what a query is matched against
}
export const describeMovement = (movement: Movement, catalog: Catalog, timeZone: string): SearchableFlight => notBuilt('describeMovement')
// Every word of the query must match. 'possible': only a ticket number did.
export const matchFlight = (flight: SearchableFlight, query: string): 'match' | 'possible' | undefined => notBuilt('matchFlight')
// At most 5 min before a landing or 2 min before a lift-off, to the end of the clip.
export const clipBounds = (movement: Movement): { from: Ms; to: Ms } => notBuilt('clipBounds')
