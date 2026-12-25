// Where each aircraft has been. Kept here and not in the layer, so a layer can be swapped without losing a trail.
import type { AircraftId, AirportPack, Flight, FlightDetail, Ms } from '@msp-live/model'
import { FT_M, M_PER_DEG, drawnHeightM } from '@msp-live/model'
import type { Traffic } from './store.ts'

type Seen = FlightDetail['track'][number]
export interface TrailPoint { readonly t: Ms; readonly lat: number; readonly lon: number; readonly heightM: number; readonly onSurface: boolean }
export const TRAIL_MS = { live: 8 * 60_000, replay: 15 * 60_000 } as const
const MOVED_M = { surface: 8, air: 60 }, TOUCH_MS = 10_000

/** One point for each report that moved 60 m, or 8 m on the ground. Points older than TRAIL_MS go; an aircraft that is
 * no longer in the traffic loses its trail. After a seek, a trail holds what the replayed 2 minutes gave it. */
export interface Trails {
  add(traffic: Traffic): void
  /** The aircraft somebody looks at keeps 15 minutes, and what the server saw before this page did is put in its place. */
  lookAt(detail: Pick<FlightDetail, 'flight' | 'track'> | undefined): void
  reset(): void                        // whenever motion.reset() is called
  /** A list is replaced when it changes, and never changed itself. */
  readonly points: ReadonlyMap<AircraftId, readonly TrailPoint[]>
}

export function createTrails(pack: Pick<AirportPack, 'elevationMslFt' | 'ellipsoidHeightM'>): Trails {
  const points = new Map<AircraftId, readonly TrailPoint[]>(), fromServer = new WeakSet<TrailPoint>()
  let lookedAt: AircraftId | undefined

  function pointOf({ position }: Flight, last: TrailPoint | undefined): TrailPoint {
    const { observedAt, lat, lon, ground } = position, onSurface = ground === 'ground'
    // Without an altitude it is taken to be where it was.
    const heightM = onSurface ? 0 : Math.max(0, drawnHeightM(position, pack) ?? last?.heightM ?? 0)
    return { t: observedAt, lat, lon, heightM, onSurface }
  }
  const hasMoved = (last: TrailPoint | undefined, next: TrailPoint): boolean =>
    !last || (next.t > last.t && metresBetween(last, next) > (next.onSurface ? MOVED_M.surface : MOVED_M.air))
  return {
    points,
    reset() { points.clear() },
    lookAt(detail) {
      lookedAt = detail?.flight.aircraftId
      if (!detail) return
      const { flight: { aircraftId, position }, track } = detail, drawn = points.get(aircraftId) ?? [], own = new Map(drawn.flatMap((point) => fromServer.has(point) ? [] : [[point.t, point]]))
      // The server does not say by which altimeter a height is. A report that both have gives the height of the field on it,
      // for the reports up to the next one that both have.
      const zeroOf = ({ t, altFt }: Seen): number | undefined => { const point = own.get(t); return point && point.heightM > 0 && altFt !== undefined ? altFt * FT_M - point.heightM : undefined }
      // On the ground that height is known by the day's pressure. Without it, the last report before a landing or the first
      // after a take-off is about as high as the field, and without that either the standard pressure is taken for the day's.
      const touch = track.find(({ t, altFt }, i) => altFt !== undefined && [track[i - 1], track[i + 1]].some((next) => next && next.altFt === undefined && Math.abs(next.t - t) <= TOUCH_MS))
      const { altBaroFt, altCorrectedFt } = position, fieldFt = altBaroFt !== undefined && altCorrectedFt !== undefined ? pack.elevationMslFt + altBaroFt - altCorrectedFt : touch?.altFt
      const first = track.find((report) => zeroOf(report) !== undefined), firstM = first && zeroOf(first)
      // On a cold or a warm day two altimeters differ the more the higher it is, so before the first report in common the
      // one height goes over into the other.
      const earlyM = (altFt: number): number => {
        if (first?.altFt === undefined || firstM === undefined) return (fieldFt ?? pack.elevationMslFt) * FT_M
        if (fieldFt === undefined || first.altFt <= fieldFt) return firstM
        return fieldFt * FT_M + (firstM - fieldFt * FT_M) * Math.min(1, Math.max(0, (altFt - fieldFt) / (first.altFt - fieldFt)))
      }
      const begin = track[0]?.t ?? Infinity, end = track.at(-1)?.t ?? -Infinity, before = drawn.filter(({ t }) => t < begin), times = new Set(track.map(({ t }) => t))
      const missing = [...own.values()].filter(({ t }) => t > begin && t < end && !times.has(t)) // without an altitude, so the server left it out
      let last = before.at(-1), zeroM: number | undefined
      const seen = [...track, ...missing.map(({ t, lat, lon }): Seen => ({ t, lat, lon }))].sort((a, b) => a.t - b.t).flatMap((report) => {
        const { t, lat, lon, altFt } = report, mine = own.get(t)
        zeroM = zeroOf(report) ?? zeroM
        const point = mine ?? { t, lat, lon, heightM: altFt === undefined ? 0 : Math.max(0, altFt * FT_M - (zeroM ?? earlyM(altFt))), onSurface: altFt === undefined }
        if (!mine) fromServer.add(point)
        return hasMoved(last, point) ? [last = point] : []
      })
      points.set(aircraftId, [...before, ...seen, ...drawn.filter(({ t }) => t >= begin && t > (last?.t ?? begin))])
    },
    add({ kind, at, flights }) {
      for (const id of points.keys()) if (!flights.has(id)) points.delete(id)
      for (const [id, flight] of flights) {
        const known = points.get(id) ?? [], last = known.at(-1), next = pointOf(flight, last), oldest = at - TRAIL_MS[id === lookedAt ? 'replay' : kind]
        const isNew = hasMoved(last, next)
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
