// Runway geometry for drawing only: which runway an aircraft uses is the server's answer.
import type { Field, LatLon, RunwayEnd, RunwayOffset } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

/** The end being approached, for drawing the glide and flare: within 20 degrees and 120 m of the centreline, from
 * 1,500 m before the threshold to 300 m before the far end. */
export function approachEnd(field: Field, ends: readonly RunwayEnd[], at: LatLon, trackDeg: number): { end: RunwayEnd; offset: RunwayOffset } | undefined {
  return notBuilt('approachEnd')
}
