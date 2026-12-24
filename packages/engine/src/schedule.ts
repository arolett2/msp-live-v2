// Matching a callsign to the airport's flight listing. Ports js/board.js, with C-06 and C-07.
import type { Direction, Ms, Role, ScheduleFact, ScheduleRow } from '@msp-live/model'
import { parseCallsign } from './airlines.ts'

export type ScheduleIndex = ReadonlyMap<string, ScheduleRow[]> // 'DL5198'; no cancelled or diverted row is in it
export const indexSchedule = (rows: ScheduleRow[]): ScheduleIndex => {
  const index = new Map<string, ScheduleRow[]>()
  for (const row of rows) {
    if (row.state === 'cancelled' || row.state === 'diverted') continue
    const key = row.airlineCode + row.flightNumber
    // A listing read page by page can give one flight twice. That is one row, not a choice between two; the later is newer.
    const others = (index.get(key) ?? []).filter((r) => r.direction !== row.direction || r.scheduledAt !== row.scheduledAt)
    index.set(key, [...others, row])
  }
  return index
}

export interface ScheduleQuery {
  callsign?: string
  onGround: boolean
  nmFromField: number                  // on the ground, only an aircraft within 3 nm is matched
  liftedOffHere: boolean               // and still flying
  landedHere: boolean
  role: Role                           // the engine's
  callsignShared: boolean              // another current aircraft sends the same callsign: never a match, ambiguous if it is listed
}
export type ScheduleMatch =
  | { state: 'matched'; row: ScheduleRow; matchedBy: ScheduleFact['matchedBy'] }
  | { state: 'ambiguous'; rows: ScheduleRow[]; bothWays: boolean } // every believable row, perhaps none when shared; bothWays: in the air, listed in and out
  | { state: 'none' }

const HOUR = 3_600_000, NEAR_NM = 3

// Time windows, hours past the scheduled time: arrival in the air -1.5 to 8 and not yet in; arrival on the ground -1.5
// to 10, and past -1 unless it is in; departure in the air -0.5 to 8 (-1 when seen lifting off); departure on the ground
// -3 to 8. The estimate does not move a window.
const believable = (row: ScheduleRow, onGround: boolean, liftedOff: boolean, now: Ms): boolean => {
  const past = (now - row.scheduledAt) / HOUR
  if (row.direction === 'arrival') {
    const isIn = row.state === 'landed' || row.state === 'at-gate'
    return onGround ? past > (isIn ? -1.5 : -1) && past < 10 : !isIn && past > -1.5 && past < 8
  }
  // Listings often still say "Boarding" ten minutes after lift-off, so in the air the state does not rule a row out.
  return past < 8 && past > (onGround ? -3 : liftedOff ? -1 : -0.5)
}

export const matchSchedule = (index: Pick<ScheduleIndex, 'get'>, query: ScheduleQuery, now: Ms): ScheduleMatch => {
  const flight = parseCallsign(query.callsign), { onGround } = query
  // On the ground a listing only names an aircraft that is at this airport.
  if (!flight || (onGround && query.nmFromField >= NEAR_NM)) return { state: 'none' }
  const liftedOff = query.liftedOffHere && !onGround
  const listed = flight.codes.flatMap((code) => index.get(code + flight.flightNumber) ?? [])
  let rows = listed.filter((row) => believable(row, onGround, liftedOff, now))
  // "Departed" is written at pushback, so one that taxis may well have it. But another row that fits says more.
  const present = onGround ? rows.filter((row) => row.direction === 'arrival' || row.state !== 'departed') : []
  if (present.length) rows = present
  let matchedBy: ScheduleFact['matchedBy'] = 'only'
  // Once it rolls for take-off, its landing belongs to the flight before.
  const seen: Direction | undefined = liftedOff ? 'departure' : query.landedHere && query.role !== 'departing' ? 'arrival' : undefined
  if (seen) {
    rows = rows.filter((row) => row.direction === seen)
    matchedBy = 'track'
  } else if (rows.length > 1 && !onGround) {
    // The flight path chooses between directions, but says nothing about which of two airlines it is.
    const looks: Direction | undefined = query.role === 'arriving' ? 'arrival' : query.role === 'departing' ? 'departure' : undefined
    const agreeing = rows.filter((row) => row.direction === looks)
    if (agreeing.length) {
      rows = agreeing
      matchedBy = 'class'
    }
  }
  const [row] = rows
  if (!row) return query.callsignShared && listed.length > 0 ? { state: 'ambiguous', rows, bothWays: false } : { state: 'none' }
  if (rows.length === 1 && !query.callsignShared) return { state: 'matched', row, matchedBy }
  return { state: 'ambiguous', rows, bothWays: !onGround && rows.some((r) => r.direction !== row.direction) }
}
export const directionOf = (row: ScheduleRow): Direction => row.direction
