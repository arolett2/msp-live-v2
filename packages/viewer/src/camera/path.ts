// The way from one view to another. Pure. A camera is told by what it looks at and from where: then turning about an
// aircraft, closing in on it and flying off to another one are all the same thing.
import type { LatLon } from '@msp-live/model'

export interface Shot {
  at: LatLon & { heightM: number }     // the point in the middle of the picture
  headingDeg: number; pitchDeg: number // of the look, as seen at that point
  rangeM: number
}

const mix = (a: number, b: number, share: number): number => a + (b - a) * share
/** From -180 to 180. */
const turn = (deg: number): number => ((((deg % 360) + 540) % 360) - 180)
const eased = (u: number): number => (u < 0.5 ? 4 * u ** 3 : 1 - (2 - 2 * u) ** 3 / 2)

/** Where the camera is after this share of the time. */
export function onTheWay(from: Shot, to: Shot, apartM: number, share: number): Shot {
  const k = eased(Math.min(1, Math.max(0, share))), larger = Math.max(from.rangeM, to.rangeM)
  // The distance changes by equal ratios, which looks even, and the point moves as much as the distance has: so the
  // camera flies straight, and what it goes to does not race across the picture when it is near.
  const closing = from.rangeM * (to.rangeM / from.rangeM) ** k
  const moved = Math.abs(to.rangeM - from.rangeM) < larger * 0.02 ? k : (from.rangeM - closing) / (from.rangeM - to.rangeM)
  // Between two close views far apart it rises, or the ground would be a blur.
  const rise = Math.max(0, apartM / 2 - larger) * 4 * k * (1 - k)
  return {
    at: {
      lat: mix(from.at.lat, to.at.lat, moved), heightM: mix(from.at.heightM, to.at.heightM, moved),
      lon: turn(from.at.lon + turn(to.at.lon - from.at.lon) * moved),
    },
    headingDeg: from.headingDeg + turn(to.headingDeg - from.headingDeg) * k, pitchDeg: mix(from.pitchDeg, to.pitchDeg, k), rangeM: closing + rise,
  }
}
