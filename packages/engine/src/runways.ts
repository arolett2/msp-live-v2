// Which runway an aircraft is using, and which runways are in use. Ports js/runways.js without its drawing.
import { notBuilt } from '@msp-live/model'
import type { Field, LatLon, Ms, RunwayEnd, RunwayInUse } from '@msp-live/model'

export const RUNWAY = {
  trackDeg: 20, alignedM: 1000, widestM: 6000, pastThresholdM: 600, farNm: 25,
  inUseNm: 12, inUseBelowFt: 4500, inUseMs: 20 * 60_000,
} as const

export interface LinedUp { end: RunwayEnd; alongM: number; acrossM: number; aligned: boolean }
export const runwayAhead = (field: Field, ends: RunwayEnd[], at: LatLon, trackDeg: number): LinedUp | undefined => notBuilt('runwayAhead') // old runwayFor
export const runwayUnder = (field: Field, ends: RunwayEnd[], at: LatLon, trackDeg: number): string | undefined => notBuilt('runwayUnder')
export const toThresholdM = (field: Field, end: RunwayEnd, at: LatLon): number => notBuilt('toThresholdM') // negative once past it

// Evidence comes from arrivals lined up within the limits above and from recorded landings.
export interface RunwaysInUse {
  note(end: string, t: Ms): void
  at(now: Ms): RunwayInUse[]           // sorted by name, numbers in number order
}
export const createRunwaysInUse = (from?: RunwayInUse[]): RunwaysInUse => notBuilt('createRunwaysInUse')
