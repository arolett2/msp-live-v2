// One aircraft's recorded reports cut into flights. Ports splitLegs and its readers in js/legs.js.
import { notBuilt } from '@msp-live/model'
import type { AircraftId, AirportPack, Direction, Ms } from '@msp-live/model'
import type { MovementSample } from './movements.ts'

export interface Leg {
  aircraftId: AircraftId
  start: Ms; end: Ms
  reports: number
  startReason: 'first' | 'gap' | 'turnaround'
  endReason: 'last' | 'gap' | 'turnaround'
  callsigns: { t: Ms; callsign: string }[] // each from when it was first sent
  callsign?: string                    // the one held longest; the later on a tie
  liftoffs: LegEvent[]; landings: LegEvent[]
  departedHere?: { t: Ms; how: 'observed' | 'inferred' }
  arrivedHere?: { t: Ms; how: 'observed' | 'inferred' }
  gaps: { from: Ms; to: Ms }[]
  uncertain: { origin: boolean; destination: boolean; boundary: boolean; callsign: boolean }
}
export interface LegEvent { t: Ms; notBefore: Ms; here: boolean }

export const splitLegs = (aircraftId: AircraftId, reports: MovementSample[], pack: AirportPack): Leg[] => notBuilt('splitLegs')
export const legAt = (legs: Leg[], t: Ms): Leg | undefined => notBuilt('legAt')
export const callsignAt = (leg: Leg, t: Ms): { callsign: string; inferred: boolean } | undefined => notBuilt('callsignAt')
export const legDirectionAt = (leg: Leg, t: Ms, options?: { observedOnly?: boolean }): Direction | 'both' | undefined => notBuilt('legDirectionAt')
