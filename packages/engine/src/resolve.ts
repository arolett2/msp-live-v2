// One Flight from what the engine saw and what the other sources claim. Pure. Ports js/flight.js and js/flightview.js.
import { correctedAltitudeFt, createField, drawnHeightM, FT_M, NM_M, runwayOffset } from '@msp-live/model'
import type { AcceptedPosition, AircraftId, AircraftKind, AirportPack, Conflict, Counts, Fact, Flight, IdentityFacts, Ms, Phase, Place, RecordedStatus, Resolved, Role, RouteFact, RouteInfo, RunwayFact, ScheduleFact, ScheduleRow, UnknownReason, WeatherReport } from '@msp-live/model'
import { isAirport, routeShown } from './route.ts'
import type { RouteEvidence } from './route.ts'
import { RUNWAY } from './runways.ts'
import { matchSchedule } from './schedule.ts'
import type { ScheduleIndex, ScheduleMatch, ScheduleQuery } from './schedule.ts'

export const SCHEDULE_STALE_MS = 15 * 60_000
export const WEATHER_STALE_MS = 90 * 60_000

export type ScheduleClaim =
  // asOf: when the listing was read. A stream sends it in pieces: `saidAt` is when each row was last sent, by rowId.
  | { state: 'ok'; source: string; asOf: Ms; index: ScheduleIndex; saidAt?: ReadonlyMap<string, Ms> }
  | { state: 'stale'; source: string; asOf: Ms }
  | { state: 'source-down' | 'source-off' | 'pending' }

export type RouteClaim =               // about this flight's callsign
  | { state: 'found'; source: string; asOf: Ms; route: RouteInfo }
  | { state: 'not-found'; source?: string; asOf?: Ms } // without a time: it is not a callsign anybody could look up
  | { state: 'pending' | 'source-down' | 'source-off' } // 'pending' also when nobody has asked yet

export type WeatherClaim = { source: string; report: WeatherReport }

export interface ResolveInput {
  pack: AirportPack
  now: Ms
  mode: 'live' | 'simulated'           // simulated: route, schedule and gate are unknown, reason 'simulated'
  aircraftId: AircraftId
  kind: AircraftKind
  position: AcceptedPosition           // altCorrectedFt is filled in here
  identity: IdentityFacts
  held: boolean
  status: RecordedStatus               // the engine's own, before any schedule
  runwayToward?: Fact<RunwayFact>      // from the engine; used when only the listing says that it is arriving
  callsignShared: boolean
  schedule: ScheduleClaim
  route: RouteClaim
  weather?: WeatherClaim
}

type Unknown = Extract<Resolved<never>, { state: 'unknown' }>
const unknown = (reason: UnknownReason, asOf?: Ms): Unknown => ({ state: 'unknown', reason, ...(asOf === undefined ? {} : { asOf }) })
const reported = <T>(value: T, claim: { source: string; asOf: Ms }): Fact<T> => ({ value, basis: 'reported', source: claim.source, asOf: claim.asOf })

const SURFACE = new Set<Phase>(['on-runway', 'taxiing', 'stopped'])
const FLYING = new Set<Phase>(['climbing', 'descending', 'level'])

// 'unknown' keeps the side the engine last knew, which its phase shows.
const isOnGround = ({ position, status }: ResolveInput): boolean =>
  position.ground === 'unknown' ? SURFACE.has(status.phase.value) : position.ground === 'ground'

type OkSchedule = Extract<ScheduleClaim, { state: 'ok' }>
const saidAt = ({ saidAt, asOf }: OkSchedule, row: ScheduleRow): Ms => saidAt?.get(row.rowId) ?? asOf

// The rows and who listed them, or why there are none.
type Listing = (Exclude<ScheduleMatch, { state: 'none' }> & { claim: OkSchedule }) | Unknown
const readListing = (input: ResolveInput, onGround: boolean): Listing => {
  const { schedule: claim, status, now, pack, position } = input
  if (claim.state === 'stale') return unknown('stale', claim.asOf)
  if (claim.state !== 'ok') return unknown(claim.state)
  if (now - claim.asOf > SCHEDULE_STALE_MS) return unknown('stale', claim.asOf)
  const callsign = input.identity.callsign?.value
  if (callsign === undefined) return unknown('no-callsign')
  const query: ScheduleQuery = {
    callsign, onGround, nmFromField: createField(pack.center).nmFromCenter(position), liftedOffHere: status.liftedOffHere,
    landedHere: status.landedHere, role: status.role.value, callsignShared: input.callsignShared,
  }
  const isOld = (row: ScheduleRow): boolean => now - saidAt(claim, row) > SCHEDULE_STALE_MS
  const match = matchSchedule({ get: (key) => claim.index.get(key)?.filter((row) => !isOld(row)) }, query, now)
  if (match.state !== 'none') return { ...match, claim }
  const before = matchSchedule(claim.index, query, now)
  return before.state === 'none' ? unknown('not-found') : unknown('stale', before.state === 'matched' ? saidAt(claim, before.row) : undefined)
}

const evidenceOf = ({ pack, position, status }: ResolveInput, onGround: boolean): RouteEvidence => {
  // The drawn height, geometric first, as the old rule had it: over the threshold the pressure altitude can be off by more
  // than the 300 ft below.
  const heightM = onGround ? 0 : drawnHeightM(position, pack), heightFt = heightM === undefined ? undefined : heightM / FT_M
  const runway = status.runway.state === 'known' ? status.runway.value : undefined
  const end = runway && pack.runwayEnds.find((e) => e.name === runway.name)
  // It has to be lined up now: the engine keeps a runway once aligned. A guessed one proves nothing.
  let aligned = false, toThresholdNm: number | undefined
  if (end && runway.relation !== 'likely') {
    const { alongM, acrossM, offHeadingDeg } = runwayOffset(createField(pack.center), end, position, position.trackDeg)
    toThresholdNm = -alongM / NM_M
    const lined = offHeadingDeg !== undefined && offHeadingDeg <= RUNWAY.trackDeg && acrossM <= RUNWAY.alignedM && alongM <= RUNWAY.pastThresholdM
    // In the flare, low over the runway and up to 0.5 nm past the threshold, it is still landing.
    aligned = lined || (toThresholdNm < 0 && toThresholdNm > -0.5 && heightFt !== undefined && heightFt < 300)
  }
  return {
    role: status.role.value, onGround, liftedOffHere: status.liftedOffHere, aligned, verticalRateFpm: onGround ? 0 : position.verticalRateFpm ?? 0,
    ...(runway?.relation === 'landed' ? { landedRunway: runway.name } : {}),
    ...(toThresholdNm === undefined ? {} : { toThresholdNm }), ...(heightFt === undefined ? {} : { heightFt }),
  }
}

const listedRoute = (row: ScheduleRow, { iata, icao, name }: AirportPack): RouteFact => {
  const here: Place = { ...(iata === undefined ? {} : { iata }), icao, name }
  return {
    shows: 'route', origin: row.direction === 'arrival' ? row.place : here, destination: row.direction === 'arrival' ? here : row.place,
    ...(row.airline === undefined ? {} : { airline: row.airline }), note: 'scheduled',
  }
}

const databaseRoute = (input: ResolveInput, onGround: boolean, listing: Exclude<Listing, { state: 'matched' }>): Resolved<RouteFact> => {
  const { route: claim, status, pack } = input, ambiguous = listing.state === 'ambiguous'
  if (input.identity.callsign === undefined) return unknown('no-callsign')
  if (claim.state !== 'found') {
    if (ambiguous) return unknown('ambiguous')
    // With no database to ask, the listing would have been the only answer.
    if (claim.state === 'source-off' && listing.reason === 'stale') return listing
    return unknown(claim.state, claim.state === 'not-found' ? claim.asOf : undefined)
  }
  const { origin, destination, airline } = claim.route
  const known = { ...(origin && { origin }), ...(destination && { destination }), ...(airline === undefined ? {} : { airline }) }
  const shows = routeShown(claim.route, evidenceOf(input, onGround), pack)
  if (shows !== 'route') {
    // Disproved once both the database's answer and the evidence were there.
    const seenAt = shows === 'to-here' && status.runway.state === 'known' ? status.runway.asOf : status.role.asOf
    return { state: 'known', value: { shows, ...known, note: 'overruled' }, basis: 'inferred', source: 'engine', asOf: Math.max(claim.asOf, seenAt) }
  }
  const note = ambiguous || isAirport(origin, pack) || isAirport(destination, pack) ? 'best-effort' : status.role.value === 'passing' ? 'overflight' : 'likely-outdated'
  return { state: 'known', ...reported<RouteFact>({ shows, ...known, note }, claim) }
}

const correctedFt = ({ position, weather, now }: ResolveInput): number | undefined =>
  position.altBaroFt === undefined || weather?.report.qnhHpa === undefined || now - weather.report.observedAt > WEATHER_STALE_MS ? undefined
    : Math.round(correctedAltitudeFt(position.altBaroFt, weather.report.qnhHpa))

export const resolveFlight = (input: ResolveInput): Flight => {
  const { status, kind, position } = input
  const altCorrectedFt = correctedFt(input)
  const flight: Flight = {
    aircraftId: input.aircraftId, kind, position: { ...position, ...(altCorrectedFt === undefined ? {} : { altCorrectedFt }) }, held: input.held,
    ...input.identity, ...status, route: unknown('not-applicable'), schedule: unknown('not-applicable'), gate: unknown('not-applicable'), conflicts: [],
  }
  const none = input.mode === 'simulated' ? unknown('simulated') : kind === 'vehicle' ? unknown('not-applicable') : undefined
  if (none) return withRunway({ ...flight, route: none, schedule: none, gate: none }, input)

  const onGround = isOnGround(input), engineRole = status.role.value
  const listing = readListing(input, onGround)
  const conflicts: Conflict[] = []
  if (listing.state === 'matched') {
    const { row, matchedBy } = listing, claim = { source: listing.claim.source, asOf: saidAt(listing.claim, row) }, role: Role = row.direction === 'arrival' ? 'arriving' : 'departing'
    flight.schedule = { state: 'known', ...reported<ScheduleFact>({ row, matchedBy, behind: isBehind(row, status, onGround) }, claim) }
    flight.gate = row.gate === undefined ? unknown('not-found') : { state: 'known', ...reported(row.gate, claim) }
    flight.route = { state: 'known', ...reported(listedRoute(row, input.pack), claim) }
    // On the ground, and on a take-off roll whatever the ground flag says, what it does outranks the listing.
    if (!onGround && engineRole !== 'ground' && status.phase.value !== 'takeoff-roll') {
      flight.role = matchedBy !== 'track' ? reported(role, claim)
        : { value: role, basis: 'observed', source: 'engine', asOf: status.role.asOf } // the landing or lift-off was seen here
    }
    if (!onGround && matchedBy === 'only' && (engineRole === 'arriving' || engineRole === 'departing') && engineRole !== role) {
      conflicts.push({ field: 'role', code: 'path-against-schedule', sources: ['engine', claim.source] })
    }
  } else if (listing.state === 'ambiguous') {
    const { rows, claim } = listing, from = (row: ScheduleRow) => ({ source: claim.source, asOf: saidAt(claim, row) })
    const gates = rows.flatMap((row) => row.gate === undefined ? [] : [reported(row.gate, from(row))])
    flight.schedule = { ...unknown('ambiguous'), ...(rows.length ? { candidates: rows.map((row) => reported<ScheduleFact>({ row, matchedBy: 'only', behind: isBehind(row, status, onGround) }, from(row))) } : {}) }
    flight.gate = { ...unknown('ambiguous'), ...(gates.length ? { candidates: gates } : {}) }
    if (listing.bothWays) conflicts.push({ field: 'role', code: 'listed-both-ways', sources: [claim.source] })
  } else {
    flight.schedule = flight.gate = listing
  }
  if (listing.state !== 'matched') {
    flight.route = databaseRoute(input, onGround, listing)
    if (flight.route.state === 'known' && flight.route.value.shows !== 'route' && input.route.state === 'found') {
      conflicts.push({ field: 'route', code: 'route-disproved', sources: [input.route.source, 'engine'] })
    }
  }
  return withRunway({ ...flight, conflicts }, input)
}

// A guessed runway is where it would land. It means nothing for an aircraft that is not arriving. One that only the
// listing calls arriving has the runway it points at: to the engine it was passing, so its status says nothing of it.
// For an arrival by the engine's own rules the engine's answer counts, also when that is none yet.
const withRunway = (flight: Flight, { runwayToward }: ResolveInput): Flight => {
  const { runway, role } = flight, arriving = role.value === 'arriving'
  if (runway.state === 'known') return runway.value.relation === 'likely' && !arriving ? { ...flight, runway: unknown('not-applicable') } : flight
  if (!arriving) return flight
  return { ...flight, runway: runwayToward && role.basis === 'reported' ? { state: 'known', ...runwayToward } : unknown('pending') }
}

export const countRoles = (flights: Iterable<Flight>): Counts => {
  const counts: Counts = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
  for (const flight of flights) counts[flight.role.value]++
  return counts
}
// Plainly past what the listing says (P-B13): flying while "Boarding", or landed while still "On Time".
export const isBehind = (row: ScheduleRow, status: Pick<RecordedStatus, 'phase' | 'landedHere'>, onGround: boolean): boolean =>
  row.direction === 'departure' ? FLYING.has(status.phase.value) && row.state !== 'departed'
    : onGround && status.landedHere && row.state !== 'landed' && row.state !== 'at-gate'
