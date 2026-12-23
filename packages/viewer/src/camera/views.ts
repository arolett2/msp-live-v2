// The view buttons, Follow and Fly to.
import type { AircraftId, AirportPack, Flight, LonLat } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export type View =
  | { name: string; kind: 'look'; target: LonLat; headingDeg: number; pitchDeg: number; rangeM: number }
  | { name: string; kind: 'final'; runway: string; from: LonLat; heightM: number; headingDeg: number; pitchDeg: number }
  | { name: 'Close-up'; kind: 'close-up' }

/** Button and key order: the pack's views, Close-up, then 'Rwy <name>' for each end, sorted. */
export function viewsOf(pack: AirportPack): View[] { return notBuilt('viewsOf') }
/** The next surface aircraft for Close-up: moving ones first, vehicles last, within 3 nm. */
export function nextCloseUp(flights: Iterable<Flight>, pack: AirportPack, selected: AircraftId | undefined): AircraftId | undefined { return notBuilt('nextCloseUp') }
/** The "Back to" chip: beyond 30 km or above 15 km, unless following or in a view that is itself that far out. */
export function isFarAway(distanceM: number, heightM: number, active: View | undefined, following: boolean): boolean { return notBuilt('isFarAway') }
