// The one aircraft an arrival camera is filming keeps flying through a gap in its reports, for up to 45 s. Always
// labelled as an estimate, never listed or counted.
import type { Field, LatLon, RunwayEnd } from '@msp-live/model'
import { KT_MS, latLon, runwayOffset } from '@msp-live/model'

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

const DEG = Math.PI / 180
const BRAKING_MPS2 = 2.2, SLOWEST_MPS = 8

/** Undefined when it is neither lined up (within 20 degrees and 1,000 m) nor rolling out on this runway. */
export function planCoast(field: Field, start: CoastStart, end: RunwayEnd): CoastPlan | undefined {
  if (start.groundSpeedKt < 30) return undefined
  const { alongM, acrossM, offHeadingDeg } = runwayOffset(field, end, start.at, start.trackDeg), speed = start.groundSpeedKt * KT_MS
  if (start.onSurface) {
    const rollingOut = offHeadingDeg! <= 25 && acrossM <= 45 && alongM >= -100 && alongM <= end.lengthM - 100
    return rollingOut ? { end, touchdownAfterS: 0, start } : undefined
  }
  if (offHeadingDeg! > 20 || acrossM > 1000 || alongM > end.lengthM - 900) return undefined
  // Down at its own angle, held to 2.5 to 3.5 degrees; not before 300 m past the threshold, nor within the next 2 s.
  const angle = Math.min(3.5, Math.max(2.5, Math.atan2(-start.verticalMps, speed) / DEG)) * DEG
  const touchdownM = Math.min(end.lengthM - 900, Math.max(300, alongM + 2 * speed, alongM + start.heightM / Math.tan(angle)))
  return { end, touchdownAfterS: (touchdownM - alongM) / speed, start }
}

/** `sinceReportS` counts from the report; `sincePredictionS` from where normal prediction ended (it moves onto the
 * centreline over 15 s from there). */
export function coastAt(field: Field, plan: CoastPlan, sinceReportS: number, sincePredictionS: number): CoastPose {
  const { end, start, touchdownAfterS } = plan, speed = start.groundSpeedKt * KT_MS
  const sin = Math.sin(end.trueBearingDeg * DEG), cos = Math.cos(end.trueBearingDeg * DEG)
  const threshold = field.toXY(latLon(end.threshold)), from = field.toXY(start.at), dx = from.x - threshold.x, dy = from.y - threshold.y
  const onSurface = sinceReportS >= touchdownAfterS
  let alongM = dx * sin + dy * cos + speed * Math.min(sinceReportS, touchdownAfterS), now = speed
  if (onSurface) {
    const rolledS = sinceReportS - touchdownAfterS, brakingS = Math.min(rolledS, Math.max(0, (speed - SLOWEST_MPS) / BRAKING_MPS2))
    alongM = Math.min(end.lengthM - 60, alongM + speed * brakingS - (BRAKING_MPS2 * brakingS * brakingS) / 2 + SLOWEST_MPS * (rolledS - brakingS))
    now = Math.max(SLOWEST_MPS, speed - BRAKING_MPS2 * rolledS)
  }
  const acrossM = (dx * cos - dy * sin) * Math.min(1, Math.max(0, 1 - sincePredictionS / 15)) // to the right
  return {
    ...field.toLatLon({ x: threshold.x + alongM * sin + acrossM * cos, y: threshold.y + alongM * cos - acrossM * sin }),
    heightM: onSurface ? 0 : start.heightM * (1 - sinceReportS / touchdownAfterS),
    onSurface, groundSpeedKt: now / KT_MS, verticalMps: onSurface ? 0 : -start.heightM / touchdownAfterS,
  }
}
