// Matching a callsign to the airport's flight listing. Ports js/board.js, with C-06 and C-07.
import { notBuilt } from '@msp-live/model'
import type { Direction, Ms, Role, ScheduleFact, ScheduleRow } from '@msp-live/model'

export type ScheduleIndex = ReadonlyMap<string, ScheduleRow[]> // 'DL5198'; no cancelled or diverted row is in it
export const indexSchedule = (rows: ScheduleRow[]): ScheduleIndex => notBuilt('indexSchedule')

export interface ScheduleQuery {
  callsign?: string
  onGround: boolean
  nmFromField: number                  // on the ground, only an aircraft within 3 nm is matched
  liftedOffHere: boolean               // and still flying
  landedHere: boolean
  role: Role                           // the engine's
  callsignShared: boolean              // another current aircraft sends the same callsign: never a match
}
export type ScheduleMatch =
  | { state: 'matched'; row: ScheduleRow; matchedBy: ScheduleFact['matchedBy'] }
  | { state: 'ambiguous'; rows: ScheduleRow[]; bothWays: boolean } // every believable row; bothWays: in the air, listed in and out
  | { state: 'none' }

// Time windows, hours past the scheduled time: arrival in the air -1.5 to 8 and not yet in; arrival on the ground -1.5
// to 10, and past -1 unless it is in; departure in the air -0.5 to 8 (-1 when seen lifting off); departure on the ground
// -3 to 8 and not departed. The estimate does not move a window.
export const matchSchedule = (index: ScheduleIndex, query: ScheduleQuery, now: Ms): ScheduleMatch => notBuilt('matchSchedule')
export const directionOf = (row: ScheduleRow): Direction => row.direction
