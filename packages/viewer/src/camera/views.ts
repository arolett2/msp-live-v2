// The view buttons, and when the way back is offered. move.ts moves the camera.
import type { AircraftId, AirportPack, Flight, LonLat } from '@msp-live/model'
import { createField, latLon } from '@msp-live/model'

export type View =
  | { name: string; kind: 'look'; target: LonLat; headingDeg: number; pitchDeg: number; rangeM: number }
  | { name: string; kind: 'final'; runway: string; from: LonLat; heightM: number; headingDeg: number; pitchDeg: number }
  | { name: 'Close-up'; kind: 'close-up' }

/** Short final: how far before the threshold, and how high. */
const FINAL = { beforeM: 950, heightM: 150, pitchDeg: -9 }
const CLOSE_UP_NM = 3
const FAR = { distanceM: 30_000, heightM: 15_000 }

/** Button and key order: the pack's views, Close-up, then 'Rwy <name>' for each end, sorted. */
export function viewsOf(pack: AirportPack): View[] {
  const field = createField(pack.center)
  const finals = pack.runwayEnds.map(({ name, threshold, trueBearingDeg }): View => {
    const { lat, lon } = field.offset(latLon(threshold), trueBearingDeg + 180, FINAL.beforeM)
    return { name: `Rwy ${name}`, kind: 'final', runway: name, from: [lon, lat], heightM: FINAL.heightM, headingDeg: trueBearingDeg, pitchDeg: FINAL.pitchDeg }
  })
  return [
    ...pack.views.map((view): View => ({ ...view, kind: 'look' })), { name: 'Close-up', kind: 'close-up' },
    ...finals.sort((a, b) => a.name.localeCompare(b.name)),
  ]
}

/** The next surface aircraft for Close-up: moving ones first, vehicles last, within 3 nm. */
export function nextCloseUp(flights: Iterable<Flight>, pack: AirportPack, selected: AircraftId | undefined): AircraftId | undefined {
  const { nmFromCenter } = createField(pack.center), speed = ({ position }: Flight): number => position.groundSpeedKt ?? 0
  const near = [...flights].filter(({ position }) => position.ground === 'ground' && nmFromCenter(position) < CLOSE_UP_NM)
    .sort((a, b) => Number(a.kind === 'vehicle') - Number(b.kind === 'vehicle') || speed(b) - speed(a))
  return near[(near.findIndex(({ aircraftId }) => aircraftId === selected) + 1) % near.length]?.aircraftId
}

/** The "Back to" chip: beyond 30 km or above 15 km, unless following or in a view that is itself that far out. */
export function isFarAway(distanceM: number, heightM: number, active: View | undefined, following: boolean): boolean {
  const isFar = (level: number, up: number): boolean => level > FAR.distanceM || up > FAR.heightM
  if (following || !isFar(distanceM, heightM)) return false
  if (active?.kind !== 'look') return true
  const pitch = (active.pitchDeg * Math.PI) / 180
  return !isFar(active.rangeM * Math.cos(pitch), active.rangeM * Math.sin(-pitch))
}
