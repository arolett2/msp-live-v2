// Takeoff Cam's rules. Pure. A departure never coasts.
import type { AircraftId, AirportPack, Flight, Movement, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { notBuilt } from '@msp-live/model'
import type { Offer } from './arrival.ts'

export type TakeoffShot = 'lineup' | 'roll' | 'rotation' | 'climb'
export interface DepartureChoice { aircraftId: AircraftId; runway: string; rank: 0 | 1 | 2 | 3 | 4 }

export function chooseDeparture(
  flights: Iterable<Flight>, pack: AirportPack, now: Ms, options: { allowed(flight: Flight): boolean; only?: AircraftId },
): DepartureChoice | undefined { return notBuilt('chooseDeparture') }
/** Why this aircraft cannot be filmed, in words that follow "<name> is". */
export function whyNotDeparture(flight: Flight | undefined, now: Ms): string { return notBuilt('whyNotDeparture') }

export interface TakeoffProgress {
  shot: TakeoffShot; flight: Flight | undefined; pose: DrawnPose | undefined
  now: Ms; startedAt: Ms; climbAt?: Ms; rollSeen: boolean; distanceNm: number
}
export type TakeoffStep =
  | { do: 'stay' } | { do: 'cut'; to: TakeoffShot }
  | { do: 'finish' }
  | { do: 'end'; reason: 'lost' | 'rejected' | 'abandoned' | 'holding' }
export function firstTakeoffShot(flight: Flight): TakeoffShot | undefined { return notBuilt('firstTakeoffShot') }
export function nextTakeoffStep(progress: TakeoffProgress): TakeoffStep { return notBuilt('nextTakeoffStep') }
/** Where the replay of a recorded take-off opens: 70 s before it, not before `since` + 5 s. Always at 1x. */
export function takeoffReplayStart(last: Movement): Ms { return notBuilt('takeoffReplayStart') }
export function takeoffOffers(last: Movement | undefined, now: Ms, pack: AirportPack): Offer[] { return notBuilt('takeoffOffers') }
