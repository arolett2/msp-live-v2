// Every sentence that depends on what is known and how. The panel, list, captions and flight search use these, so they
// cannot disagree. Plain text: the caller inserts it as text. Ported from the old js/flight.js; 'MSP' becomes shortName.
import { TRANSITION_FT } from './altitude.ts'
import type { AcceptedPosition, AirportPack, CloudLayer, Conflict, Direction, Fact, Flight, Ms, Movement, Place, Resolved, Role, RunwayEnd, RunwayFact, SourceHealth, TakeoffState, UnknownReason, WeatherReport, Wind } from '../../../spec/contracts.ts'

export type AirportNames = Pick<AirportPack, 'shortName' | 'iata' | 'icao'>
export interface Words { text: string; detail: string } // detail is '' when there is nothing to add

const joined = (...parts: (string | undefined | false)[]): string => parts.filter(Boolean).join(' · ')

export const roleWords = (role: Flight['role'], names: AirportNames): Words => {
  const texts: Record<Role, string> = {
    arriving: `Arriving at ${names.shortName}`, departing: `Departing ${names.shortName}`, ground: 'On the ground', passing: 'Passing or local', vehicle: 'Vehicle',
  }
  const bases = { observed: 'observed', reported: `per the ${names.shortName} flight schedule`, inferred: 'estimated from its flight path' }
  const plain = role.value === 'ground' || role.value === 'vehicle' || (role.value === 'passing' && role.basis !== 'inferred')
  return { text: texts[role.value], detail: plain ? '' : bases[role.basis] }
}

// 'Airborne · climbing', 'Take-off roll · Rwy 17 · 119 kt', 'On runway 30L · rolling out', 'On the ground · taxiing'
export const phaseWords = (flight: Flight): string => {
  const speedKt = flight.position.groundSpeedKt
  const speed = speedKt === undefined ? undefined : `${Math.round(speedKt)} kt`
  const runway = flight.runway.state === 'known' ? flight.runway.value.name : undefined
  const phase = flight.phase.value
  switch (phase) {
    case 'vehicle': return 'Ground vehicle'
    case 'takeoff-roll': {
      const from = flight.takeoff?.runway ?? runway
      return joined('Take-off roll', from !== undefined && `Rwy ${from}`, speed)
    }
    case 'uncertain': return 'Ground flag unclear · awaiting movement'
    case 'climbing': case 'descending': case 'level': return joined('Airborne', phase, flight.goAround && 'go-around')
    case 'on-runway':
      return joined(runway === undefined ? 'On a runway' : `On runway ${runway}`, (speedKt ?? 0) >= 30 && (flight.landedHere ? 'rolling out' : speed))
    case 'taxiing': case 'stopped': return `On the ground · ${phase}`
  }
}

const runwayName = ({ name, relation }: RunwayFact): string => `${relation === 'likely' ? 'likely ' : ''}Rwy ${name}`
export const runwayWords = (runway: Resolved<RunwayFact>): string => runway.state === 'known' ? runwayName(runway.value) : '' // 'Rwy 30L', 'likely Rwy 30L' or ''

const code = (place: Place | undefined): string => place?.iata ?? place?.icao ?? '?'
const city = (place: Place | undefined): string | undefined => place?.city ?? place?.name
export const routeWords = (flight: Flight, names: AirportNames): Words => {
  const { route, schedule } = flight
  if (route.state === 'unknown') return { text: '', detail: noRoute(route.reason) }
  const { shows, origin, destination, airline, note } = route.value
  const pair = `${code(origin)} → ${code(destination)}`
  if (shows !== 'route') {
    const did = shows === 'from-here' ? 'took off from' : flight.position.ground === 'ground' ? 'landed at' : 'landing at'
    const database = origin || destination ? `the route database's ${pair} is out of date` : 'the route database does not say so'
    return { text: `${shows === 'from-here' ? 'from' : 'to'} ${names.shortName}`, detail: joined(airline, `${did} ${names.shortName} (observed); ${database}`) }
  }
  if (note === 'scheduled') {
    const row = schedule.state === 'known' ? schedule.value.row : undefined
    const other = row && city(row.place)
    return { text: pair, detail: joined(
      row ? `${airline ?? ''} ${row.airlineCode} ${row.flightNumber}`.trim() : airline,
      other !== undefined && `${row?.direction === 'arrival' ? 'from' : 'to'} ${other}`, `scheduled, ${names.shortName} flight schedule`) }
  }
  const cities = city(origin) === undefined && city(destination) === undefined ? undefined : `${city(origin) ?? '?'} to ${city(destination) ?? '?'}`
  const about = note === 'overflight' ? 'overflight, route database'
    : note === 'likely-outdated' ? `route database does not show ${names.shortName}, so this is likely out of date` : 'route database, best effort'
  return { text: pair, detail: joined(airline, cities, about) }
}
const noRoute = (reason: UnknownReason): string => {
  switch (reason) {
    case 'pending': return 'Looking up route…'
    case 'no-callsign': return 'No callsign, so no route'
    case 'simulated': return 'Simulated flight: no route'
    case 'historical': return 'No route lookup in a replay: the route database describes today, not the recorded moment'
    case 'not-applicable': return ''
    case 'not-found': case 'source-off': return 'Route not available'
    default: return `Route not available · ${unknownWords(reason)}`
  }
}

// 'Boarding · gate T1A14 · read 2 min ago · not yet updated', or why there is no listing line; '' for vehicles.
export const scheduleWords = (flight: Flight, now: Ms): string => {
  const { schedule } = flight
  if (schedule.state === 'known') {
    const { row, behind } = schedule.value
    return joined(row.statusText || 'no status', row.gate !== undefined && `gate ${row.gate}`, `read ${agoWords(now - schedule.asOf)}`, behind && 'not yet updated')
  }
  const first = schedule.candidates?.[0]
  switch (schedule.reason) {
    case 'not-applicable': return ''
    case 'stale': return schedule.asOf === undefined ? 'Flight schedule copy is too old: not used' : `Flight schedule copy is ${agoWords(now - schedule.asOf).replace(' ago', '')} old: not used`
    case 'source-down': return 'Flight schedule unavailable'
    case 'source-off': return 'No flight schedule source'
    case 'pending': return 'Waiting for the flight schedule'
    case 'not-found': return 'Not on the flight schedule'
    case 'no-callsign': return 'No callsign, so no schedule'
    case 'simulated': return 'Simulated flight: no schedule'
    case 'historical': return 'No flight schedule in a replay'
    case 'ambiguous': {
      const directions = new Set(schedule.candidates?.map((c) => c.value.row.direction))
      const what = directions.size > 1 ? 'Listed arriving and departing' : schedule.candidates?.length === 1 ? 'Another aircraft sends the same callsign' : 'Multiple possible matches'
      return joined(what, first && `read ${agoWords(now - first.asOf)}`)
    }
  }
}

export const gateWords = (gate: Flight['gate']): string =>
  gate.state === 'known' ? gate.value : gate.reason === 'ambiguous' ? 'Multiple possible matches · Gate withheld' : gate.reason === 'not-found' ? 'No gate listed' : unknownWords(gate.reason)

export const conflictWords = (conflict: Conflict, flight: Flight, names: AirportNames): string => {
  switch (conflict.code) {
    case 'path-against-schedule': {
      const listed = flight.schedule.state === 'known' ? flight.schedule.value.row.direction : undefined
      if (!listed) return 'Its flight path and the flight schedule disagree about its direction'
      const [path, schedule] = listed === 'arrival' ? ['a departure', 'an arrival'] : ['an arrival', 'a departure']
      return `Its flight path looks like ${path}; the flight schedule lists ${schedule}`
    }
    case 'listed-both-ways': return 'The flight schedule lists this number both arriving and departing; the direction shown is from its flight path'
    case 'route-disproved': return `The route database does not fit what the aircraft does at ${names.shortName}`
    case 'sources-disagree': return `Its sources disagree about its ${conflict.field}`
  }
}

// The three transponder codes that call for help. Only once positions at least 10 s apart came with it: while a pilot
// dials another code any of them can come by, and an aircraft that has gone silent says nothing more.
const HELP = new Map([['7500', 'hijack code'], ['7600', 'radio failure'], ['7700', 'emergency']]), DIALLED_MS = 10_000
export const emergencyOf = ({ squawk, position }: Pick<Flight, 'squawk'> & { position: Pick<AcceptedPosition, 'observedAt'> }): { code: string; meaning: string } | undefined => {
  const meaning = squawk && position.observedAt - squawk.asOf >= DIALLED_MS ? HELP.get(squawk.value) : undefined
  return squawk && meaning !== undefined ? { code: squawk.value, meaning } : undefined
}

const feet = (altitudeFt: number): string => `${Math.round(altitudeFt).toLocaleString('en-US')} ft`
// 'altitude' is corrected for the day's pressure or at or above 18,000 ft; 'pressure altitude' is not corrected (C-01).
export const altitudeWords = (position: AcceptedPosition): { text: string; label: 'altitude' | 'pressure altitude' | 'geometric altitude' | 'on the ground' | 'unknown' } => {
  const { ground, altBaroFt, altCorrectedFt, altGeomHaeFt } = position
  if (ground === 'ground') return { text: 'ground', label: 'on the ground' }
  if (altBaroFt !== undefined && altBaroFt >= TRANSITION_FT) return { text: feet(altBaroFt), label: 'altitude' }
  if (altCorrectedFt !== undefined) return { text: feet(altCorrectedFt), label: 'altitude' }
  if (altBaroFt !== undefined) return { text: feet(altBaroFt), label: 'pressure altitude' }
  if (altGeomHaeFt !== undefined) return { text: feet(altGeomHaeFt), label: 'geometric altitude' }
  return { text: '—', label: 'unknown' }
}

// The end of a landing or take-off: 'landed 30L', 'touchdown not observed · likely Rwy 30L', 'took off from 17'.
// An event is observed only when a position report showed it; a camera's prediction stays an estimate.
export const movementWords = (direction: Direction, event: { observed: boolean; runway?: RunwayFact }): string => {
  const { observed, runway } = event, arrival = direction === 'arrival'
  if (observed && runway && runway.relation !== 'likely') return `${arrival ? 'landed' : 'took off from'} ${runway.name}`
  const what = observed ? (arrival ? 'landed' : 'took off') : arrival ? 'touchdown not observed' : 'lift-off not observed'
  return joined(what, runway && runwayName(runway))
}
export const liftoffWords = (takeoff: TakeoffState, timeZone: string): string => // 'between 08:51:04 and 08:51:09'
  takeoff.liftoff ? `between ${localTimeWords(takeoff.liftoff.notBefore, timeZone, 'clock-seconds')} and ${localTimeWords(takeoff.liftoff.notAfter, timeZone, 'clock-seconds')}` : ''
export const recordedMovementWords = (movement: Movement): Words => { // 'Arrival'; 'Approach only', 'movement unconfirmed · 45 s gap'
  const arrival = movement.direction === 'arrival'
  if (!movement.partial) return { text: arrival ? 'Arrival' : 'Departure', detail: movement.runway === undefined ? 'Runway unknown' : `Runway ${movement.runway}` }
  return { text: arrival ? 'Approach only' : 'Climb only', detail: joined('movement unconfirmed', movement.gapMs !== undefined && `${Math.round(movement.gapMs / 1000)} s gap`) }
}
export const estimateWords = (estimate: { forMs: Ms; touchdownNotObserved: boolean }): string =>
  joined(`No report for ${Math.round(estimate.forMs / 1000)} s`, 'position estimated', estimate.touchdownNotObserved && 'touchdown not observed')
export const runwaysInUseWords = (names: string[]): string => names.length ? `Landing ${names.join('/')}` : '' // 'Landing 30L/30R', or ''

export const unknownWords = (reason: UnknownReason): string => ({
  pending: 'waiting for an answer', 'not-found': 'not found', 'no-callsign': 'no callsign', 'not-applicable': '', ambiguous: 'more than one possible match',
  stale: 'the last copy is too old', 'source-down': 'its source is not answering', 'source-off': 'no source is switched on', historical: 'not recorded', simulated: 'simulated flight',
} satisfies Record<UnknownReason, string>)[reason]
export const sourceErrorWords = (error: NonNullable<SourceHealth['lastError']>): string => ({
  timeout: 'timed out', 'rate-limited': 'asked too often', 'http-error': 'refused or failed', 'bad-payload': 'unreadable answer', network: 'could not be reached', 'plugin-error': 'source plugin failed',
} satisfies Record<NonNullable<SourceHealth['lastError']>, string>)[error]
export const factWords = (fact: Fact<unknown>, sources: Pick<SourceHealth, 'id' | 'name'>[], now: Ms): string => // 'observed · adsb.fi · 12 s ago'
  joined(fact.basis, fact.source === 'engine' ? 'from its track' : sources.find((s) => s.id === fact.source)?.name ?? fact.source, agoWords(now - fact.asOf))
export const weatherWords = (weather: Resolved<WeatherReport>, now: Ms): string =>
  weather.state === 'unknown' ? joined('No weather report', unknownWords(weather.reason))
    : joined(weather.value.qnhHpa === undefined ? 'No pressure reported' : `Pressure ${Math.round(weather.value.qnhHpa)} hPa`, `observed ${agoWords(now - weather.value.observedAt)}`)
// '300° 12 kt, gusts 20 kt', 'Variable 4 kt', 'Calm'. Against true north, as the report gives it.
export const windWords = ({ fromDeg, speedKt, gustKt }: Wind): string => {
  if (speedKt === 0 && gustKt === undefined) return 'Calm'
  const from = fromDeg === 'variable' ? 'Variable' : `${String(Math.round(fromDeg) || 360).padStart(3, '0')}°`
  return `${from} ${Math.round(speedKt)} kt${gustKt === undefined ? '' : `, gusts ${Math.round(gustKt)} kt`}`
}
// '11 kt headwind · 4 kt crosswind from the left'; '' for a wind that has no direction
export const runwayWindWords = ({ fromDeg, speedKt }: Wind, end: Pick<RunwayEnd, 'trueBearingDeg'>): string => {
  if (fromDeg === 'variable') return ''
  const off = (fromDeg - end.trueBearingDeg) * Math.PI / 180, head = Math.round(speedKt * Math.cos(off)), right = Math.round(speedKt * Math.sin(off))
  return joined(head !== 0 && `${Math.abs(head)} kt ${head > 0 ? 'headwind' : 'tailwind'}`, right !== 0 && `${Math.abs(right)} kt crosswind from the ${right > 0 ? 'right' : 'left'}`)
}
export const visibilityWords = ({ statuteMi, orMore }: NonNullable<WeatherReport['visibility']>): string => `${statuteMi}${orMore ? '+' : ''} mi`
const cloudWords = ({ cover, baseFt }: CloudLayer): string => {
  const height = baseFt === undefined ? '' : feet(baseFt)
  return cover === 'obscured' ? `Sky hidden${height && `, seen up to ${height}`}` : `${cover[0]!.toUpperCase()}${cover.slice(1)}${height && ` ${height}`}`
}
export const cloudsWords = (layers: CloudLayer[]): string => joined(...layers.map(cloudWords)) || 'None reported' // 'Few 4,500 ft · Broken 25,000 ft'
export const pressureWords = (qnhHpa: number): string => `${(qnhHpa / 33.8639).toFixed(2)} inHg · ${Math.round(qnhHpa)} hPa`
export const agoWords = (ageMs: Ms): string => { // '42 s ago', '12 min ago', '2.5 h ago'
  const s = Math.max(0, ageMs / 1000)
  return s < 90 ? `${Math.round(s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${(s / 3600).toFixed(1)} h ago`
}

const STYLES: Record<'clock' | 'clock-seconds' | 'date', Intl.DateTimeFormatOptions> = {
  // h23, not hour12: false, which some browsers write as 24:05 after midnight.
  clock: { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' },
  'clock-seconds': { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' },
  date: { month: 'short', day: 'numeric', year: 'numeric' },
}
const formats = new Map<string, Intl.DateTimeFormat>() // making one is slow, and the clock asks for it every frame
export const localTimeWords = (t: Ms, timeZone: string, style: 'clock' | 'clock-seconds' | 'date'): string => {
  const key = `${style} ${timeZone}`
  let format = formats.get(key)
  if (!format) formats.set(key, format = new Intl.DateTimeFormat('en-US', { timeZone, ...STYLES[style] }))
  return format.format(t)
}
