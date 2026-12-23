// Where an aircraft is now, from its last report. Pure.
import type { AcceptedPosition, AirportPack } from '@msp-live/model'
import { KT_MS, M_PER_DEG, drawnHeightM } from '@msp-live/model'
import { flareDescent } from './pose.ts'
import { verticalMps } from './units.ts'

export interface Predicted { lat: number; lon: number; heightM: number }

/** Seconds a report may be carried forward: 10 in the air, 6 on the ground, 4 when taxiing under 30 kt, plus the
 * report's own delay up to 8 s. Never more than `ageS`. */
export function predictionS(ageS: number, onSurface: boolean, lagS: number, groundSpeedKt: number): number {
  // The delay is added so that the limit counts from the report's arrival. Counted from the report itself, a slow source
  // ran into it before its next report, and the aircraft stopped and then leapt. Taxiing gets less because a reported
  // track is often old in a turn: 6 s of it drew aircraft up to 95 m off the taxiway.
  const limitS = !onSurface ? 10 : groundSpeedKt < 30 ? 4 : 6
  return Math.min(ageS, limitS + Math.min(8, Math.max(0, lagS)))
}

/** Speed change between two reports, for the ground only: 0.75 of it, held to -3 to 2.5 m/s2, from reports 1 to 15 s
 * apart; otherwise 0. */
export function acceleration(previous: AcceptedPosition | undefined, next: AcceptedPosition): number {
  if (previous?.groundSpeedKt === undefined || next.groundSpeedKt === undefined) return 0
  const apartS = (next.observedAt - previous.observedAt) / 1000
  if (apartS < 1 || apartS > 15) return 0
  // Three quarters was the best single figure over a morning's traffic. At constant speed a braking aircraft was drawn
  // about 40 m too far on by each next report, 5 s later.
  return Math.max(-3, Math.min(2.5, (0.75 * (next.groundSpeedKt - previous.groundSpeedKt) * KT_MS) / apartS))
}

/** Metres above the field that a report puts an aircraft at: 0 on the surface, else drawnHeightM. Below 15 m an aircraft that was on the surface stays there unless it climbs at take-off speed.
 * `heldDown`: the server says it is still rolling or lined up, whatever its ground flag says. */
export function reportedHeight(
  position: AcceptedPosition, pack: Pick<AirportPack, 'elevationMslFt' | 'ellipsoidHeightM'>, was: { onSurface: boolean }, heldDown: boolean,
): { heightM: number; onSurface: boolean } {
  const heightM = drawnHeightM(position, pack) ?? 0
  // The ground flag often flickers in a landing roll, and some aircraft say "airborne" at 90 kt in the take-off roll.
  const climbs = verticalMps(position) > 1.5 && (position.groundSpeedKt ?? 0) > 80
  const onSurface = position.ground === 'ground' || heldDown || (was.onSurface && heightM < 15 && !climbs)
  return { heightM: onSurface ? 0 : Math.max(0, heightM), onSurface }
}

/** The report carried forward `seconds` (already limited by predictionS). Descents taper as in a flare. */
export function predict(position: AcceptedPosition, heightM: number, onSurface: boolean, accelerationMps2: number, seconds: number): Predicted {
  const { lat, lon, groundSpeedKt = 0, trackDeg } = position
  const still = { lat, lon, heightM }
  if (groundSpeedKt * KT_MS <= 1.5 || seconds <= 0) return still
  const upM = onSurface ? heightM : flareDescent(heightM, verticalMps(position), seconds)
  if (trackDeg === undefined) return { ...still, heightM: upM }
  // It gains or loses speed until that has changed by half.
  const v = groundSpeedKt * KT_MS, a = accelerationMps2, changingS = a ? Math.min(seconds, v / 2 / Math.abs(a)) : seconds
  const metres = v * changingS + (a * changingS * changingS) / 2 + (v + a * changingS) * (seconds - changingS)
  const track = (trackDeg * Math.PI) / 180
  return {
    lat: lat + (metres * Math.cos(track)) / M_PER_DEG,
    lon: lon + (metres * Math.sin(track)) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)),
    heightM: upM,
  }
}

/** How solid an old aircraft is drawn: 1 up to 20 s, falling to 0.2 at 60 s; never under 0.35 while the feed fails. */
export function ageFade(ageS: number, feedFailing: boolean): number {
  return ageS <= 20 ? 1 : Math.max(feedFailing ? 0.35 : 0.2, 1 - (ageS - 20) / 40)
}
