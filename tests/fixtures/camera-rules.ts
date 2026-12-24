// Invented flights, poses and recordings for the cameras' rules (CAM-*, in Node). Nothing here is recorded. Distances are
// laid out with the flat-earth steps of resolving.ts, not with the code under test, so limits are tried a little to
// each side of the number and never on it.
import assert from 'node:assert/strict'
import type { AcceptedPosition, AircraftId, Counts, Flight, HistoryIndex, Movement, Ms, Phase, Role, RunwayEnd, RunwayFact, TakeoffState } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import type { ArrivalProgress, FilmState, TakeoffProgress, TourScene, Traffic } from '@msp-live/viewer'
import { testPack } from '../harness/index.ts'
import { FEED, MIN, NM, SEC, START, accepted, move, onCentreline, seen } from './resolving.ts'

export const pack = testPack('kmsp')
export const NOW: Ms = START
const FT = 0.3048

export const endNamed = (name: string): RunwayEnd => {
  const end = pack.runwayEnds.find((one) => one.name === name)
  assert.ok(end, `the pack has runway ${name}`)
  return end
}
export const idOf = (n: number): AircraftId => `icao:c0${(0x100 + n).toString(16).padStart(4, '0')}`

export interface Made {
  id?: AircraftId; at: { lat: number; lon: number }; role?: Role; phase?: Phase; ground?: boolean
  heightM?: number; climbMs?: number; speedKt?: number; trackDeg?: number; ageMs?: Ms
  runway?: string | undefined; relation?: RunwayFact['relation']; type?: string; callsign?: string; kind?: Flight['kind']
  takeoff?: TakeoffState; landedHere?: boolean
}
export const flight = (made: Made): Flight => {
  const { id = idOf(1), at, ground = false, heightM = 0, climbMs = 0, speedKt = ground ? 0 : 140, trackDeg = 0, ageMs = 1000, runway, relation = 'aligned', kind = 'jet' } = made
  const observedAt = NOW - ageMs, unknown = { state: 'unknown', reason: 'pending' } as const
  const more: Partial<AcceptedPosition> = ground
    ? { ground: 'ground', groundSpeedKt: speedKt, trackDeg }
    : { ground: 'air', groundSpeedKt: speedKt, trackDeg, altBaroFt: pack.elevationMslFt + heightM / FT, verticalRateFpm: (climbMs / FT) * 60 }
  const phase = made.phase ?? (ground ? (speedKt > 3 ? 'taxiing' : 'stopped') : climbMs < -1 ? 'descending' : climbMs > 1 ? 'climbing' : 'level')
  return {
    aircraftId: id, kind, position: accepted(observedAt, at, more), held: false,
    ...(made.callsign === undefined ? {} : { callsign: { value: made.callsign, basis: 'reported', source: FEED, asOf: observedAt } }),
    typeCode: { value: made.type ?? 'A320', basis: 'reported', source: FEED, asOf: observedAt }, category: { value: 'A3', basis: 'reported', source: FEED, asOf: observedAt },
    role: seen(made.role ?? (kind === 'vehicle' ? 'vehicle' : ground ? 'ground' : 'passing'), observedAt), phase: seen(phase, observedAt),
    goAround: false, liftedOffHere: false, landedHere: made.landedHere ?? false,
    runway: runway === undefined ? { state: 'unknown', reason: 'not-applicable' } : { state: 'known', ...seen({ name: runway, relation }, observedAt) },
    ...(made.takeoff ? { takeoff: made.takeoff } : {}), route: unknown, schedule: unknown, gate: unknown, conflicts: [],
  }
}

// On a 3 degree path to a runway end, `nm` before its threshold.
export const onFinal = (nm: number, made: Partial<Made> & { end?: string } = {}): Flight => {
  const { end = '30L', ...more } = made, to = endNamed(end)
  return flight({ at: onCentreline(to, nm * NM), role: 'arriving', climbMs: -3.7, heightM: 15 + nm * NM * 0.0524, trackDeg: to.trueBearingDeg, runway: end, ...more })
}
// On the runway, `alongM` past the threshold, with what the engine says of its take-off.
export const onRunway = (takeoff: Pick<TakeoffState, 'phase'> & Partial<TakeoffState>, made: Partial<Made> & { end?: string; alongM?: number } = {}): Flight => {
  const { end = '30L', alongM = 60, ...more } = made, from = endNamed(end)
  return flight({
    at: onCentreline(from, -alongM), ground: true, trackDeg: from.trueBearingDeg, runway: end, relation: takeoff.phase === 'roll' ? 'rolling' : 'on',
    phase: takeoff.phase === 'roll' ? 'takeoff-roll' : 'on-runway', role: takeoff.phase === 'roll' ? 'departing' : 'ground', takeoff: { runway: end, why: 'aligned on the runway', ...takeoff }, ...more,
  })
}
// Just off the runway: in the air, climbing, `nm` past the threshold it began at.
export const climbing = (takeoff: Pick<TakeoffState, 'phase'> & Partial<TakeoffState>, nm: number, made: Partial<Made> & { end?: string } = {}): Flight => {
  const { end = '30L', ...more } = made, from = endNamed(end)
  return flight({
    at: onCentreline(from, -nm * NM), heightM: 200, climbMs: 10, speedKt: 165, trackDeg: from.trueBearingDeg, runway: end, relation: 'rolling', role: 'departing',
    takeoff: { runway: end, why: 'climb seen after the roll', ...takeoff }, ...more,
  })
}

export const pose = (more: Partial<DrawnPose> = {}): DrawnPose => ({
  aircraftId: idOf(1), lat: pack.center.lat, lon: pack.center.lon, wheelHeightM: 0, trackingHeightM: 3, headingDeg: 301, pathPitch: 0, attitude: 0,
  groundSpeedKt: 140, onSurface: false, gearDown: true, ageS: 1, fade: 1, coastEnded: false, ...more,
})
// The pose of a flight where its last report puts it.
export const drawnAt = ({ aircraftId, position }: Flight): DrawnPose => pose({
  aircraftId, lat: position.lat, lon: position.lon, onSurface: position.ground === 'ground', groundSpeedKt: position.groundSpeedKt ?? 0, headingDeg: position.trackDeg ?? 0,
})

// ---------------------------------------------------------------- where a camera is

export const arriving = (shot: ArrivalProgress['shot'], nm: number, more: Partial<Omit<ArrivalProgress, 'pose'>> & { pose?: Partial<DrawnPose> } = {}): ArrivalProgress => {
  const { pose: drawn, ...rest } = more
  return { shot, distanceM: nm * NM, flight: onFinal(Math.max(0, nm)), reportAgeMs: 1000, ...rest, pose: pose({ wheelHeightM: 100, trackingHeightM: 103, ...drawn }) }
}
export const departing = (shot: TakeoffProgress['shot'], of: Flight | undefined, more: Partial<Omit<TakeoffProgress, 'pose'>> & { pose?: Partial<DrawnPose> } = {}): TakeoffProgress => {
  const { pose: drawn, ...rest } = more
  return { shot, flight: of, now: NOW, startedAt: NOW - 30 * SEC, rollSeen: true, distanceNm: 0.5, ...rest, pose: pose({ onSurface: of?.position.ground === 'ground', ...drawn }) }
}
export const filming = (camera: FilmState['camera'], shot = 'chase', subject = idOf(1)): FilmState => ({ camera, shot, subject, close: true })

// ---------------------------------------------------------------- what was recorded

export const movement = (direction: Movement['direction'], t: Ms, more: Partial<Movement> = {}): Movement => ({
  id: `${idOf(9)}.${t}.${direction}`, aircraftId: idOf(9), direction, partial: false, t, notBefore: t - 5 * SEC, since: t - 20 * MIN, end: t + 5 * MIN,
  callsign: 'DAL909', aliases: ['DAL909'], typeCode: 'A321', runway: '30L', simulated: false, ...more,
})
export const history = (more: Partial<HistoryIndex> = {}): HistoryIndex => ({
  apiVersion: 1, airport: pack.id, mode: 'live', serverNow: NOW, enabled: true, from: NOW - 3 * 60 * MIN, to: NOW - 10 * SEC, frames: 2000, simulatedFrames: 0, buckets: [], movements3h: 1, ...more,
})

export const traffic = (flights: Flight[], runwaysInUse: string[] = []): Traffic => {
  const counts: Counts = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
  for (const one of flights) counts[one.role.value]++
  return {
    kind: 'live', simulated: false, at: NOW, flights: new Map(flights.map((one) => [one.aircraftId, one])), counts,
    runwaysInUse: runwaysInUse.map((name) => ({ name, lastEvidenceAt: NOW - MIN, basis: 'inferred' })),
  }
}
export const scene = (flights: Flight[], more: Partial<TourScene> & { inUse?: string[] } = {}): TourScene => {
  const { inUse, ...rest } = more
  return { traffic: traffic(flights, inUse), drawn: new Map(flights.map((one) => [one.aircraftId, drawnAt(one)])), history: undefined, pack, now: NOW, ...rest }
}
// A place on the field away from every runway: `eastM` along a line of stands near Terminal 1.
export const stand = (eastM: number, northM = 0): { lat: number; lon: number } => {
  const [lon, lat] = pack.tour.terminal.at
  return move(move({ lat, lon }, 90, eastM), 0, northM)
}
