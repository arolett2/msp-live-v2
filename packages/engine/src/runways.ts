// Which runway an aircraft is using, and which runways are in use. Ports js/runways.js without its drawing.
import { NM_M, runwayOffset } from '@msp-live/model'
import type { Field, LatLon, Ms, RunwayEnd, RunwayInUse } from '@msp-live/model'

export const RUNWAY = {
  trackDeg: 20, alignedM: 1000, widestM: 6000, pastThresholdM: 600, farNm: 25,
  inUseNm: 12, inUseBelowFt: 4500, inUseMs: 20 * 60_000,
} as const

// Tighter than a take-off needs: on the pavement itself, and pointing along it.
const UNDER = { trackDeg: 25, halfWidthM: 45, beyondEndM: 100 } as const

export interface LinedUp { end: RunwayEnd; alongM: number; acrossM: number; aligned: boolean }
// The runway an aircraft in the air is flying toward: lined up with it, else the nearest that points its way.
export const runwayAhead = (field: Field, ends: RunwayEnd[], at: LatLon, trackDeg: number): LinedUp | undefined => {
  let best: LinedUp | undefined
  for (const end of ends) {
    const { alongM, acrossM, offHeadingDeg = 0 } = runwayOffset(field, end, at, trackDeg)
    if (offHeadingDeg > RUNWAY.trackDeg || alongM > RUNWAY.pastThresholdM || alongM < -RUNWAY.farNm * NM_M) continue
    const aligned = acrossM <= RUNWAY.alignedM
    if (!best || (aligned && !best.aligned) || (aligned === best.aligned && acrossM < best.acrossM)) best = { end, alongM, acrossM, aligned }
  }
  return best && (best.aligned || best.acrossM < RUNWAY.widestM) ? best : undefined
}
// The runway an aircraft on the ground is on, touching down or rolling out.
export const runwayUnder = (field: Field, ends: RunwayEnd[], at: LatLon, trackDeg: number): string | undefined =>
  ends.find((end) => {
    const { alongM, acrossM, offHeadingDeg = 0 } = runwayOffset(field, end, at, trackDeg)
    return offHeadingDeg < UNDER.trackDeg && acrossM < UNDER.halfWidthM && alongM > -UNDER.beyondEndM && alongM < end.lengthM + UNDER.beyondEndM
  })?.name
export const toThresholdM = (field: Field, end: RunwayEnd, at: LatLon): number => -runwayOffset(field, end, at).alongM // negative once past it

// Evidence comes from arrivals lined up within the limits above and from recorded landings.
export interface RunwaysInUse {
  note(end: string, t: Ms): void
  at(now: Ms): RunwayInUse[]           // sorted by name, numbers in number order
}
export const createRunwaysInUse = (from: RunwayInUse[] = []): RunwaysInUse => {
  const last = new Map(from.map(({ name, lastEvidenceAt }) => [name, lastEvidenceAt]))
  return {
    note(end, t) { last.set(end, Math.max(t, last.get(end) ?? t)) },
    at: (now) => [...last].filter(([, t]) => now - t < RUNWAY.inUseMs)
      .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
      .map(([name, lastEvidenceAt]) => ({ name, lastEvidenceAt, basis: 'inferred' })),
  }
}
