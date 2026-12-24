// What aircraft do, one step of half a second at a time. Ports the agents of the old generator: its speeds, heights,
// accelerations and waits are kept, and the single cases are made from the same parts.
import { angleBetweenDeg, FT_M, KT_MS, NM_M } from '@msp-live/model'
import type { AirportPack } from '@msp-live/model'
import { courseTo, curve, pathThrough, placeOn, seenFrom, toward } from './airfield.ts'
import type { Airfield, Path, Pose, Runway, Taxiway } from './airfield.ts'
import { STEP_S } from './aircraft.ts'
import type { Aircraft, Story } from './aircraft.ts'

const GLIDE = Math.tan(3 * Math.PI / 180)
const AIM_M = 300                      // where the straight path would touch, past the threshold
// The last 10 m are a flare that ends at 500 m, as the page draws every landing (packages/motion/src/pose.ts). The power
// is the one with which it begins at the slope of the straight path.
const FLARE_FROM_HEIGHT_M = 10, TOUCHDOWN_M = 500
const FLARE_LENGTH_M = TOUCHDOWN_M - AIM_M + FLARE_FROM_HEIGHT_M / GLIDE, FLARE_POWER = (GLIDE * FLARE_LENGTH_M) / FLARE_FROM_HEIGHT_M
const TAXI_MS = 9, TURN_OFF_MS = 12
const SHORT_M = 120
export const VEHICLE_MS = 11
const LINE_UP_M = 60                   // where a take-off starts, past the threshold
const LIFT_OFF_MS = 80, ROLL_ACCELERATION = 2.4
const ROLLOUT_BRAKING = 2.2
const RUNWAY_KNOWN_M = 12 * NM_M       // from here an arrival's runway is part of the truth

const toAim = (runway: Runway, toGoM: number): Pose => placeOn(runway, -toGoM)
const toTouchdown = (toGoM: number): number => Math.max(0, toGoM + TOUCHDOWN_M) / FLARE_LENGTH_M // 1 where the flare begins
const glideHeightM = (toGoM: number): number => toTouchdown(toGoM) > 1 ? (toGoM + AIM_M) * GLIDE : FLARE_FROM_HEIGHT_M * toTouchdown(toGoM) ** FLARE_POWER
const glideSlope = (toGoM: number): number => GLIDE * Math.min(1, toTouchdown(toGoM) ** (FLARE_POWER - 1))

export function* wait(a: Aircraft, seconds: number): Story {
  a.speedMs = 0
  for (let left = seconds; left > 0; left -= STEP_S) yield
}

// ---------------------------------------------------------------- arriving

const approachSpeed = (toGoM: number): number => (toGoM > 15 * NM_M ? 230 : toGoM > 5 * NM_M ? 170 : 140) * KT_MS

const placeOnFinal = (a: Aircraft, runway: Runway, toGoM: number): void => {
  a.move(toAim(runway, toGoM))
  a.toGoM = toGoM
  a.heightM = glideHeightM(toGoM); a.climbMs = -a.speedMs * glideSlope(toGoM)
  if (toGoM <= RUNWAY_KNOWN_M) a.approach = runway.name
}
export const beginFinal = (a: Aircraft, runway: Runway, toGoM: number): void => {
  a.airRole = 'arriving'; a.wheelsDown = false
  a.speedMs = approachSpeed(toGoM)
  placeOnFinal(a, runway, toGoM)
}
// Down the 3 degree path and the flare until `untilM` is left, or to the ground. Gives back the distance still to go.
export function* descend(a: Aircraft, runway: Runway, toGoM: number, untilM = -Infinity): Story<number> {
  while (toGoM > untilM) {
    a.speedMs += Math.max(-1, Math.min(1, approachSpeed(toGoM) - a.speedMs)) * STEP_S * 0.6
    toGoM -= a.speedMs * STEP_S
    placeOnFinal(a, runway, toGoM)
    if (a.heightM <= 0) { a.touchDown(runway.name); yield; return toGoM }
    yield
  }
  return toGoM
}
export function* roll(a: Aircraft, runway: Runway, alongM: number, change: number, toMs: number): Story<number> { // `change` in m/s²
  while (a.speedMs !== toMs) {
    a.speedMs = change < 0 ? Math.max(toMs, a.speedMs + change * STEP_S) : Math.min(toMs, a.speedMs + change * STEP_S)
    alongM += a.speedMs * STEP_S
    a.move(placeOn(runway, alongM))
    yield
  }
  return alongM
}
// Off the runway at the next taxiway, along it the way that needs the smaller turn, and stop at its end.
export function* turnOff(a: Aircraft, field: Airfield, runway: Runway, alongM: number): Story {
  const exit = field.exit(runway, alongM)
  a.speedMs = TURN_OFF_MS
  while (exit && alongM < exit.leaveM) {
    alongM = Math.min(exit.leaveM, alongM + a.speedMs * STEP_S)
    a.move(placeOn(runway, alongM)); yield
  }
  if (!exit) { // no taxiway left on this runway: clear of it, onto the grass
    yield* drive(a, curve({ ...a, courseDeg: (runway.courseDeg + 50) % 360 }, [{ lengthM: 250 }]), TAXI_MS)
  } else {
    yield* drive(a, pathThrough([a, exit.taxiway.at(exit.fromM)]), TAXI_MS)
    const { taxiway, fromM } = exit, ahead = angleBetweenDeg(taxiway.at(fromM).courseDeg, a.courseDeg) <= 90
    const forward = ahead ? taxiway.lengthM - fromM > SHORT_M : fromM <= SHORT_M // but not into a short end
    yield* drive(a, taxiway, TAXI_MS, fromM, forward ? taxiway.lengthM : 0)
  }
  a.speedMs = 0
}
export function* land(a: Aircraft, field: Airfield, runway: Runway, toGoM: number): Story {
  const down = -(yield* descend(a, runway, toGoM))
  yield* turnOff(a, field, runway, yield* roll(a, runway, down, -ROLLOUT_BRAKING, TURN_OFF_MS))
}
export function* landAndStop(a: Aircraft, runway: Runway, toGoM: number): Story { // on the runway itself
  const down = -(yield* descend(a, runway, toGoM))
  yield* roll(a, runway, down, -ROLLOUT_BRAKING, 0)
}

// ---------------------------------------------------------------- departing

export const beginDeparture = (a: Aircraft, runway: Runway): void => {
  a.move(placeOn(runway, LINE_UP_M))
  a.takeoff = 'lineup'
}
interface TakeOff { acceleration?: number; liftOffMs?: number; flagClearsMs?: number }
export function* takeOff(a: Aircraft, runway: Runway, { acceleration = ROLL_ACCELERATION, liftOffMs = LIFT_OFF_MS, flagClearsMs = Infinity }: TakeOff = {}): Story {
  const rolling = roll(a, runway, LINE_UP_M, acceleration, liftOffMs)
  a.airRole = 'departing'
  a.takeoff = 'roll'
  while (!rolling.next().done) {
    a.saysAirborne = a.speedMs >= flagClearsMs || undefined
    if (a.speedMs === liftOffMs) {
      a.takeoff = 'airborne'; a.heightM = 1; a.climbMs = climbRate(a.heightM)
      a.liftOff(runway.name)
    }
    yield
  }
  a.saysAirborne = undefined
}
const climbRate = (heightM: number): number => heightM < 3000 ? 11 : 9
// Climbs away, turning on course by `turnDeg` between 600 and 2,100 m, until it leaves the area at 45 nm.
export function* climbOut(a: Aircraft, field: Airfield, turnDeg: number): Story {
  const straight = a.courseDeg
  for (;;) {
    a.speedMs = Math.min(130, a.speedMs + 0.8 * STEP_S)
    a.climbMs = climbRate(a.heightM)
    a.heightM += a.climbMs * STEP_S
    const courseDeg = (straight + turnDeg * Math.max(0, Math.min(1, (a.heightM - 600) / 1500)) + 360) % 360
    a.move({ ...toward(a, courseDeg, a.speedMs * STEP_S), courseDeg })
    if (outside(a, field, 45)) { a.gone = true; return }
    yield
  }
}
export const turnOnCourse = (a: Aircraft): number => (a.random() - 0.5) * 60
export function* depart(a: Aircraft, field: Airfield, runway: Runway, holdS: number, how?: TakeOff): Story {
  const turnDeg = turnOnCourse(a)
  yield* wait(a, holdS)
  yield* takeOff(a, runway, how)
  yield* climbOut(a, field, turnDeg)
}
const outside = (a: Aircraft, { field }: Airfield, nm: number): boolean => field.nmFromCenter(field.toLatLon(a)) > nm

// ---------------------------------------------------------------- on the ground

// Along a path at one speed; backwards when `toM` is the smaller.
export function* drive(a: Aircraft, path: Path, speedMs: number, fromM = 0, toM = path.lengthM): Story {
  const way = toM < fromM ? -1 : 1
  a.speedMs = speedMs
  for (let s = fromM; s !== toM;) {
    s = way > 0 ? Math.min(toM, s + speedMs * STEP_S) : Math.max(toM, s - speedMs * STEP_S)
    placeOnPath(a, path, s, way)
    yield
  }
}
const placeOnPath = (a: Aircraft, path: Path, alongM: number, way: number): void => {
  const at = path.at(alongM)
  a.move(way > 0 ? at : { ...at, courseDeg: (at.courseDeg + 180) % 360 })
}
export const taxiUpAndDown = (a: Aircraft, taxiways: Taxiway[], speedMs?: number): Story => {
  const { path } = taxiways[Math.floor(a.random() * taxiways.length)]!, startM = a.random() * path.lengthM, way = a.random() < 0.5 ? 1 : -1
  const speed = speedMs ?? 6 + a.random() * 5
  placeOnPath(a, path, startM, way)
  a.speedMs = speed
  return (function* () {
    yield* drive(a, path, speed, startM, way > 0 ? path.lengthM : 0)
    for (let atEnd = way > 0; ; atEnd = !atEnd) yield* drive(a, path, speed, atEnd ? path.lengthM : 0, atEnd ? 0 : path.lengthM)
  })()
}

// ---------------------------------------------------------------- passing

const AREA_M = 100_000
export function* flyOn(a: Aircraft): Story {
  while (Math.hypot(a.x, a.y) <= AREA_M) {
    a.move({ ...toward(a, a.courseDeg, a.speedMs * STEP_S), courseDeg: a.courseDeg })
    yield
  }
  a.gone = true
}
export const beginLevel = (a: Aircraft, at: Pose, heightM: number, speedKt: number): Story => {
  a.wheelsDown = false
  a.move(at); a.heightM = heightM; a.speedMs = speedKt * KT_MS
  return flyOn(a)
}
export const overfly = (a: Aircraft, body: 'airliner' | 'ga' | 'heli', onItsWay: boolean): Story => {
  const EDGE_M = 95_000, fromDeg = a.random() * 360, missM = (a.random() - 0.5) * 70_000
  const courseDeg = (fromDeg + 180 + (a.random() - 0.5) * 40 + 360) % 360
  const edge = toward(toward({ x: 0, y: 0 }, fromDeg, EDGE_M), courseDeg + 90, missM)
  const heightM = body === 'airliner' ? (9000 + a.random() * 28_000) * FT_M : 450 + a.random() * 1200
  // The small ones flew at 160 kt. Level, low and at 140 kt or more reads as arriving, a known limit of the rules, so
  // no rule could have found the truth.
  const speedKt = body === 'airliner' ? 420 + a.random() * 60 : body === 'heli' ? 110 : 120
  let flownM = onItsWay ? a.random() * 2 * EDGE_M * 0.9 : 0
  // The same for a first sight of level flight straight out, which reads as a departure that has levelled off: whoever
  // would be past the field is put as far before it.
  if (body === 'airliner' && flownM > EDGE_M) flownM = 2 * EDGE_M - flownM
  return beginLevel(a, { ...toward(edge, courseDeg, flownM), courseDeg }, heightM, speedKt)
}

// ---------------------------------------------------------------- single cases

// Down to about 100 ft, up again, once round on the side away from the other runways, and a landing.
export const goAround = (a: Aircraft, field: Airfield, runway: Runway): Story => {
  const LOWEST_M = 30, LEVEL_M = 600, TURN_R_M = 1800, CLIMB_MS = 10, CIRCUIT_MS = 170 * KT_MS
  beginFinal(a, runway, 6 * NM_M)
  return (function* () {
    let toGoM = 6 * NM_M
    toGoM = yield* descend(a, runway, toGoM, LOWEST_M / GLIDE - AIM_M)
    const lowestM = a.heightM, others = field.runways.reduce((sum, r) => sum + seenFrom(runway, r).rightM, 0)
    const turnDeg = others > 0 ? -180 : 180, upwindM = runway.lengthM + 1500, finalM = 13_000
    const circuit = curve(a, [
      { lengthM: toGoM + upwindM }, { lengthM: Math.PI * TURN_R_M, turnDeg },
      { lengthM: upwindM + finalM }, { lengthM: Math.PI * TURN_R_M, turnDeg },
    ])
    a.toGoM = undefined
    for (let flownM = 0; flownM < circuit.lengthM;) {
      a.speedMs = Math.min(CIRCUIT_MS, a.speedMs + 0.8 * STEP_S)
      flownM = Math.min(circuit.lengthM, flownM + a.speedMs * STEP_S)
      a.heightM = Math.min(LEVEL_M, a.heightM + CLIMB_MS * STEP_S)
      a.climbMs = a.heightM < LEVEL_M ? CLIMB_MS : 0
      a.goAround ||= a.heightM - lowestM >= 800 * FT_M
      a.move(circuit.at(flownM))
      yield
    }
    // Level to where the glide path comes down to meet it.
    toGoM = finalM
    while (glideHeightM(toGoM - a.speedMs * STEP_S) > LEVEL_M) {
      toGoM -= a.speedMs * STEP_S
      a.move(toAim(runway, toGoM)); yield
    }
    yield* land(a, field, runway, toGoM)
  })()
}

// To 90 kt, then brakes. It is below 30 kt only well past the first part of the runway, where a slow aircraft would
// read as lined up again.
export function* rejectTakeOff(a: Aircraft, field: Airfield, runway: Runway): Story {
  const topMs = 90 * KT_MS, slowMs = 30 * KT_MS
  a.airRole = 'departing'; a.takeoff = 'roll'
  let alongM = yield* roll(a, runway, LINE_UP_M, ROLL_ACCELERATION, topMs)
  a.takeoff = 'rejected'
  const braking = (topMs ** 2 - slowMs ** 2) / 2 / (0.48 * runway.lengthM - alongM)
  alongM = yield* roll(a, runway, alongM, -braking, slowMs)
  a.takeoff = 'none'
  alongM = yield* roll(a, runway, alongM, -ROLLOUT_BRAKING, TURN_OFF_MS)
  yield* turnOff(a, field, runway, alongM)
}

export const crossRunway = (a: Aircraft, field: Airfield, runway: Runway): Story => {
  const path = field.crossing(runway)
  a.move(path.at(0))
  return (function* () {
    yield* wait(a, 20)
    yield* drive(a, path, TAXI_MS)
    yield* wait(a, 20)
  })()
}

export const driveRunwayAndTaxiways = (a: Aircraft, field: Airfield, runway: Runway): Story => {
  const speedMs = VEHICLE_MS, startM = 200, untilM = 0.4 * runway.lengthM
  a.move(placeOn(runway, startM)); a.speedMs = speedMs
  return (function* () {
    yield* drive(a, curve(placeOn(runway, startM), [{ lengthM: untilM - startM }]), speedMs)
    yield* turnOff(a, field, runway, untilM)
  })()
}

export const touchAndGo = (a: Aircraft, field: Airfield, runway: Runway): Story => {
  const turnDeg = turnOnCourse(a), startM = 5 * NM_M
  beginFinal(a, runway, startM)
  return (function* () {
    let alongM = -(yield* descend(a, runway, startM))
    a.airRole = 'airborne'
    for (let left = 6 - STEP_S; left > 0; left -= STEP_S) {
      alongM += a.speedMs * STEP_S
      a.move(placeOn(runway, alongM)); yield
    }
    a.move(placeOn(runway, alongM + a.speedMs * STEP_S))
    a.heightM = 1; a.climbMs = climbRate(a.heightM)
    a.liftOff(runway.name)
    yield
    yield* climbOut(a, field, turnDeg)
  })()
}

// A light aircraft at 65 kt, whose speed never says that it flies (C-02).
export const flySlowly = (a: Aircraft, runway: Runway): Story => {
  const SPEED_MS = 65 * KT_MS, CLIMB_MS = 3.6, PLAIN_FT = 500, FLIGHT_S = 420
  beginDeparture(a, runway)
  return (function* () {
    yield* wait(a, 20)
    const rolling = roll(a, runway, LINE_UP_M, 1.2, SPEED_MS)
    a.takeoff = 'roll'; a.airRole = 'airborne'
    while (!rolling.next().done) {
      if (a.speedMs === SPEED_MS) {
        a.takeoff = 'airborne'; a.unclear = 'slow'; a.heightM = 1; a.climbMs = CLIMB_MS
        a.liftOff(runway.name)
      }
      yield
    }
    let plainS = 0
    for (let left = FLIGHT_S; left > 0; left -= STEP_S) {
      a.heightM += CLIMB_MS * STEP_S
      a.move({ ...toward(a, a.courseDeg, a.speedMs * STEP_S), courseDeg: a.courseDeg })
      // Two reports above 500 ft are what tells, and a server that asks every 2 s needs 4 s to see two.
      if (a.heightM / FT_M >= PLAIN_FT) plainS += STEP_S
      if (plainS > 5) a.unclear = undefined
      yield
    }
    a.gone = true
  })()
}

type NearbyField = AirportPack['nearbyFields'][number]
const NEARBY_KT = 110
const nearby = (a: Aircraft, field: Airfield, place: NearbyField): { at: { x: number; y: number }; groundM: number; outwardDeg: number } => {
  const at = field.field.toXY(place)
  return { at, groundM: (place.elevationFt - field.pack.elevationMslFt) * FT_M, outwardDeg: courseTo({ x: 0, y: 0 }, at) }
}
// Comes from beyond the other field, so that it is always nearer to that one than to ours.
export const landNearby = (a: Aircraft, field: Airfield, place: NearbyField): Story => {
  const SLOPE = Math.tan(3.4 * Math.PI / 180), startM = 5 * NM_M
  const { at, groundM, outwardDeg } = nearby(a, field, place)
  const courseDeg = field.courseClearOfFinals(at, outwardDeg + 180, -startM - NM_M, 1000)
  const go = (toGoM: number): void => {
    a.move({ ...toward(at, courseDeg, -toGoM), courseDeg })
    a.heightM = groundM + Math.max(0, toGoM * SLOPE)
  }
  a.wheelsDown = false; a.speedMs = NEARBY_KT * KT_MS; a.climbMs = -a.speedMs * SLOPE
  go(startM)
  return (function* () {
    let toGoM = startM
    while (toGoM > 0) {
      toGoM -= a.speedMs * STEP_S
      go(toGoM)
      if (toGoM <= 0) a.touchDown()
      yield
    }
    while (a.speedMs > 0) {
      a.speedMs = Math.max(0, a.speedMs - ROLLOUT_BRAKING * STEP_S)
      toGoM -= a.speedMs * STEP_S
      go(toGoM); yield
    }
    yield* wait(a, 60)
  })()
}
export const takeOffNearby = (a: Aircraft, field: Airfield, place: NearbyField): Story => {
  const { at, groundM, outwardDeg } = nearby(a, field, place)
  const courseDeg = field.courseClearOfFinals(at, outwardDeg, 0, 40 * NM_M), CLIMB_MS = 6
  a.move({ ...at, courseDeg }); a.heightM = groundM
  return (function* () {
    yield* wait(a, 30)
    while (!outside(a, field, 45)) {
      a.speedMs = Math.min(a.wheelsDown ? NEARBY_KT * KT_MS : 80, a.speedMs + (a.wheelsDown ? 2 : 0.5) * STEP_S)
      a.move({ ...toward(a, courseDeg, a.speedMs * STEP_S), courseDeg })
      if (a.wheelsDown && a.speedMs >= NEARBY_KT * KT_MS) { a.liftOff(); a.climbMs = CLIMB_MS }
      if (!a.wheelsDown) a.heightM += CLIMB_MS * STEP_S
      yield
    }
    a.gone = true
  })()
}
