// Line-up, roll, lift-off, rejected take-off. Ports js/takeoffrule.js and the state kept in js/takeofftrack.js.
//
// What the feeds report during a take-off, from recorded ones with a report every 5 s:
//   - Taxi onto the runway at 6 to 20 kt, often without stopping, then 35, 60, 77, 87 kt.
//   - The ground flag clears at about 90 to 110 kt, 10 to 15 s BEFORE the wheels leave: the altitude stays flat and the
//     vertical rate zero until about 150 kt. So the first airborne report is not the lift-off. That is the first report
//     that shows a climb; it happened between that report and the one before, and is never known more exactly.
// Never a take-off: crossing a runway, rolling out after a landing, a taxi along the runway that does not accelerate.
import { runwayOffset } from '@msp-live/model'
import type { Field, LatLon, Ms, RunwayEnd, TakeoffState } from '@msp-live/model'

export const TAKEOFF = {
  alignDeg: 15, crossDeg: 25, halfWidthM: 60, lineupKt: 30, lineupFraction: 0.4, accelerationKt: 2,
  liftFt: 60, liftFpm: 500, rejectFromKt: 50, rejectDropKt: 15, staleMs: 20_000, nearNm: 6, flewForgetMs: 180_000,
} as const

// Has it climbed away from the height it had on the runway?
export const climbSeen = (runwayAltFt: number | undefined, altFt: number | undefined, rateFpm: number | undefined): boolean =>
  (rateFpm ?? 0) >= TAKEOFF.liftFpm || (runwayAltFt !== undefined && altFt !== undefined && altFt >= runwayAltFt + TAKEOFF.liftFt)

const BEYOND_END_M = 150
const ACCELERATION_WITHIN_MS = 12_000  // two reports further apart say nothing about acceleration

export interface OnPavement { end: string; alongM: number; acrossM: number; offHeadingDeg: number; lengthM: number }
// The end it is best aligned with, among the runways whose pavement it is on.
export const pavementAt = (field: Field, ends: RunwayEnd[], at: LatLon, headingDeg: number | undefined): OnPavement | undefined => {
  let best: OnPavement | undefined
  for (const end of ends) {
    // Without a direction it counts as crossing.
    const { alongM, acrossM, offHeadingDeg = 90 } = runwayOffset(field, end, at, headingDeg)
    if (acrossM > TAKEOFF.halfWidthM || alongM < -BEYOND_END_M || alongM > end.lengthM + BEYOND_END_M) continue
    if (!best || offHeadingDeg < best.offHeadingDeg) best = { end: end.name, alongM, acrossM, offHeadingDeg, lengthM: end.lengthM }
  }
  return best
}

export interface TakeoffSample {
  t: Ms
  onGround: boolean
  groundSpeedKt: number
  altFt?: number                       // absent on the ground
  verticalRateFpm: number
  on?: OnPavement
  arrived: boolean                     // seen flying before this: a rollout, not a take-off
  lowNear: boolean                     // in the air within 5 nm and 3,000 ft, and not an arrival going around
}
export interface TakeoffTrack extends TakeoffState { // plain JSON
  t?: Ms; groundSpeedKt?: number
  unsaidAt?: Ms                        // a later report that did not say whether it is on the ground
  peakKt: number
  runwayAltFt?: number                 // reported after the ground flag cleared, still on the runway
  flew: boolean
}
export const startTakeoff = (): TakeoffTrack => ({ phase: 'none', why: '', peakKt: 0, flew: false })

// Changes `track` and gives it back.
export const stepTakeoff = (track: TakeoffTrack, sample: TakeoffSample): TakeoffTrack => {
  const { t, onGround, groundSpeedKt: kt, altFt, on } = sample, before = track.t, beforeKt = track.groundSpeedKt
  track.t = t; track.groundSpeedKt = kt
  const say = (phase: TakeoffState['phase'], why: string): TakeoffTrack => { track.phase = phase; track.why = why; return track }

  const aligned = on !== undefined && on.offHeadingDeg < TAKEOFF.alignDeg
  if (!onGround && altFt !== undefined && (track.phase === 'roll' || track.phase === 'lineup')) track.runwayAltFt ??= altFt
  const climbing = !onGround && climbSeen(track.runwayAltFt, altFt, sample.verticalRateFpm)
  // Still on the runway by the evidence, whatever the ground flag says: no climb yet.
  const surface = onGround || (!climbing && aligned && track.runwayAltFt !== undefined)

  if (track.phase === 'airborne' || track.phase === 'climb' || track.phase === 'rejected') return track

  if (track.phase === 'roll') {
    track.peakKt = Math.max(track.peakKt, kt)
    if (climbing) {
      track.liftoff = { notBefore: before ?? t, notAfter: t, groundSpeedKt: kt }
      return say('airborne', 'climb seen after the roll')
    }
    if (surface && track.peakKt >= TAKEOFF.rejectFromKt && kt <= track.peakKt - TAKEOFF.rejectDropKt) {
      return say('rejected', `slowed from ${Math.round(track.peakKt)} to ${Math.round(kt)} kt on the runway`)
    }
    if (onGround && !on) return say(track.peakKt >= TAKEOFF.rejectFromKt ? 'rejected' : 'none', 'left the runway without taking off')
    if (!onGround && !aligned) return say('none', 'no longer over the runway')
    return track
  }

  if (!surface) {
    track.flew = true
    if (track.phase === 'lineup') say('none', 'airborne without a roll being seen')
    // First seen already climbing out low: the climb can be filmed, the lift-off cannot be claimed.
    if (climbing && sample.lowNear && !sample.arrived && before === undefined) say('climb', 'first seen already climbing')
    return track
  }
  if (sample.arrived || track.flew) return say('none', 'an arrival rolling out or taxiing in')
  if (!on) return say('none', 'not on a runway')
  if (on.offHeadingDeg >= TAKEOFF.crossDeg) return say('none', 'crossing the runway')
  if (!aligned) return say('none', 'turning on the runway')
  if (kt < TAKEOFF.lineupKt) {
    // Slow and aligned far down the runway is a taxi along it (some runways serve as taxiways), not a line-up.
    if (on.alongM > TAKEOFF.lineupFraction * on.lengthM) return say('none', 'taxiing along the runway')
    track.runway = on.end
    return say('lineup', 'aligned on the runway')
  }
  if (before !== undefined && beforeKt !== undefined && t > before && t - before <= ACCELERATION_WITHIN_MS && kt - beforeKt >= TAKEOFF.accelerationKt) {
    track.runway = on.end; track.rollStartedAt = before; track.peakKt = kt
    return say('roll', 'aligned and accelerating')
  }
  // Fast on the runway but not seen accelerating (first sight, or slowing): not yet a roll.
  if (track.phase !== 'lineup') return say('none', 'fast on the runway, not yet seen accelerating')
  if (beforeKt !== undefined && kt < beforeKt) return say('none', 'slowing on the runway')
  return track
}
// No report for 20 s: whatever it was doing is unknown.
export const takeoffIsStale = (track: TakeoffTrack, now: Ms): boolean => track.t !== undefined && now - Math.max(track.t, track.unsaidAt ?? 0) > TAKEOFF.staleMs
