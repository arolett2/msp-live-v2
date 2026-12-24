// Where each aircraft has been. Kept here and not in the layer, so a layer can be swapped without losing a trail.
import type { AircraftId, AirportPack, Flight, Ms } from '@msp-live/model'
import { M_PER_DEG, drawnHeightM } from '@msp-live/model'
import type { Traffic } from './store.ts'

export interface TrailPoint { readonly t: Ms; readonly lat: number; readonly lon: number; readonly heightM: number; readonly onSurface: boolean }
export const TRAIL_MS = { live: 8 * 60_000, replay: 15 * 60_000 } as const
const MOVED_M = { surface: 8, air: 60 }

/** One point for each report that moved 60 m, or 8 m on the ground. Points older than TRAIL_MS go; an aircraft that is
 * no longer in the traffic loses its trail. After a seek, a trail holds what the replayed 2 minutes gave it. */
export interface Trails {
  add(traffic: Traffic): void
  reset(): void                        // whenever motion.reset() is called
  /** A list is replaced when it changes, and never changed itself. */
  readonly points: ReadonlyMap<AircraftId, readonly TrailPoint[]>
}

export function createTrails(pack: Pick<AirportPack, 'elevationMslFt' | 'ellipsoidHeightM'>): Trails {
  const points = new Map<AircraftId, readonly TrailPoint[]>()

  function pointOf({ position }: Flight, last: TrailPoint | undefined): TrailPoint {
    const { observedAt, lat, lon, ground } = position, onSurface = ground === 'ground'
    // Without an altitude it is taken to be where it was.
    const heightM = onSurface ? 0 : Math.max(0, drawnHeightM(position, pack) ?? last?.heightM ?? 0)
    return { t: observedAt, lat, lon, heightM, onSurface }
  }
  return {
    points,
    reset() { points.clear() },
    add({ kind, at, flights }) {
      const oldest = at - TRAIL_MS[kind]
      for (const id of points.keys()) if (!flights.has(id)) points.delete(id)
      for (const [id, flight] of flights) {
        const known = points.get(id) ?? [], last = known.at(-1), next = pointOf(flight, last)
        const isNew = !last || (next.t > last.t && metresBetween(last, next) > (next.onSurface ? MOVED_M.surface : MOVED_M.air))
        const all = isNew ? [...known, next] : known, from = all.findIndex(({ t }) => t >= oldest)
        if (from < 0) points.delete(id)
        else if (isNew || from > 0) points.set(id, from > 0 ? all.slice(from) : all)
      }
    },
  }
}

function metresBetween(a: TrailPoint, b: TrailPoint): number {
  const north = (b.lat - a.lat) * M_PER_DEG, east = (((b.lon - a.lon + 540) % 360) - 180) * M_PER_DEG * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(north, east, b.heightM - a.heightM)
}
