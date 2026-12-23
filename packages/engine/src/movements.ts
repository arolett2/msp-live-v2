// Landings and lift-offs as they are confirmed, and the partial clips either side of a gap. Ports movementStep in
// js/legs.js and movementDetector in server/history.mjs.
import { createField } from '@msp-live/model'
import type { AircraftId, AirportPack, Direction, LatLon, Movement, Ms } from '@msp-live/model'
import { climbSeen, pavementAt, TAKEOFF } from './takeoff.ts'

// Heights are above the field. The old rule had pressure altitudes that suit only MSP (2,900, 1,500 and 4,500 ft); these
// are the same heights there and also work at a high airport.
export const MOVEMENT = {
  shortGapMs: 5 * 60_000, longGapMs: 40 * 60_000, turnaroundMs: 4 * 60_000,
  airborneKt: 70, airborneFt: 659, surfaceNm: 2.5, samePlaceNm: 1, nearNm: 3, lowFt: 2059, gapClimbFt: 3659, stoppedKt: 2,
  clipAfterMs: 120_000,
} as const

export interface MovementSample {
  t: Ms; lat: number; lon: number
  onGround: boolean
  altFt?: number                       // altitude above sea level, as reported (pressure altitude first); absent on the ground
  groundSpeedKt: number
  verticalRateFpm?: number
  trackDeg?: number
  callsign?: string; registration?: string; typeCode?: string; category?: string
}
export interface MovementDetector {
  // The movement this report confirms, or an open clip it extends (same id, later `end`). Reports in time order.
  step(aircraftId: AircraftId, sample: MovementSample): Movement | undefined
  forget(aircraftId: AircraftId): void
  save(): unknown                      // plain JSON
}

// ---------------------------------------------------------------- wheels down, wheels up

// A sample's altitude is above sea level, as the source gave it; the limits in MOVEMENT are heights above the field.
export const aboveField = (sample: MovementSample, pack: Pick<AirportPack, 'elevationMslFt'>): MovementSample =>
  sample.altFt === undefined ? sample : { ...sample, altFt: sample.altFt - pack.elevationMslFt }

type Seen = Pick<MovementSample, 't' | 'lat' | 'lon' | 'onGround' | 'altFt'>
const seen = ({ t, lat, lon, onGround, altFt }: MovementSample): Seen => ({ t, lat, lon, onGround, ...(altFt === undefined ? {} : { altFt }) })

export interface WheelState {          // plain JSON
  prev?: Seen
  surface?: Seen                       // the last report on the ground, for a minute after it
  baseFt?: number                      // the first height reported after it
  flying?: boolean
}
export interface WheelEvent { direction: Direction; t: Ms; notBefore: Ms; at: LatLon } // `at`: where the ground was

const SURFACE_MEMORY_MS = 60_000

// One aircraft, one report. A height can be reported long before the wheels leave the runway, or at the gate, so a
// cleared ground flag alone is not a lift-off: the height the roll was reported at is kept until a climb is seen.
export const stepWheels = (state: WheelState, sample: MovementSample): WheelEvent | undefined => {
  if (state.prev && sample.t <= state.prev.t) return undefined
  if (state.prev && sample.t - state.prev.t > TAKEOFF.staleMs) {
    delete state.surface; delete state.prev; delete state.baseFt
    state.flying = false
  }
  const prev = state.prev, now = seen(sample)
  state.prev = now
  if (sample.onGround) {
    const landed = state.flying && prev && !prev.onGround && prev.altFt !== undefined && prev.altFt < MOVEMENT.lowFt
    state.surface = now
    delete state.baseFt
    state.flying = false
    return landed ? { direction: 'arrival', t: sample.t, notBefore: prev.t, at: now } : undefined
  }
  if (state.surface && prev) {
    if (state.baseFt === undefined && sample.altFt !== undefined) state.baseFt = sample.altFt
    if (sample.t - state.surface.t > SURFACE_MEMORY_MS) delete state.surface
    else if (sample.groundSpeedKt >= MOVEMENT.airborneKt && climbSeen(state.baseFt, sample.altFt, sample.verticalRateFpm)) {
      const at = state.surface
      delete state.surface
      state.flying = true
      return { direction: 'departure', t: sample.t, notBefore: prev.t, at }
    }
  }
  // First seen in flight: that can support a later landing, never a departure.
  if (!state.surface && ((sample.altFt ?? -Infinity) > MOVEMENT.airborneFt
    || (sample.groundSpeedKt >= MOVEMENT.airborneKt && (sample.verticalRateFpm ?? 0) < -300))) state.flying = true
  return undefined
}

// ---------------------------------------------------------------- movements

const GAP = {
  approachMs: 15_000, approachNm: 4,   // an approach worth playing was recorded, and it ended this near
  climbNm: 6, climbMs: 45_000,         // the climb was picked up this near, and was seen to climb this soon
} as const
const RUNWAY = { fromKt: 30, withinNm: 3, keptMs: 45_000 } as const // at taxi speed the direction means little
const MOST_TRACKS = 20_000

interface Track extends WheelState {   // plain JSON
  since: Ms                            // the start of the continuous recording
  names: string[]                      // callsigns of this flight, in the order they came
  runway?: { t: Ms; name: string }     // last aligned report
  climbing?: { baseFt: number; gapMs: number } // picked up in the air after a gap that began on the ground
  clip?: Movement                      // still being extended
  departure?: Movement                 // its last lift-off here, which later callsigns are added to
  landing?: { t: Ms; callsign?: string }
}

export const createMovementDetector = (pack: AirportPack, options: { simulated?: boolean; from?: unknown } = {}): MovementDetector & {
  // Lets go of every movement made so far, so that none is given again with a later end. For after a run through
  // recorded frames: those are up to 6 s apart, so the same landing has another time there, and so another id, than the
  // one that the history has from the live reports.
  closeClips(): void
} => {
  const field = createField(pack.center), simulated = options.simulated ?? false
  // The one heard longest ago is first.
  const tracks = new Map<AircraftId, Track>(options.from === undefined ? [] : structuredClone(options.from) as [AircraftId, Track][])

  const movement = (aircraftId: AircraftId, direction: Direction, partial: boolean, sample: MovementSample, times: Pick<Movement, 't' | 'notBefore' | 'since' | 'end'>, aliases: string[], callsign: string | undefined): Movement => ({
    id: `${aircraftId}.${times.t}.${direction}${simulated ? '.s' : ''}${partial ? '.partial' : ''}`,
    aircraftId, direction, partial, ...times, aliases: [...aliases], simulated,
    ...(callsign === undefined ? {} : { callsign }),
    ...(sample.registration === undefined ? {} : { registration: sample.registration }),
    ...(sample.typeCode === undefined ? {} : { typeCode: sample.typeCode }),
  })

  const step = (aircraftId: AircraftId, reported: MovementSample): Movement | undefined => {
    const sample = aboveField(reported, pack)
    const { t, callsign, groundSpeedKt, altFt } = sample
    if (sample.category === 'C1' || sample.category === 'C2') return undefined
    let track = tracks.get(aircraftId)
    if (track?.prev && t <= track.prev.t) return undefined
    if (!track?.prev || t - track.prev.t > MOVEMENT.longGapMs) {
      track = { since: t, names: [] }
      if (tracks.size >= MOST_TRACKS) tracks.delete(tracks.keys().next().value!)
    }
    tracks.delete(aircraftId)
    tracks.set(aircraftId, track)
    const prev = track.prev, gapMs = prev ? t - prev.t : 0, gap = gapMs > TAKEOFF.staleMs
    const awayNm = field.nmFromCenter(sample)

    let extended = false
    if (track.clip) {
      if (gap || t > track.clip.t + MOVEMENT.clipAfterMs) delete track.clip
      else { track.clip = { ...track.clip, end: t }; extended = true }
      if (track.clip && track.clip.id === track.departure?.id) track.departure = track.clip
    }

    let approach: Movement | undefined
    if (gap && prev) {
      // Keep a playable side of the gap. Never draw a flight through it.
      delete track.climbing
      if (gapMs <= MOVEMENT.shortGapMs && field.nmFromCenter(prev) < GAP.approachNm) {
        if (track.flying && sample.onGround && awayNm < MOVEMENT.surfaceNm && prev.altFt !== undefined && prev.altFt < MOVEMENT.lowFt
          && prev.t - track.since >= GAP.approachMs)
          approach = { ...movement(aircraftId, 'arrival', true, sample, { t: prev.t, notBefore: prev.t, since: track.since, end: prev.t }, track.names, track.names.at(-1)), gapMs }
        if (track.surface && field.nmFromCenter(track.surface) < MOVEMENT.surfaceNm && !sample.onGround && altFt !== undefined && altFt < MOVEMENT.gapClimbFt
          && groundSpeedKt >= MOVEMENT.airborneKt && awayNm < GAP.climbNm) track.climbing = { baseFt: altFt, gapMs }
      }
      track.since = t
      delete track.runway
      if (gapMs > MOVEMENT.shortGapMs) { track.names = []; delete track.departure }
    }

    // On the ground for a while, or renamed there: what follows belongs to the next flight.
    if (track.landing && sample.onGround && (t - track.landing.t > MOVEMENT.turnaroundMs || (callsign !== undefined && callsign !== track.landing.callsign))) {
      track.names = []
      track.since = t
      delete track.landing
    }
    if (callsign !== undefined && !track.names.includes(callsign)) track.names.push(callsign)

    const wheels = stepWheels(track, sample)
    if (groundSpeedKt >= RUNWAY.fromKt && awayNm < RUNWAY.withinNm && sample.trackDeg !== undefined) {
      const on = pavementAt(field, pack.runwayEnds, sample, sample.trackDeg)
      if (on && on.offHeadingDeg < TAKEOFF.alignDeg) track.runway = { t, name: on.end }
    }

    if (approach) return approach      // it ended at the gap: there is nothing to extend
    if (sample.onGround || t - track.since > GAP.climbMs) delete track.climbing
    if (track.climbing && groundSpeedKt >= MOVEMENT.airborneKt && climbSeen(track.climbing.baseFt, altFt, sample.verticalRateFpm)) {
      track.clip = { ...movement(aircraftId, 'departure', true, sample, { t, notBefore: t, since: track.since, end: t }, track.names, callsign ?? track.names.at(-1)), gapMs: track.climbing.gapMs }
      delete track.climbing
      return track.clip
    }
    if (wheels && field.nmFromCenter(wheels.at) < MOVEMENT.surfaceNm) {
      const { direction, notBefore } = wheels
      track.clip = {
        ...movement(aircraftId, direction, false, sample, { t, notBefore, since: track.since, end: t }, track.names, callsign),
        ...(track.runway && t - track.runway.t < RUNWAY.keptMs ? { runway: track.runway.name } : {}),
      }
      if (direction === 'departure') { track.departure = track.clip; delete track.landing }
      else { track.landing = { t, ...(callsign === undefined ? {} : { callsign }) }; delete track.departure }
      return track.clip
    }
    // A callsign that comes, or is corrected, after the lift-off still names that flight, also when its clip has ended.
    if (track.departure && !gap && !sample.onGround && callsign !== undefined && !track.departure.aliases.includes(callsign)) {
      const same = track.clip?.id === track.departure.id
      track.departure = { ...track.departure, aliases: [...track.departure.aliases, callsign] }
      if (same) track.clip = track.departure
      return track.departure
    }
    return extended ? track.clip : undefined
  }

  return {
    step,
    forget: (aircraftId) => { tracks.delete(aircraftId) },
    save: () => {
      // After the long gap a track is started anew anyway, so nothing is lost by leaving it out.
      const newest = Math.max(...[...tracks.values()].map((track) => track.prev!.t))
      return structuredClone([...tracks].filter(([, track]) => newest - track.prev!.t <= MOVEMENT.longGapMs))
    },
    closeClips: () => { for (const track of tracks.values()) { delete track.clip; delete track.departure } },
  }
}
