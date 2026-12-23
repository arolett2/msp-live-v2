// Which altitude means what. All results are in feet.
import { FT_M } from './geometry.ts'
import type { AcceptedPosition, AirportPack } from '../../../spec/contracts.ts'

export const STANDARD_HPA = 1013.25
export const FT_PER_HPA = 27.3
export const TRANSITION_FT = 18000     // from here up the pressure altitude is the right one to show

// Pressure altitude corrected for the day; the input itself at or above TRANSITION_FT.
export const correctedAltitudeFt = (altBaroFt: number, qnhHpa: number): number =>
  altBaroFt >= TRANSITION_FT ? altBaroFt : altBaroFt + (qnhHpa - STANDARD_HPA) * FT_PER_HPA

// Height above the field for the RULES: altBaroFt, else altGeomHaeFt, less elevationMslFt. Never altCorrectedFt, so the
// weather cannot change a status. The old rules did not convert geometric height; their numbers were tuned that way.
export const ruleHeightFt = (position: Pick<AcceptedPosition, 'altBaroFt' | 'altGeomHaeFt'>, pack: Pick<AirportPack, 'elevationMslFt'>): number | undefined => {
  const altitudeFt = position.altBaroFt ?? position.altGeomHaeFt
  return altitudeFt === undefined ? undefined : altitudeFt - pack.elevationMslFt
}

// Height above the field for DRAWING, in metres: geometric less the pack's ellipsoid height, else barometric less its
// elevation (P-C01).
export const drawnHeightM = (position: Pick<AcceptedPosition, 'altBaroFt' | 'altGeomHaeFt'>, pack: Pick<AirportPack, 'elevationMslFt' | 'ellipsoidHeightM'>): number | undefined =>
  position.altGeomHaeFt !== undefined ? position.altGeomHaeFt * FT_M - pack.ellipsoidHeightM
    : position.altBaroFt !== undefined ? (position.altBaroFt - pack.elevationMslFt) * FT_M
    : undefined
