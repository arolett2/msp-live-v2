// Line-up, roll, lift-off, rejected take-off. Ports js/takeoffrule.js and the state kept in js/takeofftrack.js.
import { notBuilt } from '@msp-live/model'
import type { Field, LatLon, Ms, RunwayEnd, TakeoffState } from '@msp-live/model'

export const TAKEOFF = {
  alignDeg: 15, crossDeg: 25, halfWidthM: 60, lineupKt: 30, lineupFraction: 0.4, accelerationKt: 2,
  liftFt: 60, liftFpm: 500, rejectFromKt: 50, rejectDropKt: 15, staleMs: 20_000, nearNm: 6, flewForgetMs: 180_000,
} as const

// Has it climbed away from the height it had on the runway?
export const climbSeen = (runwayAltFt: number | undefined, altFt: number | undefined, rateFpm: number | undefined): boolean => notBuilt('climbSeen')

export interface OnPavement { end: string; alongM: number; acrossM: number; offHeadingDeg: number; lengthM: number }
// The end it is best aligned with, among the runways whose pavement it is on.
export const pavementAt = (field: Field, ends: RunwayEnd[], at: LatLon, headingDeg: number | undefined): OnPavement | undefined => notBuilt('pavementAt')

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
  peakKt: number
  runwayAltFt?: number                 // reported after the ground flag cleared, still on the runway
  flew: boolean
}
export const startTakeoff = (): TakeoffTrack => notBuilt('startTakeoff')
export const stepTakeoff = (track: TakeoffTrack, sample: TakeoffSample): TakeoffTrack => notBuilt('stepTakeoff') // changes `track`
export const takeoffIsStale = (track: TakeoffTrack, now: Ms): boolean => notBuilt('takeoffIsStale')
