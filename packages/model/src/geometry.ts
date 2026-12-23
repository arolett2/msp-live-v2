// A flat map around one airport. Every distance uses the cosine of the airport's own latitude, as the old rules did,
// so their numbers keep their meaning. Good to about 100 nm; not for anything farther.
import { notBuilt } from './not-built.ts'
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
export const createField = (center: LatLon): Field => notBuilt('createField')

export const latLon = ([lon, lat]: LonLat): LatLon => ({ lat, lon })

// The smaller angle between two directions, 0 to 180.
export const angleBetweenDeg = (a: number, b: number): number => notBuilt('angleBetweenDeg')

// Where a point is seen from one runway end, looking along the runway.
export interface RunwayOffset {
  alongM: number                       // past the threshold; negative before it
  acrossM: number                      // distance from the centreline, never negative
  offHeadingDeg?: number               // 0 to 180; absent when no direction was given
}
export const runwayOffset = (field: Field, end: RunwayEnd, at: LatLon, directionDeg?: number): RunwayOffset => notBuilt('runwayOffset')

export const distanceToLineM = (field: Field, at: LatLon, line: LonLat[]): number => notBuilt('distanceToLineM')
