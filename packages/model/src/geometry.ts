// A flat map around one airport. Every distance uses the cosine of the airport's own latitude, as the old rules did,
// so their numbers keep their meaning. Good to about 100 nm; not for anything farther.
import type { LonLat, RunwayEnd } from '../../../spec/contracts.ts'

export const FT_M = 0.3048
export const KT_MS = 0.514444
export const NM_M = 1852
export const M_PER_DEG = 111320        // metres; the nautical-mile functions use 60 nm per degree, as the old rules do

export interface LatLon { lat: number; lon: number }
export interface XY { x: number; y: number } // metres east and north of the airport's centre

export interface Field {
  center: LatLon
  nmBetween(a: LatLon, b: LatLon): number
  nmFromCenter(p: LatLon): number
  bearingDeg(from: LatLon, to: LatLon): number // true, 0 to 360
  toXY(p: LatLon): XY
  toLatLon(p: XY): LatLon
  offset(from: LatLon, bearingDeg: number, metres: number): LatLon
}

const RAD = Math.PI / 180
// Only ever needed beside the 180th meridian, so everywhere else the plain difference is kept exactly.
const lonStep = (to: number, from: number): number => {
  const d = to - from
  return d > 180 ? d - 360 : d < -180 ? d + 360 : d
}

export const createField = (center: LatLon): Field => {
  const cos = Math.cos(center.lat * RAD)
  const east = (a: LatLon, b: LatLon) => lonStep(b.lon, a.lon) * cos // in degrees of latitude
  const nmBetween = (a: LatLon, b: LatLon) => Math.hypot((b.lat - a.lat) * 60, east(a, b) * 60)
  const toLatLon = ({ x, y }: XY): LatLon =>
    ({ lat: center.lat + y / M_PER_DEG, lon: lonStep(center.lon + x / (M_PER_DEG * cos), 0) })
  const toXY = (p: LatLon): XY => ({ x: east(center, p) * M_PER_DEG, y: (p.lat - center.lat) * M_PER_DEG })
  return {
    center, nmBetween, toXY, toLatLon,
    nmFromCenter: (p) => nmBetween(center, p),
    bearingDeg: (from, to) => (Math.atan2(east(from, to), to.lat - from.lat) / RAD + 360) % 360,
    offset: (from, bearingDeg, metres) => {
      const { x, y } = toXY(from), t = bearingDeg * RAD
      return toLatLon({ x: x + metres * Math.sin(t), y: y + metres * Math.cos(t) })
    },
  }
}

export const latLon = ([lon, lat]: LonLat): LatLon => ({ lat, lon })

// The smaller angle between two directions, 0 to 180.
export const angleBetweenDeg = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

// Where a point is seen from one runway end, looking along the runway.
export interface RunwayOffset {
  alongM: number                       // past the threshold; negative before it
  acrossM: number                      // distance from the centreline, never negative
  offHeadingDeg?: number               // 0 to 180; absent when no direction was given
}
export const runwayOffset = (field: Field, end: RunwayEnd, at: LatLon, directionDeg?: number): RunwayOffset => {
  const a = field.toXY(at), t = field.toXY(latLon(end.threshold)), dx = a.x - t.x, dy = a.y - t.y
  const ux = Math.sin(end.trueBearingDeg * RAD), uy = Math.cos(end.trueBearingDeg * RAD)
  return {
    alongM: dx * ux + dy * uy, acrossM: Math.abs(dx * uy - dy * ux),
    ...(directionDeg === undefined ? {} : { offHeadingDeg: angleBetweenDeg(directionDeg, end.trueBearingDeg) }),
  }
}

// To the nearest point of the line, corners and ends included. A line without points is infinitely far away.
export const distanceToLineM = (field: Field, at: LatLon, line: LonLat[]): number => {
  const p = field.toXY(at), points = line.map((c) => field.toXY(latLon(c)))
  let best = Infinity
  points.forEach((b, i) => {
    const a = points[i - 1] ?? b, dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy
    const f = squared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared))
    best = Math.min(best, Math.hypot(p.x - a.x - f * dx, p.y - a.y - f * dy))
  })
  return best
}
