// Arrival Cam's rules. Pure; shots.ts moves the camera.
import type { AircraftId, AirportPack, Flight, Movement, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { notBuilt } from '@msp-live/model'

export type ArrivalShot = 'chase' | 'side' | 'threshold' | 'rollout'
export interface ArrivalChoice { aircraftId: AircraftId; runway: string; distanceM: number }

/** Nearest to its threshold. `allowed` applies the filters; `only` asks for one aircraft and ignores them. An
 * aircraft whose runway the server does not know is never chosen. */
export function chooseArrival(
  flights: Iterable<Flight>, pack: AirportPack, now: Ms, options: { allowed(flight: Flight): boolean; only?: AircraftId },
): ArrivalChoice | undefined { return notBuilt('chooseArrival') }

export interface ArrivalProgress { shot: ArrivalShot; distanceM: number; pose: DrawnPose; flight: Flight | undefined; reportAgeMs: number }
/** What happens next. `cut` to rollout comes at the DRAWN touchdown. */
export type ArrivalStep = { do: 'stay' } | { do: 'cut'; to: ArrivalShot } | { do: 'finish'; touchdownReported: boolean } | { do: 'lose' }
export function firstArrivalShot(distanceM: number, onSurface: boolean): ArrivalShot { return notBuilt('firstArrivalShot') }
export function nextArrivalStep(progress: ArrivalProgress): ArrivalStep { return notBuilt('nextArrivalStep') }

/** Where the replay of a recorded landing opens: 300 s before it, not before `since` + 5 s. Always at 1x. */
export function arrivalReplayStart(last: Movement): Ms { return notBuilt('arrivalReplayStart') }

export interface Offer { id: OfferId; label: string; note: string }
export type OfferId = 'last-recorded' | 'simulated' | 'watch' | 'simulated-rush'
/** No arrival to film: the last one (under 3 h old), a simulated one, or wait. */
export function arrivalOffers(last: Movement | undefined, now: Ms, pack: AirportPack): Offer[] { return notBuilt('arrivalOffers') }
