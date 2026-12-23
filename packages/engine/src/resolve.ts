// One Flight from what the engine saw and what the other sources claim. Pure. Ports js/flight.js and js/flightview.js.
import { notBuilt } from '@msp-live/model'
import type { AcceptedPosition, AircraftId, AircraftKind, AirportPack, Counts, Flight, IdentityFacts, Ms, RecordedStatus, RouteInfo, ScheduleRow, WeatherReport } from '@msp-live/model'
import type { ScheduleIndex } from './schedule.ts'

export const SCHEDULE_STALE_MS = 15 * 60_000
export const WEATHER_STALE_MS = 90 * 60_000

export type ScheduleClaim =
  | { state: 'ok'; source: string; asOf: Ms; index: ScheduleIndex } // asOf: when the listing was read
  | { state: 'stale'; source: string; asOf: Ms }
  | { state: 'source-down' | 'source-off' | 'pending' }

export type RouteClaim =               // about this flight's callsign
  | { state: 'found'; source: string; asOf: Ms; route: RouteInfo }
  | { state: 'not-found'; source: string; asOf: Ms }
  | { state: 'pending' | 'source-down' | 'source-off' } // 'pending' also when nobody has asked yet

export type WeatherClaim = { source: string; report: WeatherReport }

export interface ResolveInput {
  pack: AirportPack
  now: Ms
  mode: 'live' | 'simulated'           // simulated: route, schedule and gate are unknown, reason 'simulated'
  aircraftId: AircraftId
  kind: AircraftKind
  position: AcceptedPosition           // altCorrectedFt is filled in here
  identity: IdentityFacts
  held: boolean
  status: RecordedStatus               // the engine's own, before any schedule
  callsignShared: boolean
  schedule: ScheduleClaim
  route: RouteClaim
  weather?: WeatherClaim
}
export const resolveFlight = (input: ResolveInput): Flight => notBuilt('resolveFlight')

export const countRoles = (flights: Iterable<Flight>): Counts => notBuilt('countRoles')
export const isBehind = (row: ScheduleRow, status: Pick<RecordedStatus, 'phase' | 'landedHere'>, onGround: boolean): boolean => notBuilt('isBehind') // P-B13
