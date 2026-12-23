// Where an aircraft is now, from its last report. Pure.
import type { AcceptedPosition, AirportPack } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface Predicted { lat: number; lon: number; heightM: number }

/** Seconds a report may be carried forward: 10 in the air, 6 on the ground, 4 when taxiing under 30 kt, plus the
 * report's own delay up to 8 s. Never more than `ageS`. */
export function predictionS(ageS: number, onSurface: boolean, lagS: number, groundSpeedKt: number): number { return notBuilt('predictionS') }

/** Speed change between two reports, for the ground only: 0.75 of it, held to -3 to 2.5 m/s2, from reports 1 to 15 s
 * apart; otherwise 0. */
export function acceleration(previous: AcceptedPosition | undefined, next: AcceptedPosition): number { return notBuilt('acceleration') }

/** Metres above the field that a report puts an aircraft at: 0 on the surface, else drawnHeightM. Below 15 m an aircraft that was on the surface stays there unless it climbs at take-off speed.
 * `heldDown`: the server says it is still rolling or lined up, whatever its ground flag says. */
export function reportedHeight(
  position: AcceptedPosition, pack: Pick<AirportPack, 'elevationMslFt' | 'ellipsoidHeightM'>, was: { onSurface: boolean }, heldDown: boolean,
): { heightM: number; onSurface: boolean } { return notBuilt('reportedHeight') }

/** The report carried forward `seconds` (already limited by predictionS). Descents taper as in a flare. */
export function predict(position: AcceptedPosition, heightM: number, onSurface: boolean, accelerationMps2: number, seconds: number): Predicted {
  return notBuilt('predict')
}

/** How solid an old aircraft is drawn: 1 up to 20 s, falling to 0.2 at 60 s; never under 0.35 while the feed fails. */
export function ageFade(ageS: number, feedFailing: boolean): number { return notBuilt('ageFade') }
