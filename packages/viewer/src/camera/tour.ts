// The Tour's plan: which seven beats, what each shows, and what is said about it. Chosen from what is really there.
import { createCatalog } from '@msp-live/engine/shared'
import type { AircraftId, AirportPack, Counts, Flight, HistoryIndex, Movement, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { NM_M, createField, localTimeWords, runwaysInUseWords } from '@msp-live/model'
import type { Traffic } from '../state/store.ts'
import { chooseArrival } from './arrival.ts'

export const BEATS = [
  { name: 'establishing', seconds: 12 }, { name: 'airspace', seconds: 16 }, { name: 'hero', seconds: 32 },
  { name: 'surface', seconds: 20 }, { name: 'runway', seconds: 15 }, { name: 'timelapse', seconds: 20 }, { name: 'return', seconds: 7 },
] as const
export type BeatName = (typeof BEATS)[number]['name']

export type Beat =
  | { name: 'establishing'; branch: 'orbit' }
  | { name: 'airspace'; branch: 'pull-back' }
  | { name: 'hero'; branch: 'arrival' | 'departure' | 'taxiing'; subject: AircraftId }
  | { name: 'hero'; branch: 'recorded-arrival'; subject: AircraftId; at: Ms; simulated: boolean }
  | { name: 'hero'; branch: 'terminal' }
  | { name: 'surface'; branch: 'moving' | 'parked'; subject: AircraftId }
  | { name: 'surface'; branch: 'empty' }
  | { name: 'runway'; branch: 'in-use' | 'default'; runway: string }
  | { name: 'timelapse'; branch: 'last-hour'; from: Ms; to: Ms; rate: number; simulated: boolean }
  | { name: 'timelapse'; branch: 'orbit' }
  | { name: 'return'; branch: 'first-view' }

export interface TourScene {
  traffic: Traffic | undefined; drawn: ReadonlyMap<AircraftId, DrawnPose>
  history: HistoryIndex | undefined; pack: AirportPack; now: Ms
  allowed?(flight: Flight): boolean    // the filters: what they hide is not picked. Absent: nothing is hidden
}

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN
const FRESH_MS = 15 * SEC
const ARRIVAL_NM = 15
const DEPARTURE = { nm: 15, belowFt: 5000, climbFpm: 197 } // 1 m/s
const FIELD_NM = 3
/** Over 40 kt it is on its take-off or landing roll and would leave an orbit within seconds. */
const TAXI_KT = { slowest: 3, fastest: 40, best: 15, likedFrom: 5, likedTo: 30 }
const RECORDED = { newerThanMs: 3 * HOUR, beforeMs: 100 * SEC, afterStartMs: 5 * SEC }
/** The time-lapse plays for 19.5 of the beat's 20 s; the rest is the dip. */
const LAPSE = { longestMs: HOUR, shortestMs: 20 * MIN, playedS: 19.5, slowest: 60 }
const UNKNOWN_SIZE_M = 30
const catalog = createCatalog()

/** Chosen when the beat starts, not when the Tour starts. */
export function chooseBeat(name: BeatName, scene: TourScene): Beat {
  switch (name) {
    case 'establishing': return { name, branch: 'orbit' }
    case 'airspace': return { name, branch: 'pull-back' }
    case 'hero': return chooseHero(scene)
    case 'surface': return chooseSurface(scene)
    case 'runway': return chooseRunway(scene)
    case 'timelapse': return chooseLapse(scene)
    case 'return': return { name, branch: 'first-view' }
  }
}

function chooseHero(scene: TourScene): Beat {
  const name = 'hero', arrival = arrivalOf(scene)
  if (arrival !== undefined) return { name, branch: 'arrival', subject: arrival }
  const departure = departureOf(scene)
  if (departure !== undefined) return { name, branch: 'departure', subject: departure }
  const { history, now } = scene, last = history?.lastPlayableArrival
  if (last && now - last.t < RECORDED.newerThanMs) {
    return { name, branch: 'recorded-arrival', subject: last.aircraftId, at: recordedStart(last), simulated: last.simulated }
  }
  const taxiing = movingOf(scene)
  return taxiing === undefined ? { name, branch: 'terminal' } : { name, branch: 'taxiing', subject: taxiing }
}
// Not before the aircraft is in the recording.
const recordedStart = ({ t, since }: Movement): Ms => Math.max(t - RECORDED.beforeMs, Math.min(t, since + RECORDED.afterStartMs))

function chooseSurface(scene: TourScene): Beat {
  const name = 'surface', moving = movingOf(scene)
  if (moving !== undefined) return { name, branch: 'moving', subject: moving }
  const parked = parkedOf(scene)
  return parked === undefined ? { name, branch: 'empty' } : { name, branch: 'parked', subject: parked }
}
function chooseRunway({ traffic, pack: { tour: { defaultRunway } } }: TourScene): Beat {
  const inUse = traffic?.runwaysInUse.map(({ name }) => name) ?? [], [first] = inUse
  return { name: 'runway', branch: first === undefined ? 'default' : 'in-use', runway: first === undefined || inUse.includes(defaultRunway) ? defaultRunway : first }
}
function chooseLapse({ history, now }: TourScene): Beat {
  const name = 'timelapse'
  if (history?.from !== undefined && history.to !== undefined && history.frames > 0) {
    const { to, frames, simulatedFrames } = history, from = Math.max(history.from, to - LAPSE.longestMs)
    if (to - from >= LAPSE.shortestMs && now - to < RECORDED.newerThanMs) {
      const rate = Math.max(LAPSE.slowest, Math.round((to - from) / SEC / LAPSE.playedS))
      return { name, branch: 'last-hour', from, to, rate, simulated: simulatedFrames >= frames }
    }
  }
  return { name, branch: 'orbit' }
}

// ---------------------------------------------------------------- the aircraft

const everyone = (): boolean => true
function arrivalOf({ traffic, drawn, pack, now, allowed = everyone }: TourScene): AircraftId | undefined {
  const best = chooseArrival(traffic?.flights.values() ?? [], pack, now, { allowed: (flight) => drawn.has(flight.aircraftId) && allowed(flight) })
  return best && best.distanceM <= ARRIVAL_NM * NM_M ? best.aircraftId : undefined // the nearest: any other is farther out
}
/** The one with the most of `score`. Only what is drawn can be filmed. */
function bestOf({ traffic, drawn, allowed = everyone }: TourScene, score: (flight: Flight) => number | undefined): AircraftId | undefined {
  let best: { id: AircraftId; score: number } | undefined
  for (const flight of traffic?.flights.values() ?? []) {
    if (flight.kind === 'vehicle' || !drawn.has(flight.aircraftId) || !allowed(flight)) continue
    const points = score(flight)
    if (points !== undefined && (!best || points > best.score)) best = { id: flight.aircraftId, score: points }
  }
  return best?.id
}
const isFresh = ({ position }: Flight, now: Ms): boolean => now - position.observedAt < FRESH_MS

/** A departure on its climb, the lowest first. */
function departureOf(scene: TourScene): AircraftId | undefined {
  const { nmFromCenter } = createField(scene.pack.center)
  return bestOf(scene, (flight) => {
    const { position, role } = flight, altitudeFt = position.altBaroFt ?? position.altGeomHaeFt
    if (!isFresh(flight, scene.now) || position.ground === 'ground' || role.value !== 'departing' || (position.verticalRateFpm ?? 0) < DEPARTURE.climbFpm) return undefined
    return altitudeFt === undefined || altitudeFt > DEPARTURE.belowFt || nmFromCenter(position) > DEPARTURE.nm ? undefined : -altitudeFt
  })
}
/** One taxiing on the field, not on a runway: a normal taxi speed first, the nearest to 15 kt. */
function movingOf(scene: TourScene): AircraftId | undefined {
  const { nmFromCenter } = createField(scene.pack.center)
  return bestOf(scene, (flight) => {
    const { position, phase } = flight, speed = position.groundSpeedKt ?? 0
    if (!isFresh(flight, scene.now) || position.ground !== 'ground' || speed < TAXI_KT.slowest || speed > TAXI_KT.fastest) return undefined
    if (phase.value === 'on-runway' || phase.value === 'takeoff-roll' || nmFromCenter(position) > FIELD_NM) return undefined
    return (speed >= TAXI_KT.likedFrom && speed <= TAXI_KT.likedTo ? 100 : 0) - Math.abs(speed - TAXI_KT.best)
  })
}
/** One standing on the field. Its age does not matter: a parked aircraft often sends nothing. Places are those of
 * antennas, so models of neighbours can stand in each other: one of those only if there is no other. */
function parkedOf(scene: TourScene): AircraftId | undefined {
  const { nmFromCenter } = createField(scene.pack.center)
  return bestOf(scene, (flight) => {
    const { position, typeCode } = flight, nm = nmFromCenter(position)
    if (position.ground !== 'ground' || (position.groundSpeedKt ?? 0) >= TAXI_KT.slowest || nm > FIELD_NM) return undefined
    return (typeCode ? 1 : 0) - nm / FIELD_NM - (touchesNeighbour(flight, scene) ? 10 : 0)
  })
}
function touchesNeighbour(flight: Flight, { traffic, pack }: TourScene): boolean {
  const { toXY } = createField(pack.center), here = toXY(flight.position), size = sizeM(flight)
  for (const other of traffic?.flights.values() ?? []) {
    if (other === flight || other.position.ground !== 'ground' || other.kind === 'vehicle') continue
    const there = toXY(other.position)
    if (Math.hypot(there.x - here.x, there.y - here.y) < (size + sizeM(other)) / 2) return true
  }
  return false
}
function sizeM({ typeCode, category }: Flight): number {
  const { lengthM = UNKNOWN_SIZE_M, spanM = UNKNOWN_SIZE_M } = catalog.info(typeCode?.value, category?.value)
  return Math.max(lengthM, spanM)
}

// ---------------------------------------------------------------- what is said

export interface TourSight {
  live: Traffic | undefined            // of now, also while a beat plays a recording
  pack: AirportPack; now: Ms
  passedMs: number                     // since the beat began
  subject?: { name: string; flight: Flight; pose: DrawnPose | undefined }
  replay?: { at: Ms; simulated: boolean } // what is on screen, while a recording plays
  someSimulated: boolean               // made-up traffic is somewhere in the history
  photo: boolean                       // the ground is a photo
  trails?: boolean                     // the switch for trails is on
}
export interface TourWords {
  caption: string
  third?: { title: string; sub: string; big?: boolean } // absent: the subject's own
  badge?: { text: string; simulated: boolean } // absent: the usual one
}

const COUNT_UP_MS = 2500
const NEAR_NM = 60

/** Everything is said again as the beat goes on, so it is true of the traffic at that moment. */
export function tourWords(beat: Beat, sight: TourSight): TourWords {
  const { live, pack, now, passedMs, subject, replay, someSimulated, photo, trails } = sight
  const { appName, shortName, timeZone, tour: { terminal } } = pack, clock = localTimeWords(now, timeZone, 'clock')
  const inUse = runwaysInUseWords(live?.runwaysInUse.map((runway) => runway.name) ?? []), total = live ? aircraftIn(live.counts) : 0
  const isQuiet = live !== undefined && live.counts.arriving + live.counts.departing === 0
  const adjective = live?.simulated ? 'simulated' : 'live', quiet = isQuiet ? 'quiet right now' : undefined
  const more = !live ? 'waiting for traffic' : total === 0 ? 'quiet skies: no aircraft in range' : isQuiet ? 'quiet right now: no arrivals or departures' : undefined
  const joined = (...parts: (string | false | undefined)[]): string => parts.filter(Boolean).join(' · ')

  switch (beat.name) {
    case 'establishing': return {
      caption: more === undefined ? '' : sentence(more),
      third: { title: `${pack.name} · ${clock}`, sub: joined(...(live ? countParts(live.counts, Math.min(1, passedMs / COUNT_UP_MS)) : []), more) },
    }
    case 'airspace': {
      const { nmFromCenter } = createField(pack.center)
      const near = [...live?.flights.values() ?? []].filter(({ kind, position }) => kind !== 'vehicle' && nmFromCenter(position) <= NEAR_NM).length
      return {
        caption: joined('Range rings at 5, 10, 20 and 40 nm', quiet),
        third: { title: live ? `${near} aircraft within ${NEAR_NM} nm` : `The airspace around ${shortName}`, sub: joined(inUse || 'No landings seen in the last 20 minutes', more) },
      }
    }
    case 'hero': switch (beat.branch) {
      case 'arrival': case 'departure': case 'taxiing': return { caption: doing(beat.branch, subject) }
      case 'recorded-arrival': return { caption: `Replay: ${subject?.name ?? 'an arrival'}, recorded earlier${beat.simulated ? ' (simulated history)' : ''}` }
      case 'terminal': {
        const said = !live ? 'Waiting for traffic' : total === 0 ? 'Quiet skies right now: no aircraft in range' : `${isQuiet ? 'Quiet right now: ' : ''}${total} aircraft in range`
        return { caption: said, third: { title: terminal.name, sub: said } }
      }
    }
    // falls through: every branch above returns
    case 'surface': switch (beat.branch) {
      case 'moving': return { caption: isLost(subject) || speedOf(subject) < TAXI_KT.slowest ? doing('taxiing', subject) : `${subject!.name} on the move: ${adjective} aircraft trail a short streak` }
      case 'parked': return { caption: joined(`${sentence(adjective)} aircraft glow${photo ? '; planes in the photo are old' : ''}`, quiet) }
      default: {
        // The filters may hide those that are there.
        const none = live?.counts.ground === 0
        return {
          caption: none ? `${isQuiet ? 'Quiet right now: no' : 'No'} ${adjective} aircraft on the ground` : `The ramp at ${terminal.name}`,
          third: { title: `The ramp at ${terminal.name}`, sub: joined(quiet && sentence(quiet), photo ? `${sentence(adjective)} aircraft glow and have a ring; planes in the photo are old` : undefined) },
        }
      }
    }
    case 'runway': return {
      caption: beat.branch === 'in-use' ? `Short final, runway ${beat.runway}` : joined(`Runway ${beat.runway}`, quiet),
      third: { title: `Runway ${beat.runway}`, sub: joined(inUse || 'No landings seen in the last 20 minutes', beat.branch === 'default' ? quiet : undefined) },
    }
    case 'timelapse': {
      if (beat.branch === 'orbit') return {
        caption: joined(`${shortName} from above`, quiet),
        third: { title: pack.name, sub: joined(`${pack.geometry.runways.length} runways`, `${pack.geometry.gates.length} gates`, quiet) },
      }
      const minutes = Math.round((beat.to - beat.from) / MIN), what = `${minutes >= 55 ? 'Last hour' : `Last ${minutes} minutes`} in 20 seconds`
      return {
        caption: `${what}${beat.simulated ? ' (simulated history)' : someSimulated ? ' (includes simulated history)' : ''}`,
        third: { title: localTimeWords(replay?.at ?? beat.from, timeZone, 'clock'), sub: joined(what, trails && 'trails show 15 minutes'), big: true },
        ...(replay ? { badge: { text: `${replay.simulated ? 'SIMULATED ' : ''}REPLAY · ${beat.rate}x`, simulated: replay.simulated } } : {}),
      }
    }
    case 'return': return {
      caption: joined(live?.simulated ? 'Back to the simulation' : 'Back to live', quiet),
      third: { title: appName, sub: joined(`${live?.simulated ? 'Simulated traffic at' : 'Live from'} ${shortName}`, clock, more) },
    }
  }
}
const speedOf = (subject: TourSight['subject']): number => subject?.flight.position.groundSpeedKt ?? 0
const isLost = (subject: TourSight['subject']): boolean => !subject?.pose
/** What it does now, which is not always what it did when the beat began. */
function doing(branch: 'arrival' | 'departure' | 'taxiing', subject: TourSight['subject']): string {
  if (!subject) return ''
  const { name, pose, flight } = subject
  if (!pose) return `Lost contact with ${name}`
  if (branch === 'departure') return `${name} climbing out`
  if (branch === 'taxiing') return `${name} ${speedOf(subject) < TAXI_KT.slowest ? 'on the ground' : 'taxiing'}`
  return `${name} ${flight.landedHere ? 'has landed' : flight.goAround ? 'going around' : pose.onSurface ? 'touching down' : 'on final'}`
}
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)
const aircraftIn = ({ arriving, departing, ground, passing }: Counts): number => arriving + departing + ground + passing
const countParts = (counts: Counts, share: number): string[] =>
  ([['↓', 'arriving', 'arriving'], ['↑', 'departing', 'departing'], ['•', 'ground', 'on ground'], ['→', 'passing', 'passing']] as const)
    .map(([sign, key, word]) => `${sign} ${Math.round(counts[key] * share)} ${word}`)
