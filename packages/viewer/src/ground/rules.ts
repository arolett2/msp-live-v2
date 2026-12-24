// The ground map's rules. Pure. It shows nothing rather than something old or invented, and never turns a place or a stop
// into a clearance. Ports js/ground-data.mjs.
import type { AircraftId, AirportPack, Flight, LatLon, LivePicture, LonLat, Ms } from '@msp-live/model'
import { createField, distanceToLineM } from '@msp-live/model'
import { nameOf } from '../state/list.ts'

const STALE_MS = 20_000                // the whole picture is refused after this, and one aircraft fades
const GONE_MS = 60_000
const AHEAD_MS = 2000                  // clocks may differ by this much
const TRAIL_POINTS = 100, SAME_REPORT_MS = 100
const GATE_M = 75, GATE_TIE_M = 10, LINE_M = 45

export interface GroundAircraft {
  aircraftId: AircraftId; flight: Flight; label: string
  xM: number; yM: number               // from the airport's centre: east, and south (down the page)
  stale: boolean                       // over 20 s old
}
export type GroundFeed =
  | { ok: true; aircraft: GroundAircraft[] }
  | { ok: false; reason: 'simulated' | 'delayed' | 'future' | 'failing' | 'server-lost' }

/** A place on the drawing, in whole metres east and south of the airport's centre. */
export function chartPlace(pack: AirportPack): (at: LatLon) => { xM: number; yM: number } {
  const { toXY } = createField(pack.center)
  return (at) => { const { x, y } = toXY(at); return { xM: Math.round(x), yM: Math.round(-y) } }
}

/** Reported on the ground, inside the airport, no vehicles, at most 60 s old. Current ones first, then the fastest. */
export function groundFeed(picture: LivePicture, pack: AirportPack, now: Ms, lastMessageAt: Ms): GroundFeed {
  const { mode, positions: { ok, lastOkAt } } = picture, flights = [...picture.flights.values()], isAhead = (at: Ms): boolean => at - now > AHEAD_MS
  if (mode !== 'live') return { ok: false, reason: 'simulated' }
  if (now - lastMessageAt > STALE_MS) return { ok: false, reason: 'server-lost' }
  if ((lastOkAt !== undefined && isAhead(lastOkAt)) || flights.some(({ position }) => isAhead(position.observedAt))) return { ok: false, reason: 'future' }
  if (lastOkAt === undefined || now - lastOkAt > STALE_MS) return { ok: false, reason: ok ? 'delayed' : 'failing' }

  const { west, south, east, north } = pack.surfaceBounds, placeOf = chartPlace(pack)
  const aircraft = flights.flatMap((flight): GroundAircraft[] => {
    const { aircraftId, kind, position } = flight, { lat, lon, ground, observedAt } = position
    if (ground !== 'ground' || kind === 'vehicle' || now - observedAt > GONE_MS || lon < west || lon > east || lat < south || lat > north) return []
    return [{ aircraftId, flight, label: nameOf(flight), ...placeOf(position), stale: now - observedAt > STALE_MS }]
  })
  const speed = ({ flight }: GroundAircraft): number => flight.position.groundSpeedKt ?? -1
  return { ok: true, aircraft: aircraft.sort((a, b) => Number(a.stale) - Number(b.stale) || speed(b) - speed(a) || a.label.localeCompare(b.label)) }
}

/** 'Last known position' when stale; 'Speed unknown'; 'Stopped' at 0; 'Moving slowly' under 3 kt; 'Taxiing' under 30 kt;
 * else 'Moving on the ground'. */
export function groundStateWords({ stale, flight: { position: { groundSpeedKt: speed } } }: GroundAircraft): string {
  if (stale) return 'Last known position'
  if (speed === undefined) return 'Speed unknown'
  return speed === 0 ? 'Stopped' : speed < 3 ? 'Moving slowly' : speed < 30 ? 'Taxiing' : 'Moving on the ground'
}

export type GroundTrails = Map<AircraftId, { callsign?: string; points: { t: Ms; xM: number; yM: number }[] }>
/** At most 100 points; starts again after a 20 s gap or a new callsign. */
export function addToTrails(trails: GroundTrails, aircraft: readonly GroundAircraft[]): void {
  for (const { aircraftId, flight: { callsign, position: { observedAt: t } }, xM, yM } of aircraft) {
    const known = trails.get(aircraftId), last = known?.points.at(-1)
    const goesOn = known !== undefined && last !== undefined && known.callsign === callsign?.value && t - last.t <= STALE_MS
    const points = goesOn ? known.points : []
    if (goesOn && t <= last.t + SAME_REPORT_MS) continue
    trails.set(aircraftId, { ...(callsign && { callsign: callsign.value }), points: [...points, { t, xM, yM }].slice(-TRAIL_POINTS) })
  }
}

/** 'Gate C5', 'Gate C5 or C7', 'Runway 12R/30L', 'Taxiway A' or 'Airfield'. */
export function nearestFeature(pack: AirportPack, xM: number, yM: number): string {
  const { gates, runways, taxiways } = pack.geometry, field = createField(pack.center), here = field.toLatLon({ x: xM, y: -yM })
  const metresTo = (line: LonLat[]): number => Math.round(distanceToLineM(field, here, line) * 100) / 100 // so that arithmetic does not decide at a limit
  const [first, second] = gates.map(({ ref, at }) => ({ ref, m: metresTo([at]) })).sort((a, b) => a.m - b.m)
  if (first && first.m < GATE_M) return `Gate ${first.ref}${second && second.m - first.m < GATE_TIE_M ? ` or ${second.ref}` : ''}`

  let best = LINE_M, name = 'Airfield'
  for (const [kind, lines] of [['Runway', runways], ['Taxiway', taxiways]] as const) for (const { ref, coords } of lines) {
    const m = ref ? metresTo(coords) : Infinity
    if (m < best) { best = m; name = `${kind} ${ref}` }
  }
  return name
}
/** The sentence on metering, pushback or taxi in a broadcast, if there is one. */
export function groundNotice(text: string): string | undefined {
  const sentence = text.split(/\.\s+/).find((sentence) => /\b(METERING|PUSHBACK|TAXI)\b/.test(sentence))
  return sentence && `${sentence.trim().replace(/\.$/, '')}.` // the last one still has its full stop
}
