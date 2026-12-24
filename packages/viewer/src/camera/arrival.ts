// Arrival Cam's rules. Pure; shots.ts moves the camera.
import type { AircraftId, AirportPack, Flight, Movement, Ms } from '@msp-live/model'
import { FT_M, NM_M, createField, drawnHeightM, localTimeWords, runwayOffset } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { addressOf } from '../state/list.ts'

export type ArrivalShot = 'chase' | 'side' | 'threshold' | 'rollout'
export interface ArrivalChoice { aircraftId: AircraftId; runway: string; distanceM: number }

const FROM_NM = 0.6, TO_NM = 25, OF_CENTRE_NM = 28, FRESH_MS = 15_000, SINKS_MPS = 1
// Far above any approach it only crosses the field on the runway's heading: one at 10,200 ft and 14 nm was seen to land
// on another runway later. This is a path of about 4.6 degrees; a real one has 3.
const ceilingM = (distanceM: number): number => 300 + 0.08 * distanceM

/** Nearest to its threshold. `allowed` applies the filters; `only` asks for one aircraft and ignores them. An
 * aircraft whose runway the server does not know is never chosen. */
export function chooseArrival(
  flights: Iterable<Flight>, pack: AirportPack, now: Ms, { allowed, only }: { allowed(flight: Flight): boolean; only?: AircraftId },
): ArrivalChoice | undefined {
  const field = createField(pack.center)
  let best: ArrivalChoice | undefined
  for (const flight of flights) {
    const { aircraftId, position, role, runway } = flight, { name } = runway.state === 'known' ? runway.value : {}
    const end = pack.runwayEnds.find((one) => one.name === name)
    if (!end || (only === undefined ? !allowed(flight) : aircraftId !== only)) continue
    if (position.ground === 'ground' || now - position.observedAt > FRESH_MS || field.nmFromCenter(position) > OF_CENTRE_NM) continue
    if (role.value !== 'arriving' && !((position.verticalRateFpm ?? 0) * FT_M / 60 < -SINKS_MPS)) continue
    const distanceM = -runwayOffset(field, end, position).alongM
    if (distanceM < FROM_NM * NM_M || distanceM > TO_NM * NM_M || (drawnHeightM(position, pack) ?? 0) > ceilingM(distanceM)) continue
    if (!best || distanceM < best.distanceM) best = { aircraftId, runway: end.name, distanceM }
  }
  return best
}

export interface ArrivalProgress { shot: ArrivalShot; distanceM: number; pose: DrawnPose; flight: Flight | undefined; reportAgeMs: number }
/** What happens next. `cut` to rollout comes at the DRAWN touchdown. */
export type ArrivalStep = { do: 'stay' } | { do: 'cut'; to: ArrivalShot } | { do: 'finish'; touchdownReported: boolean } | { do: 'lose' }

export const ARRIVAL_SHOTS: readonly ArrivalShot[] = ['chase', 'side', 'threshold', 'rollout']
// The camera beside the threshold is low. Before 0.35 nm (about 100 m up) the aircraft is high above it, and the picture
// is mostly sky.
const SIDE_NM = 2.5, THRESHOLD_NM = 0.35
const LOST_MS = 20_000, SLOW_KT = 40
const WAITS_FOR_REPORT_MS = 30_000     // the 10 s that prediction covers, and 20 more: the landing may still be reported
const GONE_BY_NM = 2                   // past the threshold and still flying, it does not land

export function firstArrivalShot(distanceM: number, onSurface: boolean): ArrivalShot {
  return onSurface ? 'rollout' : distanceM <= THRESHOLD_NM * NM_M ? 'threshold' : distanceM <= SIDE_NM * NM_M ? 'side' : 'chase'
}
export function nextArrivalStep({ shot, distanceM, pose, flight, reportAgeMs }: ArrivalProgress): ArrivalStep {
  const { onSurface, estimate, coastEnded, groundSpeedKt } = pose, touchdownReported = flight?.landedHere === true
  if (coastEnded || (!estimate && reportAgeMs > LOST_MS)) return { do: 'lose' }
  if (!onSurface && distanceM < -GONE_BY_NM * NM_M) return { do: 'finish', touchdownReported }
  if (shot === 'rollout') return onSurface && groundSpeedKt < SLOW_KT && (!estimate || reportAgeMs > WAITS_FOR_REPORT_MS) ? { do: 'finish', touchdownReported } : { do: 'stay' }
  // Never back to an earlier one, and past one that a gap has skipped.
  const to = firstArrivalShot(distanceM, onSurface)
  return ARRIVAL_SHOTS.indexOf(to) > ARRIVAL_SHOTS.indexOf(shot) ? { do: 'cut', to } : { do: 'stay' }
}

/** Where the replay of a recorded landing opens: 300 s before it, not before `since` + 5 s. Always at 1x. */
export function arrivalReplayStart({ t, since }: Movement): Ms { return Math.max(t - 300_000, since + 5000) }

export interface Offer { id: OfferId; label: string; note: string }
export type OfferId = 'last-recorded' | 'simulated' | 'watch' | 'simulated-rush'
const RECENT_MS = 3 * 3_600_000
/** No arrival to film: the last one (under 3 h old), a simulated one, or wait. */
export function arrivalOffers(last: Movement | undefined, now: Ms, pack: AirportPack): Offer[] {
  const offers: Offer[] = [
    { id: 'simulated', label: 'Simulated arrival', note: 'A scripted arrival, badged SIMULATED' },
    { id: 'watch', label: 'Watch for the next arrival', note: 'Starts by itself when one comes within 25 nm' },
  ]
  if (last && now - last.t < RECENT_MS) offers.unshift(recordedOffer(last, 'arrival', last.runway ? ` onto ${last.runway}` : '', pack))
  return offers
}
/** 'Replay last arrival · 11:20', 'DAL909 onto 30L (simulated history)' */
export function recordedOffer({ t, callsign, aircraftId, simulated }: Movement, what: 'arrival' | 'departure', where: string, { timeZone }: AirportPack): Offer {
  return { id: 'last-recorded', label: `Replay last ${what} · ${localTimeWords(t, timeZone, 'clock')}`, note: `${callsign ?? addressOf(aircraftId)}${where}${simulated ? ' (simulated history)' : ''}` }
}
