// Finding a recorded flight, and the part of it to play. Ports the first half of js/flightbook.js. Imported messages
// (its second half) belong to the viewer.
import { localTimeWords } from '@msp-live/model'
import type { Movement, Ms } from '@msp-live/model'
import { parseCallsign } from './airlines.ts'
import type { Catalog } from './catalog.ts'

const LEAD_MS = { arrival: 5 * 60_000, departure: 2 * 60_000 } // the most that a clip shows before its movement

export interface SearchableFlight {
  movement: Movement
  title: string                        // callsign, else registration, else the id in capitals
  date: string; time: string           // local to the airport
  ticketHints: string[]                // 'DL3686'
  words: string[]                      // what a query is matched against
}
/** One side of a gap shows a climb or an approach, not a take-off or a landing. */
export const directionWords = ({ direction, partial }: Pick<Movement, 'direction' | 'partial'>): string =>
  direction === 'departure' ? (partial ? 'Climb only' : 'Departure') : partial ? 'Approach only' : 'Arrival'
export const describeMovement = (movement: Movement, catalog: Catalog, timeZone: string): SearchableFlight => {
  const { t, aircraftId, callsign, registration, typeCode, runway, direction, partial } = movement
  const address = aircraftId.replace(/^(icao|local:[^:]*):/, '').toUpperCase(), type = catalog.info(typeCode)
  const callsigns = [...new Set([callsign, ...movement.aliases])].filter((name) => name !== undefined)
  const date = localTimeWords(t, timeZone, 'date'), time = `${localTimeWords(t, timeZone, 'clock-seconds')} ${zoneName(t, timeZone)}`
  const words = [
    address, ...callsigns, registration, typeCode, ...(type.known ? [type.name, type.family, type.familyName] : []), date, time,
    direction, directionWords(movement), runway && `RWY${runway}`,
  ]
  return {
    movement, title: callsign ?? registration ?? address, date, time,
    ticketHints: callsigns.flatMap((name) => { const flight = parseCallsign(name); return flight ? flight.codes.map((code) => `${code}${flight.flightNumber}`) : [] }),
    words: words.flatMap((word) => (word ? [plain(word)] : [])),
  }
}
// Every word of the query must match. 'possible': only a ticket number did.
export const matchFlight = (flight: SearchableFlight, query: string): 'match' | 'possible' | undefined => {
  // 'DL 3686' is one word, as is 'F9 123'; 'DAL 10:40' is two.
  const wanted = query.toUpperCase().replace(/\b([A-Z]{2,3}|[A-Z]\d|\d[A-Z])\s+(?=\d+(?![\d:]))/g, '$1').split(/\s+/).map(plain).filter(Boolean)
  const unsaid = wanted.filter((word) => !flight.words.some((known) => known.includes(word)))
  if (unsaid.length === 0) return 'match'
  return unsaid.every((word) => flight.ticketHints.includes(word)) ? 'possible' : undefined
}
// At most 5 min before a landing or 2 min before a lift-off, to the end of the clip.
export const clipBounds = ({ t, since, end, direction }: Movement): { from: Ms; to: Ms } => ({ from: Math.max(since, t - LEAD_MS[direction]), to: end })

const plain = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9:]/g, '')

const zones = new Map<string, Intl.DateTimeFormat>() // making one is slow, and there are a thousand flights in a day
const zoneName = (t: Ms, timeZone: string): string => { // 'CST'
  let format = zones.get(timeZone)
  if (!format) zones.set(timeZone, format = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' }))
  return format.formatToParts(t).find(({ type }) => type === 'timeZoneName')?.value ?? ''
}
