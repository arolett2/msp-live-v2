// Runway geometry for drawing only: which runway an aircraft uses is the server's answer.
import type { Field, LatLon, RunwayEnd, RunwayOffset } from '@msp-live/model'
import { runwayOffset } from '@msp-live/model'

/** The end being approached, for drawing the glide and flare: within 20 degrees and 120 m of the centreline, from
 * 1,500 m before the threshold to 300 m before the far end. */
export function approachEnd(field: Field, ends: readonly RunwayEnd[], at: LatLon, trackDeg: number): { end: RunwayEnd; offset: RunwayOffset } | undefined {
  let best: { end: RunwayEnd; offset: RunwayOffset } | undefined
  for (const end of ends) {
    const offset = runwayOffset(field, end, at, trackDeg)
    if (offset.offHeadingDeg! > 20 || offset.acrossM > 120 || offset.alongM < -1500 || offset.alongM > end.lengthM - 300) continue
    if (!best || offset.acrossM < best.offset.acrossM) best = { end, offset }
  }
  return best
}
