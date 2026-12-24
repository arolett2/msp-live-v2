// Moves the camera for a shot, one at a time. It runs in the 'camera' step of a frame, when this frame's places are
// known, so the subject's own movement is followed exactly. What is smoothed, by a critically damped spring, is only
// the camera's offset from it: turns and changes of attitude. The numbers are the old app's.
import { Cartesian3, Math as CesiumMath, Matrix4, Transforms } from 'cesium'
import type { Camera } from 'cesium'
import type { Field, LatLon, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { SUN, lensOf } from '../scene/cesium.ts'

/** What a shot films, asked for in every frame. Without it the camera stays where it is. */
export interface ShotSubject { pose: DrawnPose; lengthM: number }
type Who = () => ShotSubject | undefined
export interface Point extends LatLon { heightM: number }
export interface Waypoint { at: Point; look: Point }

/** Each of these begins a shot, at once. Lengths are the subject's; `sideSign` 1 is to its right. Under a cut:
 * see `Film.cut`. */
export interface Shots {
  /** Behind and above. */
  chase(who: Who, back: number, up: number, options?: { lead?: number; omega?: number }): void
  /** Abeam, a little below and behind, looking a little ahead. */
  side(who: Who, abeam: number, options: { sideSign: number }): void
  /** Beside it at a fixed height above the ground, along a runway: `ahead` of it, or behind when negative. As it climbs
   * the camera stays down, so that the runway is in the picture when the wheels leave it. */
  groundRide(who: Who, bearingDeg: number, options: { ahead: number; abeam: number; heightM: number; sideSign: number; aimAhead?: number; omega?: number }): void
  /** From one place, turning to follow, with the lens that lets the subject fill this part of the picture. 'camera': from
   * where the camera is. */
  fixedTrack(from: Point | 'camera', who: Who, options: { fill: number; minFovDeg: number }): void
  /** Round a place, or something that moves. `headingDeg`: where the camera looks at first, or as it does now. */
  orbit(target: () => Point | undefined, options: { rangeM: number; pitchDeg: number; degPerS: number; headingDeg?: number }): void
  /** Along a smooth line through these places, slow at both ends. It takes `durationMs` of real time however slow the
   * frames are. 'camera': from where the camera is. */
  flyPath(waypoints: readonly (Waypoint | 'camera')[], durationMs: Ms): void
  /** The viewer's own hand, instead of any shot: round the subject, which stays in the middle. It begins with the picture
   * that is there. False: there is nobody to look at. */
  hold(who: Who): boolean
  turn(headingDeg: number, upDeg: number): void
  zoom(factor: number): void
  /** The hand is taken away. What begins next is a cut. */
  letGo(): void
  /** No shot: the camera stays, with its normal lens. */
  stop(): void
  step(realElapsedMs: number): void
}

const NORMAL_LENS = Math.PI / 3, LENS_S = 0.6 // time constant of a zoom
const UNKNOWN_M = 35                   // the length of an aircraft of an unknown type
const LONGEST_STEP_S = 0.1
const HAND_S = 0.1, AIM_S = 0.35        // time constants: of what the hand does, and of bringing the subject to the middle
const HAND = { nearest: 0.75, farthest: 25, lowestM: 1.5, steepestDeg: 89 } // the distances in lengths of the subject
const { toRadians, toDegrees, clamp } = CesiumMath
const { add, subtract, multiplyByScalar, cross, dot, normalize, clone, distance, magnitude, magnitudeSquared } = Cartesian3

/** Where the camera stands round the subject, in radians and metres. `up`: how far above it. */
interface Round { heading: number; up: number; range: number }

/** For the lens and the distances: as long as it looks, also when it is wider than long. */
export const filmedLength = ({ lengthM, spanM }: { lengthM?: number; spanM?: number }): number => lengthM === undefined ? UNKNOWN_M : Math.max(lengthM, (spanM ?? 0) * 0.9)

/** The side of a line toward which the sun stands, 1 right or -1 left: filmed from there an aircraft is lit. */
export function sunSide(bearingDeg: number): 1 | -1 {
  return Math.sin(toRadians(SUN.azimuthDeg - bearingDeg)) > 0 ? 1 : -1
}

export function createShots(camera: Camera, field: Field): Shots {
  let shot: ((dt: number, realElapsedMs: number) => void) | undefined
  let lens = NORMAL_LENS               // what the real one is eased to
  // `range` is for the normal lens. Through a longer one the camera stands farther off, so that taking over from one
  // changes nothing at first, and the subject keeps its size while the lens goes back.
  let held: { who: Who; to: Round; now: Round; aimOff: Cartesian3 } | undefined

  const begin = (next: NonNullable<typeof shot>): void => { shot = next }
  // The shots that ride along frame by distance. Straight after a long lens they would show a tail and nothing else.
  const normalLens = (): void => { lensOf(camera).fov = lens = NORMAL_LENS }

  // The horizon stays level.
  function look(from: Cartesian3, at: Cartesian3): void {
    const direction = normalize(subtract(at, from, new Cartesian3()), new Cartesian3()), { up, north } = basis(from)
    let right = cross(direction, up, new Cartesian3())
    if (magnitudeSquared(right) < 1e-10) right = cross(direction, north, right) // straight down
    normalize(right, right)
    camera.setView({ destination: from, orientation: { direction, up: cross(right, direction, new Cartesian3()) } })
  }
  const ahead = (from: LatLon, bearingDeg: number, metres: number, heightM: number): Cartesian3 => pointOf({ ...field.offset(from, bearingDeg, metres), heightM })
  // The camera keeps `offset` from the subject and looks at `aim`.
  function ride(who: Who, omega: number, frame: (subject: ShotSubject, at: Cartesian3) => { offset: Cartesian3; aim: Cartesian3 }): void {
    const spring = createSpring(omega)
    normalLens()
    begin((dt) => {
      const subject = who()
      if (!subject) return
      const at = placeOf(subject.pose), { offset, aim } = frame(subject, at)
      look(add(at, spring(offset, dt), new Cartesian3()), aim)
    })
  }

  // As low as it may stand at this distance: not in the ground.
  const lowest = ({ pose }: ShotSubject, rangeM: number): number => Math.asin(clamp((HAND.lowestM - pose.trackingHeightM) / rangeM, -1, 1))
  const farther = (): number => Math.tan(NORMAL_LENS / 2) / Math.tan(lensOf(camera).fov! / 2)
  function stepHeld({ who, to, now, aimOff }: NonNullable<typeof held>, dt: number): void {
    const subject = who()
    if (!subject) return
    const share = 1 - Math.exp(-dt / HAND_S), at = placeOf(subject.pose), { east, north, up } = basis(at)
    now.heading += (to.heading - now.heading) * share
    now.range *= (to.range / now.range) ** share
    const rangeM = now.range * farther()
    now.up = Math.max(now.up + (to.up - now.up) * share, lowest(subject, rangeM))
    multiplyByScalar(aimOff, Math.exp(-dt / AIM_S), aimOff)
    const level = -Math.cos(now.up) * rangeM
    look(add(at, sum([east, Math.sin(now.heading) * level], [north, Math.cos(now.heading) * level], [up, Math.sin(now.up) * rangeM]), new Cartesian3()), add(at, aimOff, new Cartesian3()))
  }

  return {
    chase(who, back, up, { lead = 2, omega = 2.2 } = {}) {
      ride(who, omega, ({ pose, lengthM: length }, at) => {
        const { forward, up: above } = frameOf(pose)
        return { offset: sum([forward, -length * back], [above, length * up]), aim: add(at, sum([forward, length * lead]), new Cartesian3()) }
      })
    },
    side(who, abeam, { sideSign }) {
      ride(who, 1.6, ({ pose, lengthM: length }, at) => {
        const { level, right, up } = frameOf(pose)
        return { offset: sum([right, length * abeam * sideSign], [level, -length * 1.2], [up, -length * 0.25]), aim: add(at, sum([level, length * 1.2]), new Cartesian3()) }
      })
    },
    groundRide(who, bearingDeg, { ahead: inFront, abeam, heightM, sideSign, aimAhead = 0, omega = 1.8 }) {
      ride(who, omega, ({ pose, lengthM: length }, at) => {
        const beside = ahead(field.offset(pose, bearingDeg, length * inFront), bearingDeg + 90 * sideSign, length * abeam, heightM)
        return { offset: subtract(beside, at, new Cartesian3()), aim: aimAhead ? ahead(pose, bearingDeg, length * aimAhead, pose.trackingHeightM) : at }
      })
    },
    fixedTrack(from, who, { fill, minFovDeg }) {
      const spring = createSpring(6), here = from === 'camera' ? clone(camera.positionWC) : pointOf(from)
      let isCut = from !== 'camera'    // then nobody saw the last lens: it need not zoom from there
      begin((dt) => {
        const subject = who()
        if (!subject) return
        const at = placeOf(subject.pose)
        lens = clamp(2 * Math.atan(subject.lengthM / fill / 2 / Math.max(1, distance(here, at))), toRadians(minFovDeg), NORMAL_LENS)
        if (isCut) lensOf(camera).fov = lens
        isCut = false
        look(here, spring(at, dt))
      })
    },
    orbit(target, { rangeM, pitchDeg, degPerS, headingDeg = toDegrees(camera.heading) }) {
      const spring = createSpring(3), pitch = toRadians(pitchDeg)
      let heading = headingDeg
      begin((dt) => {
        const to = target()
        if (!to) return
        heading += degPerS * dt
        const at = spring(pointOf(to), dt), { east, north, up } = basis(at), h = toRadians(heading), level = -Math.cos(pitch) * rangeM
        look(add(at, sum([east, Math.sin(h) * level], [north, Math.cos(h) * level], [up, -Math.sin(pitch) * rangeM]), new Cartesian3()), at)
      })
    },
    flyPath(waypoints, durationMs) {
      const through = waypoints.map((one) => one === 'camera'
        ? { at: clone(camera.positionWC), look: add(camera.positionWC, multiplyByScalar(camera.directionWC, 2000, new Cartesian3()), new Cartesian3()) }
        : { at: pointOf(one.at), look: pointOf(one.look) })
      const places = through.map(({ at }) => at), aims = through.map(({ look }) => look)
      let passedMs = 0
      begin((_, realElapsedMs) => {
        passedMs += realElapsedMs
        // Sine at both ends: the fastest moment is 1.57 times the average, where a cubic's is 3 times and streaks.
        const share = (1 - Math.cos(Math.PI * Math.min(1, passedMs / durationMs))) / 2
        look(along(places, share), along(aims, share))
      })
    },
    hold(who) {
      const subject = who()
      if (!subject) return false
      const at = placeOf(subject.pose), { east, north, up } = basis(at), off = subtract(camera.positionWC, at, new Cartesian3()), rangeM = Math.max(1, magnitude(off))
      const from: Round = { heading: Math.atan2(-dot(off, east), -dot(off, north)), up: Math.asin(clamp(dot(off, up) / rangeM, -1, 1)), range: rangeM / farther() }
      const aim = add(camera.positionWC, multiplyByScalar(camera.directionWC, rangeM, new Cartesian3()), new Cartesian3())
      held = { who, now: from, to: { ...from }, aimOff: subtract(aim, at, aim) }
      lens = NORMAL_LENS
      this.zoom(1)                     // a shot may stand outside of what the hand may do
      return true
    },
    turn(headingDeg, upDeg) {
      const subject = held?.who()
      if (!held || !subject) return
      held.to.heading += toRadians(headingDeg)
      held.to.up = clamp(held.to.up + toRadians(upDeg), lowest(subject, held.to.range), toRadians(HAND.steepestDeg))
    },
    zoom(factor) {
      const subject = held?.who()
      if (held && subject) held.to.range = clamp(held.to.range * factor, subject.lengthM * HAND.nearest, subject.lengthM * HAND.farthest)
    },
    letGo() { held = undefined },
    stop() {
      shot = held = undefined
      normalLens()
    },
    step(realElapsedMs) {
      if (!shot && !held) return
      const dt = Math.min(LONGEST_STEP_S, realElapsedMs / 1000), real = lensOf(camera)
      if (!held) shot!(dt, realElapsedMs)
      real.fov = Math.abs(real.fov! - lens) > 1e-4 ? real.fov! + (lens - real.fov!) * (1 - Math.exp(-dt / LENS_S)) : lens
      if (held) stepHeld(held, dt)     // after the lens, which its distance depends on
    },
  }
}

// ---------------------------------------------------------------- places and directions

const pointOf = ({ lon, lat, heightM }: Point): Cartesian3 => Cartesian3.fromDegrees(lon, lat, heightM)
const placeOf = (pose: DrawnPose): Cartesian3 => pointOf({ ...pose, heightM: pose.trackingHeightM })
const sum = (...parts: [Cartesian3, number][]): Cartesian3 => parts.reduce((all, [one, by]) => add(all, multiplyByScalar(one, by, new Cartesian3()), all), new Cartesian3())

function basis(at: Cartesian3): { east: Cartesian3; north: Cartesian3; up: Cartesian3 } {
  const frame = Transforms.eastNorthUpToFixedFrame(at), column = (x: number, y: number, z: number): Cartesian3 => Matrix4.multiplyByPointAsVector(frame, new Cartesian3(x, y, z), new Cartesian3())
  return { east: column(1, 0, 0), north: column(0, 1, 0), up: column(0, 0, 1) }
}
// `forward` is along the eased flight path, which is level on the ground; `level` is without its climb.
function frameOf(pose: DrawnPose): { forward: Cartesian3; level: Cartesian3; right: Cartesian3; up: Cartesian3 } {
  const { east, north, up } = basis(placeOf(pose)), h = toRadians(pose.headingDeg)
  const level = sum([east, Math.sin(h)], [north, Math.cos(h)])
  return { forward: sum([level, Math.cos(pose.pathPitch)], [up, Math.sin(pose.pathPitch)]), level, right: sum([east, Math.cos(h)], [north, -Math.sin(h)]), up }
}

/** Critically damped: it arrives without swinging, and is stable at any frame rate. It begins at its first target. */
function createSpring(omega: number): (target: Cartesian3, dt: number) => Cartesian3 {
  let at: Cartesian3 | undefined
  const speed = new Cartesian3()
  return (target, dt) => {
    if (!at) return clone(target, at = new Cartesian3())
    const f = 1 + 2 * dt * omega, pull = dt * omega * omega, share = 1 / (f + dt * pull)
    for (const axis of ['x', 'y', 'z'] as const) {
      const from = at[axis], to = target[axis]
      at[axis] = (f * from + dt * speed[axis] + dt * pull * to) * share
      speed[axis] = (speed[axis] + pull * (to - from)) * share
    }
    return clone(at)
  }
}
/** A smooth line through all the points (Catmull-Rom), at `share` of its way. */
function along(points: readonly Cartesian3[], share: number): Cartesian3 {
  const last = points.length - 1, x = Math.min(Math.max(0, last - 1e-9), share * last), i = Math.floor(x), u = x - i
  const [a, b, c, d] = [i - 1, i, i + 1, i + 2].map((n) => points[Math.min(last, Math.max(0, n))]!) as [Cartesian3, Cartesian3, Cartesian3, Cartesian3]
  return sum([a, (-u + 2 * u * u - u ** 3) / 2], [b, (2 - 5 * u * u + 3 * u ** 3) / 2], [c, (u + 4 * u * u - 3 * u ** 3) / 2], [d, (u ** 3 - u * u) / 2])
}
