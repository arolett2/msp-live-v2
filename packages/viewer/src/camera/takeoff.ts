// Takeoff Cam's rules and words. Pure; shots.ts moves the camera. A departure never coasts.
//
// What counts as a take-off is the engine's to say (packages/engine/src/takeoff.ts). A report comes every few seconds, so
// the moment the wheels leave is never seen: it is known to lie between two reports, and the drawn rotation is an
// estimate. A roll that slows down again is rejected, one that is not heard of again is lost: neither is a departure.
import { airlineOf, typeFilterActive, typeFilterWords } from '@msp-live/engine/shared'
import type { Catalog } from '@msp-live/engine/shared'
import type { AircraftId, AirportPack, Flight, Movement, Ms } from '@msp-live/model'
import { altitudeWords, createField, liftoffWords, localTimeWords, movementWords, routeWords } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import type { Filters } from '../state/filters.ts'
import { addressOf, nameOf } from '../state/list.ts'
import type { Offer } from './arrival.ts'

export type TakeoffShot = 'lineup' | 'roll' | 'rotation' | 'climb'
export interface DepartureChoice { aircraftId: AircraftId; runway: string; rank: 0 | 1 | 2 | 3 | 4 }

const SEC = 1000
const RECENT_MS = 15 * SEC             // an older report does not say what it does now
const LOST_MS = 20 * SEC
const EARLY_ROLL_KT = 80
const JUST_LEFT_MS = 20 * SEC
const LOW_CLIMB_NM = 3
const ROTATION_KT = 95                 // before the nose comes up, whatever the type
const CLIMB_FROM_M = 12
const HOLD_MS = 240 * SEC
const CLIMB_ENDS = { heightM: 330, afterMs: 22 * SEC, distanceNm: 3.5 }
const LEAD_MS = 70 * SEC               // from line-up to the report that confirms the climb
const RECORDED_WITHIN_MS = 3 * 3600 * SEC

const ageOf = ({ position }: Flight, now: Ms): Ms => now - position.observedAt

// How much of its take-off is still to come: the start of the roll, lined up, further into the roll, just off the ground,
// and last one first seen when it was already climbing out low.
function rankOf({ takeoff, position }: Flight, pack: AirportPack, now: Ms): DepartureChoice['rank'] | undefined {
  switch (takeoff?.phase) {
    case 'roll': return (position.groundSpeedKt ?? 0) < EARLY_ROLL_KT ? 0 : 2
    case 'lineup': return 1
    case 'airborne': return takeoff.liftoff && now - takeoff.liftoff.notAfter < JUST_LEFT_MS ? 3 : undefined
    case 'climb': return createField(pack.center).nmFromCenter(position) < LOW_CLIMB_NM ? 4 : undefined
    default: return undefined
  }
}

/** The best one to film. `allowed` applies the filters; `only` asks for one aircraft and ignores them. `runway` is ''
 * when nobody knows it, which happens only to one first seen climbing. */
export function chooseDeparture(
  flights: Iterable<Flight>, pack: AirportPack, now: Ms, options: { allowed(flight: Flight): boolean; only?: AircraftId },
): DepartureChoice | undefined {
  let best: DepartureChoice & { speedKt: number } | undefined
  for (const flight of flights) {
    const { aircraftId, takeoff, runway } = flight
    if (options.only === undefined ? !options.allowed(flight) : aircraftId !== options.only) continue
    const rank = ageOf(flight, now) > RECENT_MS ? undefined : rankOf(flight, pack, now), speedKt = flight.position.groundSpeedKt ?? 0
    if (rank === undefined || (best && (rank > best.rank || (rank === best.rank && speedKt >= best.speedKt)))) continue
    best = { aircraftId, rank, speedKt, runway: takeoff?.runway ?? (runway.state === 'known' ? runway.value.name : '') }
  }
  return best && { aircraftId: best.aircraftId, runway: best.runway, rank: best.rank }
}
/** Why this aircraft cannot be filmed, in words that follow "<name> is". */
export function whyNotDeparture(flight: Flight | undefined, now: Ms): string {
  if (!flight) return 'not in range'
  if (ageOf(flight, now) > RECENT_MS) return 'no recent position report'
  const { takeoff, position } = flight
  if (takeoff?.phase === 'airborne' || takeoff?.phase === 'climb') return 'already climbing away'
  return takeoff?.why || (position.ground === 'ground' ? 'not on a runway' : 'not taking off from MSP')
}

export interface TakeoffProgress {
  shot: TakeoffShot; flight: Flight | undefined; pose: DrawnPose | undefined
  now: Ms; startedAt: Ms; climbAt?: Ms; rollSeen: boolean; distanceNm: number
}
export type TakeoffStep =
  | { do: 'stay' } | { do: 'cut'; to: TakeoffShot }
  | { do: 'finish' }
  | { do: 'end'; reason: 'lost' | 'rejected' | 'abandoned' | 'holding' }

export function firstTakeoffShot({ takeoff, position }: Flight): TakeoffShot | undefined {
  switch (takeoff?.phase) {
    case 'lineup': return 'lineup'
    case 'roll': return (position.groundSpeedKt ?? 0) < ROTATION_KT ? 'roll' : 'rotation'
    case 'airborne': case 'climb': return 'climb'
    default: return undefined
  }
}
export function nextTakeoffStep({ shot, flight, pose, now, startedAt, climbAt = startedAt, distanceNm }: TakeoffProgress): TakeoffStep {
  const takeoff = flight?.takeoff
  if (!flight || !takeoff || ageOf(flight, now) > LOST_MS) return { do: 'end', reason: 'lost' }
  const { phase } = takeoff
  if (phase === 'rejected') return { do: 'end', reason: 'rejected' }
  // The server takes its word back after 20 s of silence, which may be a moment before the page has counted to 20.
  if (phase === 'none') return { do: 'end', reason: takeoff.why === 'no report for 20 s' ? 'lost' : 'abandoned' }
  if (phase === 'lineup' && now - startedAt > HOLD_MS) return { do: 'end', reason: 'holding' }

  const rolling = phase === 'roll', upM = pose?.wheelHeightM ?? 0
  if (shot === 'climb') {
    const isOver = upM > CLIMB_ENDS.heightM || now - climbAt > CLIMB_ENDS.afterMs || distanceNm > CLIMB_ENDS.distanceNm
    return isOver ? { do: 'finish' } : { do: 'stay' }
  }
  if (shot === 'rotation') return phase === 'airborne' && upM > CLIMB_FROM_M ? { do: 'cut', to: 'climb' } : { do: 'stay' }
  if (phase === 'airborne' || (rolling && shot === 'roll' && (flight.position.groundSpeedKt ?? 0) >= ROTATION_KT)) return { do: 'cut', to: 'rotation' }
  return shot === 'lineup' && rolling ? { do: 'cut', to: 'roll' } : { do: 'stay' }
}

/** Where the replay of a recorded take-off opens: 70 s before it, not before `since` + 5 s. Always at 1x. */
export function takeoffReplayStart({ t, since }: Movement): Ms { return Math.max(t - LEAD_MS, since + 5 * SEC) }
export function takeoffOffers(last: Movement | undefined, now: Ms, { timeZone }: AirportPack): Offer[] {
  const offers: Offer[] = [{ id: 'watch', label: 'Watch for the next departure', note: 'Starts by itself when an aircraft lines up or starts its roll' }]
  if (last && now - last.t < RECORDED_WITHIN_MS) {
    const name = last.callsign ?? last.registration ?? addressOf(last.aircraftId)
    offers.push({ id: 'last-recorded', label: `Replay last departure · ${localTimeWords(last.t, timeZone, 'clock')}`, note: `${name}, as recorded${last.simulated ? ' (simulated history)' : ''}` })
  }
  return [...offers, { id: 'simulated', label: 'Simulated departure', note: 'A scripted take-off, badged SIMULATED' }]
}
/** Above the offers: that there is nobody to film, and why the selected aircraft is not it. */
export function noDepartureWords(selected: Flight | undefined, now: Ms, { types }: Filters, catalog: Catalog, { shortName }: AirportPack): string {
  const who = typeFilterActive(types) ? `No ${typeFilterWords(types, catalog)} aircraft` : 'No aircraft'
  // whyNotDeparture is not told which airport this is.
  const why = selected && ` ${nameOf(selected)} is ${whyNotDeparture(selected, now).replace('from MSP', `from ${shortName}`)}.`
  return `${who} lined up or rolling on an ${shortName} runway right now.${why ?? ''}`
}

export type TakeoffPart = 'airline' | 'type' | 'route' | 'runway' | 'state' | 'altitude' | 'speed' | 'age' | 'estimate'
/** The lower third. No height before it flies; always the age of the report that all of it comes from. */
export function takeoffParts(flight: Flight, runway: string, now: Ms, pack: AirportPack): Partial<Record<TakeoffPart, string>> {
  const { position, takeoff, route, callsign, typeCode } = flight, phase = takeoff?.phase, speedKt = position.groundSpeedKt ?? 0
  const airline = (route.state === 'known' ? route.value.airline : undefined) ?? airlineOf(callsign?.value)
  // Only a route that begins here can be the one it flies now.
  const origin = route.state === 'known' && route.value.shows === 'route' ? route.value.origin : undefined
  const isFromHere = origin !== undefined && (origin.iata === pack.iata || origin.icao === pack.icao)
  const onSurface = position.ground === 'ground' || phase === 'roll' || phase === 'lineup', altitude = altitudeWords(position)
  // The wheels leave between two reports: said from the fast part of the roll until the climb is well under way.
  const isEstimate = (phase === 'roll' && speedKt >= 100) || (takeoff?.liftoff !== undefined && now - takeoff.liftoff.notAfter < 12 * SEC)
  return {
    ...(airline && { airline }), ...(typeCode && { type: typeCode.value }),
    route: isFromHere ? routeWords(flight, pack).text : `from ${pack.shortName}`,
    ...(runway && { runway: `Rwy ${runway} (inferred from its position)` }),
    ...(onSurface ? { state: phase === 'lineup' ? 'lined up' : phase === 'roll' ? 'take-off roll' : phase === 'rejected' ? 'slowing on the runway' : 'on the runway' }
      : altitude.label !== 'unknown' && { altitude: altitude.text }),
    speed: `${Math.round(speedKt)} kt`, age: `report ${Math.round(Math.max(0, ageOf(flight, now)) / SEC)} s old`,
    ...(isEstimate && { estimate: 'lift-off moment not observed: rotation drawn is an estimate' }),
  }
}

export type TakeoffEnding = 'finished' | 'lost' | 'rejected' | 'abandoned' | 'holding'
export const TAKEOFF_CARD_MS: Record<TakeoffEnding, Ms> = { finished: 4500, lost: 2500, rejected: 4000, abandoned: 3500, holding: 3500 }
/** The end card. `flight`: the last that was heard of it. "took off" only when the roll and then the climb were seen. */
export function takeoffCardWords(ending: TakeoffEnding, { name, runway, flight, rollSeen, now, startedAt }: { name: string; runway: string; flight: Flight; rollSeen: boolean; now: Ms; startedAt: Ms }, { timeZone }: AirportPack): string {
  const { takeoff, position } = flight, why = takeoff?.why || 'left the runway'
  switch (ending) {
    case 'lost': return `Lost contact with ${name} · no take-off recorded`
    case 'rejected': return `${name} · take-off rejected: ${why} · no departure`
    case 'abandoned': return `${name} · ${rollSeen ? 'roll abandoned' : 'did not take off'}: ${why} · no departure`
    case 'holding': return `${name} · still holding on Rwy ${runway} after 4 minutes`
  }
  const liftoff = takeoff?.liftoff, s = Math.max(0, Math.round((now - (liftoff?.notAfter ?? startedAt)) / SEC)), altitude = altitudeWords(position)
  return [
    name, movementWords('departure', { observed: liftoff !== undefined, ...(runway && { runway: { name: runway, relation: liftoff ? 'rolling' : 'likely' } }) }),
    takeoff && liftoff && `lift-off ${liftoffWords(takeoff, timeZone)}, at about ${Math.round(liftoff.groundSpeedKt)} kt`,
    altitude.label !== 'unknown' && `${altitude.text} after ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
  ].filter(Boolean).join(' · ')
}
