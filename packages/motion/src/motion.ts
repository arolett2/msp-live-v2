// Moves every drawn aircraft one frame at a time. Holds what has to persist between frames (corrections, drawn
// touchdown, attitude); never changes a Flight. The viewer calls it from its one frame function; Node tests call it
// with made-up flights and times.
import type { AcceptedPosition, AircraftId, AircraftKind, AirportPack, Field, Flight, LatLon, Ms } from '@msp-live/model'
import { FT_M, KT_MS, createField, drawnHeightM, runwayOffset } from '@msp-live/model'
import { coastAt, planCoast } from './coast.ts'
import type { CoastPlan, CoastPose } from './coast.ts'
import { airAttitude, approachHeight, gearDown, rotationAttitude, rotationSpeedKt, settleAttitude, trackingHeight } from './pose.ts'
import { acceleration, ageFade, predict, predictionS, reportedHeight } from './predict.ts'
import { approachEnd } from './runway.ts'
import { verticalMps } from './units.ts'

/** What motion needs to know about the aircraft's type. The model that is drawn does not matter here. */
export interface Traits {
  generic: string                      // the catalog's shape name, 'narrowbody', 'heli', ...
}

export interface DrawnPose {
  readonly aircraftId: AircraftId
  readonly lat: number; readonly lon: number
  readonly wheelHeightM: number        // lowest wheel above the field, never negative
  readonly trackingHeightM: number     // the point that icons, labels and cameras use
  readonly headingDeg: number
  readonly pathPitch: number           // flight path angle, radians, eased
  readonly attitude: number            // body pitch, radians, nose up positive
  readonly groundSpeedKt: number       // the estimate's while coasting, else the report's
  readonly onSurface: boolean          // drawn on the ground, which can be before a report says so
  readonly gearDown: boolean
  readonly ageS: number                // since the last report
  readonly fade: number                // 0.2 to 1
  readonly touchdownDrawnAt?: Ms       // a drawn event, never proof of a landing
  readonly rotationDrawnAt?: Ms
  readonly estimate?: {                // present only while the filmed aircraft coasts
    readonly sinceMs: number; readonly runway: string; readonly onSurface: boolean; readonly altMslFt: number
  }
  readonly coastEnded: boolean         // it coasted the full 45 s and now holds
}

export interface MotionFrame {
  now: Ms                              // the shown clock: live time, or the replay's
  jump: boolean                        // after a long hidden tab, a seek, or a switch between live and replay: no gliding
  easeFast: boolean                    // the first data after an outage, found by the viewer's recovery watch: ease in about 1 s, not over the 2 s fade
  feedFailing: boolean
  filmed?: { aircraftId: AircraftId; mayCoast: boolean; runway?: string } // mayCoast is false for a departure
}

export interface Motion {
  /** The whole shown state after it changed. New reports are told by `position.observedAt`. An aircraft no longer in
   * `flights` is dropped, except the filmed one, which stays for up to 45 s after its last report. */
  setFlights(flights: ReadonlyMap<AircraftId, Flight>, traits: (flight: Flight) => Traits): void
  step(frame: MotionFrame): void
  readonly drawn: ReadonlyMap<AircraftId, DrawnPose>
  /** Forget everything: a replay opened, closed or was moved. */
  reset(): void
}

type Pack = Pick<AirportPack, 'center' | 'elevationMslFt' | 'ellipsoidHeightM' | 'runwayEnds'>
interface Place extends LatLon { heightM: number }

const FILM_S = 45                      // how long the filmed aircraft is kept, and may coast, after its last report
const APPROACH_BELOW_M = 160           // no aircraft higher than this is drawn onto the standard approach
const DELAYS_KEPT = 10
const SINKS_S = 0.2                    // time constant of the height after a ground report, twice in a row
const NOTHING: Place = { lat: 0, lon: 0, heightM: 0 }

interface State {
  // from the reports
  position: AcceptedPosition
  kind: AircraftKind
  generic: string
  inFlights: boolean
  heldDown: boolean
  heightM: number; onSurface: boolean  // what the last report puts it at
  speedKt: number
  speedingUp: boolean
  accelerationMps2: number
  delaysS: number[]                    // of its last reports, the newest last
  trackDeg?: number | undefined; noseDeg?: number | undefined // the last ones known
  handover: boolean                    // the target has changed since the last frame
  lowest?: { heightM: number; geometric: boolean } | undefined // of the airborne reports since it touched down

  // drawn
  drawnBefore: boolean
  at: LatLon; wheelHeightM: number; headingDeg: number; pathPitch: number; attitude: number
  wasSurface: boolean
  gear: boolean
  target: Place; rate: Place; offset: Place; mode: 'predicted' | 'coasting' | 'holding'
  contact: boolean                     // the wheels were drawn touching the runway before a ground report
  touchdownAt?: Ms | undefined; touchdownAttitude?: number | undefined
  rotationAt?: Ms | undefined
  liftoffAt?: Ms | undefined
  climbedAway: boolean                 // since a lift-off, until it is high or off the runway: no approach is drawn
  leftClimbing: boolean                // why it left the ground: climbing, or it was never down
  plan?: CoastPlan | undefined
  hold?: (Place & { onSurface: boolean }) | undefined // where the coast left it
  coastEnded: boolean
}

export function createMotion(pack: Pack): Motion {
  const field = createField(pack.center)
  const states = new Map<AircraftId, State>(), drawn = new Map<AircraftId, DrawnPose>()
  let lastNow: Ms | undefined

  return {
    drawn,
    setFlights(flights, traits) {
      for (const [id, state] of states) state.inFlights = flights.has(id)
      for (const [id, flight] of flights) {
        const { position, phase, takeoff, kind } = flight, { generic } = traits(flight)
        const heldDown = phase.value === 'takeoff-roll' || takeoff?.phase === 'lineup' || takeoff?.phase === 'roll'
        const state = states.get(id)
        if (!state) states.set(id, firstSeen(pack, position, kind, generic, heldDown))
        else {
          state.kind = kind; state.generic = generic
          if (state.position.observedAt !== position.observedAt || state.heldDown !== heldDown) takeReport(field, pack, state, position, heldDown)
        }
      }
    },
    step(frame) {
      const { now, filmed } = frame
      const elapsedS = lastNow === undefined ? 0 : Math.min(2, Math.max(0, (now - lastNow) / 1000))
      lastNow = now
      for (const [id, state] of states) {
        const film = filmed?.aircraftId === id ? filmed : undefined
        if (!state.inFlights && !(film && now - state.position.observedAt <= FILM_S * 1000)) { states.delete(id); drawn.delete(id) }
        else drawn.set(id, { aircraftId: id, ...draw(field, pack, state, frame, film, elapsedS) })
      }
    },
    reset() { states.clear(); drawn.clear(); lastNow = undefined },
  }
}

// ---------------------------------------------------------------- a report arrives

function firstSeen(pack: Pack, position: AcceptedPosition, kind: AircraftKind, generic: string, heldDown: boolean): State {
  const { heightM, onSurface } = reportedHeight(position, pack, { onSurface: false }, heldDown), { lat, lon } = position
  const facing = directions(position, onSurface, {})
  return {
    position, kind, generic, inFlights: true, heldDown, heightM, onSurface, speedKt: position.groundSpeedKt ?? 0, speedingUp: false,
    accelerationMps2: 0, delaysS: [lagOf(position)], handover: false, ...facing,
    drawnBefore: false, at: { lat, lon }, wheelHeightM: heightM, headingDeg: facing.noseDeg ?? 0, pathPitch: 0, attitude: 0, wasSurface: onSurface, gear: false,
    target: NOTHING, rate: NOTHING, offset: NOTHING, mode: 'predicted', contact: false, climbedAway: false, leftClimbing: true, coastEnded: false,
  }
}

const lagOf = (position: AcceptedPosition): number => Math.max(0, position.receivedAt - position.observedAt) / 1000

// On the ground the nose is its heading, in the air its track. Standing still, a track says nothing.
function directions(position: AcceptedPosition, onSurface: boolean, before: Pick<State, 'trackDeg' | 'noseDeg'>): Pick<State, 'trackDeg' | 'noseDeg'> {
  const { trackDeg, trueHeadingDeg, groundSpeedKt = 0 } = position
  const nose = onSurface ? trueHeadingDeg ?? trackDeg : trackDeg ?? trueHeadingDeg
  const usable = !onSurface || groundSpeedKt > 2 || before.noseDeg === undefined || trueHeadingDeg !== undefined
  const noseDeg = (usable ? nose : undefined) ?? before.noseDeg
  return { noseDeg, trackDeg: trackDeg ?? noseDeg }
}

function takeReport(field: Field, pack: Pack, state: State, position: AcceptedPosition, heldDown: boolean): void {
  const before = state.position, wasOnSurface = state.handover ? state.onSurface : state.wasSurface, isNew = before.observedAt !== position.observedAt
  let { heightM, onSurface } = reportedHeight(position, pack, { onSurface: wasOnSurface }, heldDown)
  state.leftClimbing = true
  if (wasOnSurface && state.touchdownAt !== undefined && position.ground !== 'ground') {
    const left = leavesRunway(field, pack, state, position)
    if (!left) { heightM = 0; onSurface = true }
    state.leftClimbing = left !== 'elsewhere'
  }
  if (!onSurface) { state.contact = false; state.lowest = undefined }
  Object.assign(state, { position, heldDown, heightM, onSurface, handover: true })
  if (!isNew) return

  const speedKt = position.groundSpeedKt ?? 0
  // On the ground only: in the air the speed changes slowly and the noise of reports is larger than the change.
  state.accelerationMps2 = state.mode !== 'coasting' && (onSurface || wasOnSurface) ? acceleration(before, position) : 0
  state.speedingUp = speedKt > state.speedKt
  state.speedKt = speedKt
  state.delaysS = [...state.delaysS.slice(1 - DELAYS_KEPT), lagOf(position)]
  const aimless = state.noseDeg === undefined
  Object.assign(state, directions(position, onSurface, state))
  if (aimless) state.headingDeg = state.noseDeg ?? 0
  if (position.movedAt !== before.movedAt) { state.plan = undefined; state.hold = undefined; state.coastEnded = false }
}

// Does an airborne report end a touchdown, if it is 15 m up or climbs? After it the ground flag can be 10 s late and the
// pressure altitude tens of metres too high, so only a climb does, or flying on where there is no runway.
function leavesRunway(field: Field, pack: Pack, state: State, position: AcceptedPosition): 'climbing' | 'elsewhere' | undefined {
  const heightM = drawnHeightM(position, pack), geometric = position.altGeomHaeFt !== undefined, up = verticalMps(position), speedKt = position.groundSpeedKt ?? 0
  // The same signs as a lift-off: a rate, or 60 ft gained. Heights of two kinds are never compared.
  if (up > 1.5 && speedKt > 80 || up >= 2.54) return 'climbing'
  if (heightM !== undefined) {
    if (state.lowest?.geometric !== geometric || heightM < state.lowest.heightM) state.lowest = { heightM, geometric }
    if (heightM >= state.lowest.heightM + 18.288) return 'climbing'
  }
  if (speedKt <= 60 || position.trackDeg === undefined) return undefined
  const here = predict(position, 0, true, 0, Math.min(8, lagOf(position)))
  const over = pack.runwayEnds.some((end) => {
    const { alongM, acrossM, offHeadingDeg } = runwayOffset(field, end, here, position.trackDeg)
    return offHeadingDeg! <= 20 && acrossM <= 120 && alongM >= 0 && alongM <= end.lengthM
  })
  return over ? undefined : 'elsewhere'
}

// ---------------------------------------------------------------- a frame is drawn

// How long the last report is carried on. The delay known of an aircraft is the longest of its last reports: with the last
// one's alone, reports 5 s apart and unevenly late (0.5 to 4.5 s) stopped it in the middle of its rollout and then let it
// leap. Taxiing keeps the last one's, because there an old track leads off the taxiway.
function predictedFor(state: State, ageS: number): number {
  const { onSurface, speedKt, delaysS } = state
  return predictionS(ageS, onSurface, onSurface && speedKt < 30 ? delaysS.at(-1)! : Math.max(...delaysS), speedKt)
}

// The filmed arrival through a gap: from where normal prediction ends, until 45 s after the report that last moved it.
function coastOf(field: Field, pack: Pack, state: State, now: Ms, film: MotionFrame['filmed']): CoastPose | undefined {
  const { position } = state, sinceS = (now - position.movedAt) / 1000, predictedS = predictedFor(state, Infinity)
  if (!film?.mayCoast || sinceS <= predictedS || sinceS > FILM_S) {
    // It holds where the estimate left it, and does not glide back to the old report. (A new report has cleared the plan.)
    if (state.plan) {
      state.hold = { ...state.at, heightM: state.wheelHeightM, onSurface: state.wasSurface }
      state.coastEnded = sinceS > FILM_S
    }
    state.plan = undefined
    return undefined
  }
  if (!state.plan) {
    const end = pack.runwayEnds.find(({ name }) => name === film.runway)
    if (!end || state.trackDeg === undefined) return undefined
    const start = {
      at: { lat: position.lat, lon: position.lon }, heightM: state.heightM, onSurface: state.onSurface,
      groundSpeedKt: state.speedKt, trackDeg: state.trackDeg, verticalMps: verticalMps(position),
    }
    // Where it lands comes from the pressure altitude: the geometric one put recorded arrivals too short.
    const pressureM = position.altBaroFt === undefined ? start.heightM : (position.altBaroFt - pack.elevationMslFt) * FT_M
    const plan = planCoast(field, { ...start, heightM: pressureM }, end)
    if (!plan) return undefined
    state.plan = { ...plan, start }
    state.hold = undefined
  }
  return coastAt(field, state.plan, sinceS, sinceS - predictedS)
}

function draw(field: Field, pack: Pack, state: State, frame: MotionFrame, film: MotionFrame['filmed'], elapsedS: number): Omit<DrawnPose, 'aircraftId'> {
  const { now } = frame, { position } = state, winged = state.kind !== 'heli' && state.kind !== 'vehicle'
  const there = frame.jump || !state.drawnBefore, dt = Math.min(0.25, elapsedS)
  const part = (seconds: number): number => (there ? 1 : 1 - Math.exp(-dt / seconds)) // of the way, in this frame
  const ageS = Math.max(0, (now - position.observedAt) / 1000)

  const coast = coastOf(field, pack, state, now, film), { hold } = state
  const onSurface = state.contact || (coast ?? hold ?? state).onSurface
  const speedKt = coast?.groundSpeedKt ?? state.speedKt, up = coast?.verticalMps ?? verticalMps(position)
  const target: Place = coast ?? hold
    ?? predict({ ...position, ...(state.trackDeg === undefined ? {} : { trackDeg: state.trackDeg }) }, state.heightM, state.onSurface, state.accelerationMps2,
      predictedFor(state, ageS))

  if (state.touchdownAt === undefined && !state.wasSurface && (coast ? coast.onSurface : position.ground === 'ground')) state.touchdownAt = now // landed without a drawn contact
  if (state.wasSurface && !onSurface) {
    state.liftoffAt = now
    state.climbedAway = state.leftClimbing
    state.touchdownAt = state.touchdownAttitude = undefined
    // The reports jumped past the rotation speed: the nose rises now, and the wheels leave 1.5 s later.
    if (state.climbedAway && winged && state.rotationAt === undefined) { state.rotationAt = now; state.liftoffAt += 1500 }
  }
  if (state.liftoffAt !== undefined && now - state.liftoffAt > (onSurface ? 1000 : 30_000)) state.liftoffAt = undefined
  state.wasSurface = onSurface

  // ---- height: the ground, the reported one, or near a runway the standard approach
  let heightM = onSurface ? 0 : Math.max(0, target.heightM), approaching = false
  const approach = !onSurface && !coast && !hold && heightM < APPROACH_BELOW_M && winged && state.trackDeg !== undefined
    ? approachEnd(field, pack.runwayEnds, target, state.trackDeg) : undefined
  if (!approach) state.climbedAway = false
  else if (up <= 1 && !state.climbedAway) { heightM = approachHeight(heightM, approach.offset.alongM); approaching = true }
  let leaving = false
  if (!onSurface && state.liftoffAt !== undefined) {
    // The wheels leave over 2.5 s, not in one step; longer when the first climbing report is already 50 to 80 m up.
    const u = Math.min(1, Math.max(0, now - state.liftoffAt) / Math.max(2500, Math.min(8000, (heightM / 12) * 1000)))
    heightM *= u * u * (3 - 2 * u)
    leaving = u < 1
  }

  // ---- place. A new report never lands exactly where prediction had put the aircraft. Easing straight onto it changed
  // the drawn speed by a third at every report, and drew some steps backwards. So the difference is carried as an offset
  // that fades over 2 s. (After an outage it would be kilometres: then it is eased in about 1 s instead.)
  const mode = coast ? 'coasting' : hold ? 'holding' : 'predicted', { rate, offset } = state
  // At the 180th meridian: the turn of longitude nearest to where it is drawn.
  const next: Place = { lat: target.lat, lon: target.lon - 360 * Math.round((target.lon - state.at.lon) / 360), heightM }
  if (there || mode === 'holding' || (frame.easeFast && state.mode !== 'coasting')) state.offset = NOTHING
  else if (state.handover || state.mode !== mode) {
    const carried = (key: keyof Place): number => offset[key] + state.target[key] + rate[key] * elapsedS - next[key]
    state.offset = { lat: carried('lat'), lon: carried('lon'), heightM: carried('heightM') }
  } else if (elapsedS > 0) {
    const speed = (key: keyof Place): number => (next[key] - state.target[key]) / elapsedS
    state.rate = { lat: speed('lat'), lon: speed('lon'), heightM: speed('heightM') }
  }
  state.target = next; state.mode = mode; state.handover = false
  const fades = Math.exp(-dt / 2)
  // On the ground the last metres of height go in about a second: a landing short of the drawn touchdown is told while
  // the wheels are still up to 4 m high.
  state.offset = { lat: state.offset.lat * fades, lon: state.offset.lon * fades, heightM: state.offset.heightM * (onSurface ? Math.exp(-dt / SINKS_S) : fades) }
  const k = part(0.45)
  state.at = { lat: state.at.lat + (next.lat + state.offset.lat - state.at.lat) * k, lon: state.at.lon + (next.lon + state.offset.lon - state.at.lon) * k }
  state.wheelHeightM = Math.max(0, state.wheelHeightM + (heightM + state.offset.heightM - state.wheelHeightM) * (onSurface ? part(SINKS_S) : k))
  // The wheels reach the runway, often seconds before the first ground report. It then stays down: see leavesRunway.
  if (approaching && !leaving && state.wheelHeightM < 0.03 && heightM < 0.03) { state.contact = true; state.touchdownAt = now }

  // ---- direction and pitch
  if (state.noseDeg !== undefined) state.headingDeg = (state.headingDeg + ((((state.noseDeg - state.headingDeg) % 360) + 540) % 360 - 180) * k + 360) % 360
  state.pathPitch += ((onSurface ? 0 : Math.atan2(up, Math.max(30, speedKt * KT_MS))) - state.pathPitch) * part(1)
  const rotating = mode === 'predicted' && onSurface && speedKt > 40 && speedKt >= rotationSpeedKt(state.generic, state.kind) && state.speedingUp
    && (state.touchdownAt === undefined || now - state.touchdownAt > 60_000)
  if (rotating) state.rotationAt ??= now
  else if (onSurface && state.liftoffAt === undefined) state.rotationAt = undefined // a rejected take-off: nose down
  let attitude = 0
  if (winged && onSurface) {
    if (state.rotationAt !== undefined) attitude = rotationAttitude((now - state.rotationAt) / 1000)
    else if (state.touchdownAt !== undefined) attitude = settleAttitude(state.touchdownAttitude ??= state.attitude, (now - state.touchdownAt) / 1000)
  } else if (winged) {
    attitude = airAttitude(state.pathPitch, speedKt, state.wheelHeightM, up < 0.5 && state.liftoffAt === undefined)
    if (state.liftoffAt !== undefined && state.rotationAt !== undefined) attitude = Math.max(attitude, rotationAttitude((now - state.rotationAt) / 1000))
  }
  state.attitude += (attitude - state.attitude) * part(0.35)
  if (!onSurface && state.wheelHeightM > 300) state.rotationAt = undefined
  state.gear = gearDown({
    onSurface, wheelHeightM: state.wheelHeightM, verticalMps: up, groundSpeedKt: speedKt, wasDown: state.gear,
    ...(state.liftoffAt === undefined ? {} : { sinceLiftoffS: Math.max(0, now - state.liftoffAt) / 1000 }),
  })
  state.drawnBefore = true

  return {
    ...state.at, wheelHeightM: state.wheelHeightM, trackingHeightM: trackingHeight(state.wheelHeightM),
    headingDeg: state.headingDeg, pathPitch: state.pathPitch, attitude: state.attitude, groundSpeedKt: speedKt, onSurface, gearDown: state.gear,
    ageS, fade: coast ? 1 : ageFade(ageS, frame.feedFailing), coastEnded: state.coastEnded,
    ...(state.touchdownAt === undefined ? {} : { touchdownDrawnAt: state.touchdownAt }),
    ...(state.rotationAt === undefined ? {} : { rotationDrawnAt: state.rotationAt }),
    ...(coast && state.plan ? { estimate: { sinceMs: now - position.movedAt, runway: state.plan.end.name, onSurface: coast.onSurface, altMslFt: coast.heightM / FT_M + pack.elevationMslFt } } : {}),
  }
}
