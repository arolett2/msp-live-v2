// Invented flights, listings and tracks for the resolver and history tests (RES-*, HIS-*). Nothing here is recorded.
import { gunzipSync } from 'node:zlib'
import { indexSchedule } from '@msp-live/engine'
import type { ResolveInput, ScheduleClaim } from '@msp-live/engine'
import type { AcceptedPosition, AircraftId, AirportPack, Batch, Counts, Fact, Flight, IdentityFacts, LatLon, Ms, PollSource, PositionReport, RecordedStatus, Role, RunwayEnd, ScheduleRow } from '@msp-live/model'
import type { Storage } from '@msp-live/server'
import { controlledSource } from '../harness/index.ts'
import type { ControlledSource } from '../harness/index.ts'

export const SEC = 1000, MIN = 60_000, HOUR = 3_600_000
export const START = Date.UTC(2026, 0, 15, 18) // the harness's own default start
export const LISTING = 'sample-listing', FEED = 'sample-feed' // source ids no other fact can contain by chance

// ---------------------------------------------------------------- places

const M_PER_DEG = 111_320, KT_MS = 0.514444, FT_PER_NM = 6076.1
export const NM = 1852
// Flat-earth step, written out here so that a fault in the model's geometry cannot hide itself.
export const move = (from: LatLon, bearingDeg: number, metres: number): LatLon => {
  const b = (bearingDeg * Math.PI) / 180
  return { lat: from.lat + (metres * Math.cos(b)) / M_PER_DEG, lon: from.lon + (metres * Math.sin(b)) / (M_PER_DEG * Math.cos((from.lat * Math.PI) / 180)) }
}
export const landingEnd = (pack: AirportPack): RunwayEnd => {
  const end = pack.runwayEnds.find((e) => e.name === pack.simulator.defaultRunway)
  if (!end) throw new Error('the pack has no default runway')
  return end
}
// A point `beforeM` before the threshold on the extended centreline, `asideM` to the right of it.
export const onCentreline = (end: RunwayEnd, beforeM: number, asideM = 0): LatLon => {
  const [lon, lat] = end.threshold
  return move(move({ lat, lon }, end.trueBearingDeg + 180, beforeM), end.trueBearingDeg + 90, asideM)
}
// A straight-in approach at 150 kt on a 3 degree path, `toGoMs` before it reaches the threshold.
export const finalReport = (aircraftId: AircraftId, now: Ms, toGoMs: number, pack: AirportPack, more: Partial<PositionReport> = {}): PositionReport => {
  const end = landingEnd(pack), beforeM = (150 * KT_MS * toGoMs) / 1000
  return { aircraftId, observedAt: now, ...onCentreline(end, beforeM), ground: 'air',
    altBaroFt: Math.round(pack.elevationMslFt + 50 + (beforeM / NM) * FT_PER_NM * Math.tan((3 * Math.PI) / 180)),
    baroRateFpm: -800, groundSpeedKt: 150, trackDeg: end.trueBearingDeg, method: 'adsb', category: 'A3', typeCode: 'A320', ...more }
}
export const parkedReport = (aircraftId: AircraftId, now: Ms, pack: AirportPack, more: Partial<PositionReport> = {}): PositionReport =>
  ({ aircraftId, observedAt: now, ...move(pack.center, 70, 600), ground: 'ground', groundSpeedKt: 0, method: 'adsb', category: 'A3', typeCode: 'A320', ...more })
// Level at 6,000 ft above the field, 15 nm out, going round it: no arrival, no departure, no approach.
export const orbitReport = (aircraftId: AircraftId, now: Ms, pack: AirportPack, more: Partial<PositionReport> = {}): PositionReport => {
  const bearing = ((now / 10_000) * 2.65) % 360
  return { aircraftId, observedAt: now, ...move(pack.center, bearing, 15 * NM), ground: 'air', altBaroFt: pack.elevationMslFt + 6000, baroRateFpm: 0,
    groundSpeedKt: 250, trackDeg: (bearing + 90) % 360, method: 'adsb', category: 'A3', typeCode: 'A320', ...more }
}

// ---------------------------------------------------------------- the listing

export const listed = (values: Partial<ScheduleRow> & Pick<ScheduleRow, 'direction' | 'flightNumber' | 'scheduledAt'>): ScheduleRow => ({
  rowId: `${values.direction}-${values.airlineCode ?? 'DL'}${values.flightNumber}`, airlineCode: 'DL', airline: 'Sample Air', place: { iata: 'SEA', city: 'Seattle' },
  gate: 'T9Z9', statusText: 'On Time', state: 'scheduled', ...values,
})
export const listingClaim = (rows: ScheduleRow[], asOf: Ms): ScheduleClaim => ({ state: 'ok', source: LISTING, asOf, index: indexSchedule(rows) })

const fast = { intervalMs: 1000, idleIntervalMs: 1000 } // the same with and without a viewer: these tests open none
export const feed = (reports: (now: Ms) => PositionReport[], options: Partial<Omit<PollSource, 'poll' | 'mode'>> & { mayRecord?: boolean } = {}): ControlledSource<PollSource> =>
  controlledSource((now) => ({ positions: reports(now) }), { id: FEED, provides: ['positions'], ...fast, ...options })
export const listing = (answer: (now: Ms) => Batch | Promise<Batch>, options: Partial<Omit<PollSource, 'poll' | 'mode'>> = {}): ControlledSource<PollSource> =>
  controlledSource(answer, { id: LISTING, provides: ['schedule'], ...fast, ...options })

// ---------------------------------------------------------------- what the resolver is given

export const seen = <T>(value: T, asOf: Ms, basis: Fact<T>['basis'] = 'observed'): Fact<T> => ({ value, basis, source: 'engine', asOf })
export const engineSays = (role: Role, phase: Flight['phase']['value'], asOf: Ms, more: Partial<RecordedStatus> = {}): RecordedStatus => ({
  role: seen(role, asOf, role === 'ground' || role === 'vehicle' ? 'observed' : 'inferred'), phase: seen(phase, asOf, phase === 'uncertain' ? 'inferred' : 'observed'),
  goAround: false, liftedOffHere: false, landedHere: false, runway: { state: 'unknown', reason: 'not-applicable' }, ...more,
})
export const named = (callsign: string | undefined, asOf: Ms): IdentityFacts =>
  callsign === undefined ? {} : { callsign: { value: callsign, basis: 'reported', source: FEED, asOf } }
export const accepted = (observedAt: Ms, at: LatLon, more: Partial<AcceptedPosition> = {}): AcceptedPosition => ({
  observedAt, receivedAt: observedAt + 1500, movedAt: observedAt, source: FEED, method: 'adsb', lat: at.lat, lon: at.lon, ground: 'air',
  groundSpeedKt: 250, trackDeg: 90, verticalRateFpm: 0, ...more,
})
export const question = (pack: AirportPack, now: Ms, more: Partial<ResolveInput>): ResolveInput => ({
  pack, now, mode: 'live', aircraftId: 'icao:a00001', kind: 'jet', position: accepted(now, move(pack.center, 0, 10 * NM), { altBaroFt: pack.elevationMslFt + 7000 }),
  identity: named('DAL100', now), held: false, status: engineSays('passing', 'level', now), callsignShared: false,
  schedule: { state: 'source-off' }, route: { state: 'source-off' }, ...more,
})

// ---------------------------------------------------------------- reading results

export const reasonOf = (fact: { state: 'known' } | { state: 'unknown'; reason: string }): string => fact.state === 'known' ? 'known' : fact.reason
export const cites = (flight: Flight, source: string): boolean => JSON.stringify(flight).includes(`"${source}"`)
export const recount = (flights: Flight[]): Counts => {
  const counts: Counts = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
  for (const flight of flights) counts[flight.role.value]++
  return counts
}
// Everything in a storage folder as text, compressed or not.
export const readable = (storage: Storage): { name: string; text: string }[] => storage.list().map(({ name }) => {
  const bytes = storage.read(name) ?? new Uint8Array()
  const packed = bytes[0] === 0x1f && bytes[1] === 0x8b
  return { name, text: Buffer.from(packed ? gunzipSync(bytes) : bytes).toString('utf8') }
})
