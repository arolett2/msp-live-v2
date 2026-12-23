// The one aircraft an arrival camera is filming keeps flying through a gap in its reports, for up to 45 s. Always
// labelled as an estimate, never listed or counted.
import type { Field, LatLon, RunwayEnd } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface CoastStart {
  at: LatLon; heightM: number          // the last report, not the drawn place
  onSurface: boolean
  groundSpeedKt: number; trackDeg: number; verticalMps: number
}
export interface CoastPlan { end: RunwayEnd; touchdownAfterS: number; readonly start: CoastStart }
export interface CoastPose {
  lat: number; lon: number; heightM: number
  onSurface: boolean; groundSpeedKt: number; verticalMps: number
}

/** Undefined when it is neither lined up (within 20 degrees and 1,000 m) nor rolling out on this runway. */
export function planCoast(field: Field, start: CoastStart, end: RunwayEnd): CoastPlan | undefined { return notBuilt('planCoast') }
/** `sinceReportS` counts from the report; `sincePredictionS` from where normal prediction ended (it moves onto the
 * centreline over 15 s from there). */
export function coastAt(field: Field, plan: CoastPlan, sinceReportS: number, sincePredictionS: number): CoastPose { return notBuilt('coastAt') }
