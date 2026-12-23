// Where each aircraft has been. Kept here and not in the layer, so a layer can be swapped without losing a trail.
import type { AircraftId, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'
import type { Traffic } from './store.ts'

export interface TrailPoint { readonly t: Ms; readonly lat: number; readonly lon: number; readonly heightM: number; readonly onSurface: boolean }
export const TRAIL_MS = { live: 8 * 60_000, replay: 15 * 60_000 } as const

/** One point for each report that moved 60 m, or 8 m on the ground. Points older than TRAIL_MS go; an aircraft that is
 * no longer in the traffic loses its trail. After a seek, a trail holds what the replayed 2 minutes gave it. */
export interface Trails {
  add(traffic: Traffic): void
  reset(): void                        // whenever motion.reset() is called
  readonly points: ReadonlyMap<AircraftId, readonly TrailPoint[]>
}
export function createTrails(): Trails { return notBuilt('createTrails') }
