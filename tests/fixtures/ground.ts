// Aircraft on the airport's surface for the ground map (GND-1 to GND-3, RES-2), placed in the map's own metres: east and
// south of the airport's centre. All invented. Also what the tests read from /ground.html.
import type { AircraftId, AirportPack, Flight, LatLon, LivePicture, Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { accepted, engineSays, named } from './resolving.ts'
import { kmsp } from './page.ts'
import type { Viewer, ViewerOptions } from './page.ts'

const M_PER_DEG = 111_320
const across = (pack: AirportPack): number => M_PER_DEG * Math.cos((pack.center.lat * Math.PI) / 180)
export const placeAt = (xM: number, yM: number, pack = kmsp()): LatLon => ({ lat: pack.center.lat - yM / M_PER_DEG, lon: pack.center.lon + xM / across(pack) })
export const metresAt = ({ lat, lon }: LatLon, pack = kmsp()): [xM: number, yM: number] => [(lon - pack.center.lon) * across(pack), (pack.center.lat - lat) * M_PER_DEG]

// Names and answers for these places are those of the old app's locate() on the same geometry; each keeps its answer when it is
// moved by 8 m, so rounding cannot decide it.
export const SPOTS = {
  gate: { xM: -620, yM: 1300, name: 'Gate H1' }, twoGates: { xM: -280, yM: 900, name: 'Gate H14 or H13' }, taxiway: { xM: 1110, yM: 810, name: 'Taxiway A' },
  runway: { xM: 1220, yM: 950, name: 'Runway 12R/30L' }, otherRunway: { xM: -1560, yM: -260, name: 'Runway 17/35' }, airfield: { xM: 1840, yM: -1070, name: 'Airfield' },
} as const

// A report from the surface. A speed that is left out is unknown, not 0.
export const onSurface = (now: Ms, aircraftId: AircraftId, [xM, yM]: readonly [number, number], more: Partial<PositionReport> = {}): PositionReport =>
  ({ aircraftId, observedAt: now, ...placeAt(xM, yM), ground: 'ground', method: 'adsb', category: 'A3', ...more })

// ---------------------------------------------------------------- for the rules alone

export interface SurfaceFlight { xM?: number; yM?: number; ageMs?: number; callsign?: string; registration?: string; typeCode?: string; groundSpeedKt?: number; ground?: 'air' | 'ground' | 'unknown'; vehicle?: boolean }
export const surfaceFlight = (aircraftId: AircraftId, now: Ms, { xM = 0, yM = 0, ageMs = 0, callsign, registration, typeCode, groundSpeedKt, ground = 'ground', vehicle = false }: SurfaceFlight = {}): Flight => {
  const { groundSpeedKt: _, ...position } = accepted(now - ageMs, placeAt(xM, yM), { ground })
  const said = (value: string) => ({ value, basis: 'reported' as const, source: 'sample-feed', asOf: now })
  return {
    aircraftId, kind: vehicle ? 'vehicle' : 'jet', position: { ...position, ...(groundSpeedKt === undefined ? {} : { groundSpeedKt }) }, held: false, ...named(callsign, now),
    ...(registration === undefined ? {} : { registration: said(registration) }), ...(typeCode === undefined ? {} : { typeCode: said(typeCode) }), category: said(vehicle ? 'C2' : 'A3'),
    ...engineSays(vehicle ? 'vehicle' : ground === 'air' ? 'passing' : 'ground', vehicle ? 'vehicle' : ground === 'air' ? 'level' : 'taxiing', now),
    route: { state: 'unknown', reason: 'source-off' }, schedule: { state: 'unknown', reason: 'source-off' }, gate: { state: 'unknown', reason: 'source-off' }, conflicts: [],
  }
}
export const pictureOf = (now: Ms, flights: Flight[], more: Partial<LivePicture> = {}): LivePicture => ({
  apiVersion: 1, airport: 'kmsp', mode: 'live', serverNow: now, epoch: 'e1', seq: 1, flights: new Map(flights.map((flight) => [flight.aircraftId, flight])),
  counts: { arriving: 0, departing: 0, ground: flights.length, passing: 0, vehicle: 0 }, runwaysInUse: [], positions: { ok: true, lastOkAt: now }, sources: [], ...more,
})

// ---------------------------------------------------------------- the page

export const GROUND: ViewerOptions = { path: '/ground.html', keepWelcome: true } // it has no first-run card

export interface Marker { id: string; stale: boolean; pressed: boolean; xM: number; yM: number; heading: string | undefined; drawnOffPx: number; width: number }
export interface GroundSeen {
  state: string | undefined; reason: string | undefined; status: string; clock: string
  markers: Marker[]
  list: { id: string; text: string; pressed: boolean; stale: boolean }[]
  trails: Record<string, number>
  detail: Record<string, string>; detailText: string; follow: string | undefined
  sort: string[]; note: string | undefined
}
// Everything the page says about aircraft, in one look.
export const groundSeen = ({ page }: Pick<Viewer, 'page'>): Promise<GroundSeen> => page.evaluate(() => {
  const clean = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
  const flag = (value: string | undefined) => value !== undefined && value !== 'false'
  const status = document.querySelector<HTMLElement>('#status'), chart = document.querySelector<SVGSVGElement>('#chart'), note = document.querySelector('#sizeNote')
  const matrix = chart?.getScreenCTM()
  return {
    state: status?.dataset['state'], reason: status?.dataset['reason'] || undefined, status: clean(status), clock: clean(document.querySelector('#clock')),
    markers: [...document.querySelectorAll<SVGGElement>('#markers g[data-id]')].map((g) => {
      const xM = Number(g.dataset['x'] ?? NaN), yM = Number(g.dataset['y'] ?? NaN), box = g.getBoundingClientRect()
      const at = matrix ? new DOMPoint(xM, yM).matrixTransform(matrix) : { x: NaN, y: NaN }
      const off = Math.hypot(Math.max(box.left - at.x, 0, at.x - box.right), Math.max(box.top - at.y, 0, at.y - box.bottom)) // of its place from what is drawn
      return { id: g.dataset['id'] ?? '', stale: flag(g.dataset['stale']), pressed: g.getAttribute('aria-pressed') === 'true', xM, yM, heading: g.dataset['heading'] || undefined, drawnOffPx: off, width: box.width }
    }),
    list: all('#planes button[data-id]').map((b) => ({ id: b.dataset['id'] ?? '', text: clean(b), pressed: b.getAttribute('aria-pressed') === 'true', stale: flag(b.dataset['stale']) })),
    trails: Object.fromEntries([...document.querySelectorAll<SVGElement>('#markers polyline[data-trail]')].map((line) => [line.dataset['trail'], Number(line.dataset['points'])])),
    detail: Object.fromEntries(all('#detail [data-field]').map((el) => [el.dataset['field'], clean(el)])), detailText: clean(document.querySelector('#detail')),
    follow: document.querySelector('#detail a.follow')?.getAttribute('href') ?? undefined,
    sort: all('.ground-sort button[aria-pressed="true"]').map((b) => b.dataset['sort'] ?? ''), note: note && !note.closest('[hidden]') && note.checkVisibility() ? clean(note) : undefined,
  }
})
export const listed = (seen: GroundSeen): string[] => seen.list.map(({ id }) => id)
export const chosen = (seen: GroundSeen): string[] => seen.list.filter(({ pressed }) => pressed).map(({ id }) => id)

// What one feature of the airport covers on the drawing, in metres of the chart: 'runway 04/22' → [left, top, right, bottom].
// Several elements may draw one feature. `parts`: elements, or for a path its pieces.
export const drawnBase = (page: Page): Promise<Record<string, { box: [number, number, number, number]; parts: number }>> => page.evaluate(() => {
  const chart = document.querySelector<SVGSVGElement>('#chart'), back = chart?.getScreenCTM()?.inverse()
  const found: Record<string, { box: [number, number, number, number]; parts: number }> = {}
  for (const el of document.querySelectorAll<SVGGraphicsElement>('#base [data-feature]')) {
    const matrix = el.getScreenCTM()
    if (!back || !matrix || !el.checkVisibility()) continue
    const { x, y, width, height } = el.getBBox()
    const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix).matrixTransform(back))
    const key = `${el.dataset['feature']} ${el.dataset['ref'] ?? ''}`, old = found[key]
    const xs = [...corners.map((p) => p.x), ...(old ? [old.box[0], old.box[2]] : [])], ys = [...corners.map((p) => p.y), ...(old ? [old.box[1], old.box[3]] : [])]
    found[key] = { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], parts: (old?.parts ?? 0) + Math.max(1, (el.getAttribute('d')?.match(/m/gi) ?? []).length) }
  }
  return found
})
