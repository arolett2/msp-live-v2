// Wheels, attitude and heights near the ground. Expected numbers are the old app's rules (js/pose.js, js/traffic.js:71-84,
// js/motion.js:205-300, commit d10f0ca) and SPEC section 12, written out here. All flights are invented.
import assert from 'node:assert/strict'
import type { AcceptedPosition, AirportPack } from '@msp-live/model'
import {
  airAttitude, approachHeight, flareDescent, gearDown, glideHeight, originHeight, pitchedHeight, reportedHeight, rotationAttitude, rotationSpeedKt, settleAttitude,
  trackingHeight, wheelHeights,
} from '@msp-live/motion'
import { acceptance, testPack } from '../harness/index.ts'
import {
  DEG, FT, KT, SMOOTH, START, UNEVEN, Worst, bundledShapes, course, departure, fly, kindOf, landing, reports, runwayOf, speedsOf, standardHeight, status,
} from '../fixtures/flying.ts'
import type { Course, Frame, Reporting, Shape } from '../fixtures/flying.ts'

const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`)

const WINGED = ['widebody', 'widebody3', 'widebody4', 'narrowbody', 'regional', 'bizjet', 'turboprop', 'light'] as const
const ALL = [...WINGED, 'heli', 'vehicle', 'emergency'] as const
type Flyer = { generic: string; kind: Shape['kind'] }
const flyer = (generic: string): Flyer => ({ generic, kind: kindOf(generic) })
const byGeneric = () => {
  const shapes = bundledShapes(), groups = new Map<string, Shape[]>(ALL.map((generic) => [generic, []]))
  for (const shape of shapes) {
    const group = groups.get(shape.generic)
    assert.ok(group, `${shape.type}: ${shape.generic} is one of the eleven generic shapes`)
    group.push(shape)
  }
  for (const [generic, group] of groups) assert.ok(group.length, `there is a model for a ${generic}`)
  return groups
}

// How high each wheel is drawn, by our own sums: the origin is put where motion says, and the model pitched about it.
const ownHeight = (shape: Shape, at: readonly number[], attitude: number) => at[2]! * shape.scale[2] * Math.sin(attitude) + at[1]! * shape.scale[1] * Math.cos(attitude)
function wheelsOf(shape: Shape, pose: { attitude: number; wheelHeightM: number }) {
  const origin = originHeight(shape.wheels, shape.scale, pose.attitude, pose.wheelHeightM)
  let main = Infinity, nose = Infinity, wrong = 0
  const said = wheelHeights(shape.wheels, shape.scale, pose.attitude, origin)
  assert.equal(said.length, shape.wheels.length)
  shape.wheels.forEach((wheel, i) => {
    const height = origin + ownHeight(shape, wheel.at, pose.attitude)
    wrong = Math.max(wrong, Math.abs(said[i]!.heightM - height), said[i]!.main === wheel.main ? 0 : Infinity)
    if (wheel.main) main = Math.min(main, height)
    else nose = Math.min(nose, height)
  })
  return { main, nose, wrong }
}
const sayFrame = (shape: Shape | string, frame: Frame<Flyer>, along: number) => () =>
  `${typeof shape === 'string' ? shape : `${shape.type} on ${shape.modelId}`} at ${frame.seconds.toFixed(2)} s, ${along.toFixed(0)} m along`

const position = (values: Partial<AcceptedPosition>): AcceptedPosition =>
  ({ observedAt: START, receivedAt: START, movedAt: START, source: 'test', method: 'adsb', lat: 0, lon: 0, ground: 'air', ...values })

// ---------------------------------------------------------------- the rules, one by one

acceptance('MOT-1', 'a report\'s height above the field, and when a low one is still on the ground', { samples: 30 }, async (check) => {
  const msp = testPack('kmsp'), other = testPack('testfield'), flying = { onSurface: false }, down = { onSurface: true }
  await check.row('P-C01', () => {
    // 3,000 ft is 914.4 m: less 229 m by satellite, less 256 m by pressure (841 ft is 256.3 m).
    near(reportedHeight(position({ altGeomHaeFt: 3000 }), msp, flying, false).heightM, 914.4 - 229, 0.4, 'geometric height at MSP')
    near(reportedHeight(position({ altBaroFt: 3000 }), msp, flying, false).heightM, 914.4 - 256, 0.4, 'barometric height at MSP')
    near(reportedHeight(position({ altBaroFt: 5000, altGeomHaeFt: 3000 }), msp, flying, false).heightM, 914.4 - 229, 0.4, 'the geometric height wins')
    assert.deepEqual(reportedHeight(position({ ground: 'ground', altBaroFt: 3000, altGeomHaeFt: 3000 }), msp, flying, false), { heightM: 0, onSurface: true }, 'the field is flat, at height 0')
    check.sample(4)
  })
  for (const pack of [msp, other]) for (const above of [0.5, 14, 16, 60, 900]) {
    near(reportedHeight(position({ altGeomHaeFt: (pack.ellipsoidHeightM + above) / FT }), pack, flying, false).heightM, above, 1e-6, `${pack.id}: its own ellipsoid height`)
    near(reportedHeight(position({ altBaroFt: pack.elevationMslFt + above / FT }), pack, flying, false).heightM, above, 1e-6, `${pack.id}: its own elevation`)
    check.sample(2)
  }
  near(reportedHeight(position({ altCorrectedFt: 9000, altBaroFt: other.elevationMslFt }), other, flying, false).heightM, 0, 1e-6, 'the corrected altitude is for display only')

  const at = (heightM: number, verticalMps: number, groundSpeedKt: number, more: Partial<AcceptedPosition> = {}) =>
    position({ altGeomHaeFt: (other.ellipsoidHeightM + heightM) / FT, verticalRateFpm: (verticalMps / FT) * 60, groundSpeedKt, ...more })
  const cases: [name: string, report: AcceptedPosition, was: { onSurface: boolean }, heldDown: boolean, onSurface: boolean, heightM: number][] = [
    ['rolling, flag cleared, 14.9 m', at(14.9, 0, 120), down, false, true, 0],
    ['the same at 15.1 m', at(15.1, 0, 120), down, false, false, 15.1],
    ['the same, never on the ground', at(14.9, 0, 120), flying, false, false, 14.9],
    ['climbing at take-off speed', at(5, 1.6, 81), down, false, false, 5],
    ['climbing too slowly', at(5, 1.4, 81), down, false, true, 0],
    ['climbing at 79 kt', at(5, 1.6, 79), down, false, true, 0],
    ['below the field', at(-20, -3, 130), flying, false, false, 0],
    ['rolling by the server, 40 m by its own report', at(40, 3, 130), flying, true, true, 0],
    ['no altitude, was on the ground', position({ groundSpeedKt: 12 }), down, false, true, 0],
    ['an unknown flag never proves a landing', at(6, -3, 130, { ground: 'unknown' }), flying, false, false, 6],
  ]
  for (const [name, report, was, heldDown, onSurface, heightM] of cases) {
    const got = reportedHeight(report, other, was, heldDown)
    assert.equal(got.onSurface, onSurface, `${name}: on the surface`)
    near(got.heightM, heightM, 1e-6, name)
    check.sample()
  }
})

acceptance('MOT-1', 'attitude, approach, flare and gear follow the old rules', { samples: 3000 }, (check) => {
  // The approach: about 2 degrees nose up; 4.5 with the flare; never outside -6 to 16.
  const deg = (path: number, kt: number, height: number, descending: boolean) => airAttitude(path * DEG, kt, height, descending) / DEG
  for (const [name, got, expected] of [
    ['on a 3 degree approach', deg(-3, 135, 60, true), 2], ['at touchdown', deg(-1, 130, 0, true), 6.5], ['half way through the flare', deg(-1, 130, 4.5, true), 5.25],
    ['just above the flare', deg(-1, 130, 9.01, true), 4], ['no flare in a climb', deg(-1, 130, 0, false), 4], ['at 170 kt', deg(0, 170, 100, false), 5],
    ['at 215 kt', deg(0, 215, 100, false), 3.5], ['at 260 kt', deg(0, 260, 100, false), 2], ['at 400 kt', deg(0, 400, 100, false), 2],
    ['a steep climb is capped', deg(14, 160, 300, false), 16], ['a dive is capped', deg(-20, 200, 300, true), -6],
  ] as const) { near(got, expected, 0.01, name); check.sample() }

  // After the main wheels touch: held 1.2 s, down 3 s later, smoothly.
  const touch = 5 * DEG
  for (const [s, left] of [[0, 1], [1.2, 1], [1.95, 0.84375], [2.7, 0.5], [3.45, 0.15625], [4.2, 0], [60, 0]] as const) { near(settleAttitude(touch, s), touch * left, 1e-9, `${s} s after contact`); check.sample() }
  for (const [s, up] of [[-1, 0], [0, 0], [1, 3], [2, 6], [8 / 3, 8], [30, 8]] as const) { near(rotationAttitude(s) / DEG, up, 1e-9, `${s} s after rotation began`); check.sample() }
  for (const [generic, kt] of Object.entries({ widebody: 150, widebody3: 150, widebody4: 155, narrowbody: 140, regional: 135, bizjet: 115, turboprop: 105, light: 55, vehicle: Infinity })) {
    assert.equal(rotationSpeedKt(generic, kindOf(generic)), kt, `${generic} rotates at ${kt} kt`)
    check.sample()
  }

  // The standard approach: 3 degrees to 300 m past the threshold, flared to touch at 500 m.
  for (const [along, height] of [[-3000, 172.946], [0, 15.722], [13.783, 15], [109.189, 10], [499, 0.0036], [500, 0], [900, 0]] as const) { near(glideHeight(along), height, 0.01, `standard height at ${along} m`); check.sample() }
  for (let along = -2000, before = Infinity; along <= 700; along += 1) {
    const height = glideHeight(along)
    near(height, standardHeight(along), 1e-6, `standard height at ${along} m`)
    assert.ok(height <= before && height >= 0, `it never climbs or goes under the runway, at ${along} m`)
    before = height
    check.sample()
  }
  for (const [name, reported, along, height] of [
    ['far out: as reported', 200, -3000, 200], ['at 1,500 m: as reported', 200, -1500, 200],
    ['at 900 m: half way to the standard', 100, -900, (100 + standardHeight(-900)) / 2], ['at 300 m: the standard', 100, -300, standardHeight(-300)],
    ['a high report over the runway', 40, 200, standardHeight(200)], ['a few metres high near touchdown', 7, 380, standardHeight(380)],
    ['a zero height short of the runway', 0, -200, 0.6 * standardHeight(-200)], ['a little low: as reported', 0.8 * standardHeight(-100), -100, 0.8 * standardHeight(-100)],
    ['past the touchdown', 12, 700, 0],
  ] as const) { near(approachHeight(reported, along), height, 1e-6, name); check.sample() }

  // Carried forward in a descent: straight above 9 m, then the sink fades to 0.15 of its rate, and stops at the ground.
  near(flareDescent(30, -4, 3), 18, 1e-6, 'above the flare'); near(flareDescent(10, 2, 3), 16, 1e-9, 'climbing'); near(flareDescent(8, -4, 0), 8, 1e-9, 'no time')
  // From 6 m at 4 m/s the height falls as 6 exp(-4t/9) until 0.15 of the rate is left, at 1.35 m after 3.356 s; then 0.6 m/s.
  near(flareDescent(6, -4, 2), 6 * Math.exp(-8 / 9), 0.08, 'in the flare'); near(flareDescent(6, -4, 4.356), 0.75, 0.08, 'at the slowest sink'); near(flareDescent(6, -4, 20), 0, 1e-9, 'down')
  check.sample(6)

  const gear = (onSurface: boolean, wheelHeightM: number, verticalMps: number, groundSpeedKt: number, wasDown: boolean, sinceLiftoffS?: number) =>
    gearDown({ onSurface, wheelHeightM, verticalMps, groundSpeedKt, wasDown, ...(sinceLiftoffS === undefined ? {} : { sinceLiftoffS }) })
  for (const [name, got, expected] of [
    ['on the ground', gear(true, 0, 0, 20, false), true],
    ['4 s after lift-off', gear(false, 50, 8, 160, true, 4), true], ['5 s after, climbing', gear(false, 50, 8, 160, true, 5), false], ['5 s after, 11 m up', gear(false, 11, 8, 160, true, 5), true],
    ['5 s after, not climbing', gear(false, 50, 1.4, 160, true, 5), true], ['once up it stays up', gear(false, 40, 0.5, 170, false, 12), false],
    ['on final at 600 m', gear(false, 600, -4, 160, false), true], ['at 620 m', gear(false, 620, -4, 160, false), false], ['on final at 221 kt', gear(false, 600, -4, 221, false), false],
    ['low, whatever the speed', gear(false, 149, 0, 230, false), true], ['cruise', gear(false, 3000, 0, 280, false), false],
    ['down at 750 m: stays', gear(false, 750, -4, 160, true), true], ['down at 770 m: up', gear(false, 770, -4, 160, true), false], ['down at 241 kt: up', gear(false, 500, -4, 241, true), false],
    ['going around at 181 m: up', gear(false, 181, 2, 160, true), false], ['going around at 179 m: still down', gear(false, 179, 2, 160, true), true],
  ] as const) { assert.equal(got, expected, `gear: ${name}`); check.sample() }

  // What cameras and labels follow: 3 m above the wheels up to 5 m, on the wheels' height from 45 m, never against their motion.
  near(trackingHeight(0), 3, 1e-9, 'tracked on the ground'); near(trackingHeight(5), 8, 1e-9, 'tracked at 5 m'); near(trackingHeight(25), 26.5, 1e-9, 'tracked at 25 m'); near(trackingHeight(45), 45, 1e-9, 'tracked at 45 m')
  for (let cm = 0; cm <= 5000; cm++) {
    const rise = trackingHeight(cm / 100 + 0.01) - trackingHeight(cm / 100)
    assert.ok(rise > 0 && rise <= 0.010001, `the tracked point follows the wheels at ${cm} cm`)
    check.sample()
  }
})

acceptance('MOT-1', 'every type stands on its lowest wheel at any pitch', { samples: 20_000 }, (check) => {
  // Aircraft frame: z nose, y up. Nose up lifts a point ahead of the origin.
  near(pitchedHeight([3, 0, 10], [1, 1, 1], 30 * DEG), 5, 1e-9, 'a point 10 m ahead, 30 degrees up')
  near(pitchedHeight([3, 2, 0], [9, 3, 7], 60 * DEG), 3, 1e-9, 'height is stretched by the second scale')
  near(pitchedHeight([3, 0, 10], [9, 3, 2], -30 * DEG), -10, 1e-9, 'length by the third')
  near(originHeight([], [1, 1, 1], 0.1, 1.2), 1.2, 1e-9, 'no wheels: the origin is at the wheel height')
  let turned = 0
  for (const shapes of byGeneric().values()) for (const shape of shapes) {
    const mains = shape.wheels.filter((w) => w.main), noses = shape.wheels.filter((w) => !w.main)
    assert.ok(mains.length >= 2 && noses.length >= 1, `${shape.modelId} has main wheels and a nose wheel`)
    const lastMain = Math.min(...mains.map((w) => w.at[2])), firstMain = Math.max(...mains.map((w) => w.at[2])), nose = Math.min(...noses.map((w) => w.at[2]))
    assert.ok(nose > firstMain, `${shape.modelId}: the nose wheel is ahead`)
    for (const degrees of [-1.5, 0, 2, 4.5, 8, 12]) for (const wheelHeightM of [0, 0.4, 2.5, 60]) {
      const { main, nose: noseHeight, wrong } = wheelsOf(shape, { attitude: degrees * DEG, wheelHeightM })
      assert.ok(wrong < 1e-6, `${shape.type}: wheelHeights is right for ${degrees} degrees`)
      near(Math.min(main, noseHeight), wheelHeightM, 1e-6, `${shape.type} at ${degrees} degrees: its lowest wheel`)
      near(degrees < 0 ? noseHeight : main, wheelHeightM, degrees === 0 ? 0.1 : 1e-6, `${shape.type} at ${degrees} degrees: ${degrees < 0 ? 'the nose' : 'a main'} wheel is the lowest`)
      if (degrees > 0) { // it turns about the rearmost main wheels
        near(noseHeight - main, (nose - lastMain) * shape.scale[2] * Math.sin(degrees * DEG), 0.1, `${shape.type} at ${degrees} degrees: the nose wheel is up`)
        turned++
      }
      check.sample(shape.wheels.length)
    }
  }
  assert.ok(turned > 0)
})

// ---------------------------------------------------------------- whole flights, drawn

const rotationKt: Record<string, number> = { widebody: 150, widebody3: 150, widebody4: 155, narrowbody: 140, regional: 135, bizjet: 115, turboprop: 105, light: 55 } // js/pose.js:59
// The true height at the moment the aircraft was at this place along the runway.
const heightWhere = (way: Course, alongM: number): number => {
  let from = 0, to = way.endsS
  for (let i = 0; i < 40; i++) { const mid = (from + to) / 2; if (way.at(mid).alongM < alongM) from = mid; else to = mid }
  return way.at(from).heightM
}

const quick: Reporting = { everyMs: 1000, lagMs: () => 400 }

// One landing of every type. `exact`: the reports are right, so the drawn height must be the true one all the way down.
function checkLanding(pack: AirportPack, how: (generic: string) => Reporting, frameMs: () => number, exact: boolean, groups: Map<string, Shape[]>): { frames: number; worst: Worst } {
  const runway = runwayOf(pack), worst = new Worst(), touched = new Map<string, { at: number; along: number; attitude: number }>(), noseWasUp = new Map<string, number>()
  let frames = 0
  for (const generic of WINGED) {
    const { approachKt } = speedsOf(generic), way = landing(approachKt, -3500), shapes = groups.get(generic)!
    fly(pack, [{ aircraft: [flyer(generic)], reports: reports(pack, runway, way, how(generic)) }], way.endsS, (frame) => {
      const { pose, before, seconds } = frame
      if (seconds < 2) return
      frames++
      const along = runway.where(pose).alongM, say = sayFrame(generic, frame, along), contact = touched.get(generic)
      if (before) worst.see('attitude change in a frame, degrees', Math.abs(pose.attitude - before.attitude) / DEG, say)
      if (before) worst.see('height change in a frame', Math.abs(pose.wheelHeightM - before.wheelHeightM), say)
      worst.see('below the ground', -pose.wheelHeightM, say)
      if (!contact && pose.wheelHeightM <= 0.1) touched.set(generic, { at: seconds, along, attitude: pose.attitude })
      // The standard approach has full weight from 300 m before the threshold, whatever a high report says. The drawn
      // aircraft is about two seconds in reaching it.
      const expected = standardHeight(along)
      const settled = contact !== undefined && seconds >= contact.at + 1
      for (const shape of shapes) {
        const { main, nose, wrong } = wheelsOf(shape, pose), where = sayFrame(shape, frame, along)
        worst.see('wheelHeights against our own sums', wrong, where)
        if (settled || along >= 650) worst.see('main wheels off the ground after touchdown', Math.abs(main), where)
        else if (exact || along > -150) worst.see('main wheels from the expected height', Math.abs(main - expected), where)
        if (contact && seconds >= contact.at + 6) worst.see('nose wheel off the ground 6 s after touchdown', Math.abs(nose), where)
        if (contact && seconds < contact.at + 0.9) noseWasUp.set(shape.type, Math.min(noseWasUp.get(shape.type) ?? Infinity, nose - main))
      }
      if (contact && seconds >= contact.at && seconds < contact.at + 0.9) worst.see('nose lowered too early, degrees', (contact.attitude - pose.attitude) / DEG, say)
      if (contact && seconds >= contact.at + 1) assert.ok(pose.onSurface && pose.gearDown, `on the ground, gear down: ${say()}`)
      if (pose.touchdownDrawnAt !== undefined) assert.ok(contact && Math.abs((pose.touchdownDrawnAt - START) / 1000 - contact.at) < 1.5, `the drawn touchdown is when the wheels touch: ${say()}`)
      else assert.ok(!contact || seconds < contact.at + 1.5, `a drawn touchdown is noted: ${say()}`)
    }, { frameMs })
    const contact = touched.get(generic)
    assert.ok(contact, `${generic} touched down`)
    assert.ok(contact.along >= 380 && contact.along <= 560, `${generic}: the wheels touch near 500 m past the threshold, at ${contact.along.toFixed(0)}`)
    // About 6 degrees nose up when the wheels touch (old app: 5 to 8).
    assert.ok(contact.attitude > 4 * DEG && contact.attitude < 8 * DEG, `${generic} touches down ${(contact.attitude / DEG).toFixed(1)} degrees nose up`)
    for (const shape of shapes) assert.ok(noseWasUp.get(shape.type)! > 0.1, `${shape.type}: the nose wheel is held up after the touchdown, ${noseWasUp.get(shape.type)} m`)
  }
  return { frames, worst }
}
const holdLanding = (worst: Worst) => {
  worst.atMost(1e-6, 'wheelHeights against our own sums', 'below the ground')
  worst.atMost(0.1, 'main wheels off the ground after touchdown', 'main wheels from the expected height', 'nose wheel off the ground 6 s after touchdown')
  worst.atMost(0.4, 'height change in a frame')
  worst.atMost(0.25, 'attitude change in a frame, degrees') // the old app's limit, scripts/chase-smooth.cjs
  worst.atMost(0.5, 'nose lowered too early, degrees')
}

acceptance('MOT-1', 'approach, touchdown and rollout of every type, by exact reports', { samples: 40_000, timeoutMs: 180_000 }, (check) => {
  const groups = byGeneric()
  for (const id of ['testfield', 'kmsp'] as const) for (const frameMs of id === 'kmsp' ? [SMOOTH] : [SMOOTH, UNEVEN()]) {
    const { frames, worst } = checkLanding(testPack(id), () => quick, frameMs, true, groups)
    holdLanding(worst)
    check.sample(frames)
  }
})

// What real receivers give: 25 ft steps, a few metres out, and a ground flag long after the wheels.
const lateFlag = (everyMs: number, altitude: NonNullable<Reporting['altitude']>) => (generic: string): Reporting => {
  const touchesAt = 4000 / (speedsOf(generic).approachKt * KT)
  return { everyMs, lagMs: () => 600, steps: true, altitude, ground: (truth, s) => (truth.onSurface && s > touchesAt + 10 ? 'ground' : 'air') }
}
acceptance('MOT-1', 'touchdown when the altitude comes in steps, too high, and the ground flag 10 s late', { samples: 40_000, timeoutMs: 180_000 }, (check) => {
  const groups = byGeneric()
  for (const everyMs of [1000, 2000, 5000]) {
    const { frames, worst } = checkLanding(testPack('testfield'), lateFlag(everyMs, (h) => ({ geomM: h + 6 })), SMOOTH, false, groups)
    holdLanding(worst)
    check.sample(frames)
  }
})

// The old app got this wrong: with pressure altitude alone, on a day it reads 30 m high, each late airborne report began the
// touchdown again, so the nose wheel stayed up to 5 m high until the ground flag came. A drawn touchdown ends only when a
// report shows the aircraft climbing. SPEC: "The nose wheel ... lowers after touchdown. Attitude continuous."
acceptance('MOT-1', 'the same with pressure altitude only, 30 m too high: one touchdown, and the nose comes down', { samples: 40_000, timeoutMs: 180_000 }, (check) => {
  const { frames, worst } = checkLanding(testPack('testfield'), lateFlag(2000, (h) => ({ baroM: h + 30 })), SMOOTH, false, byGeneric())
  holdLanding(worst)
  check.sample(frames)
})

acceptance('MOT-1', 'a report that is too low does not land an aircraft short', { samples: 400 }, (check) => {
  const pack = testPack('testfield'), runway = runwayOf(pack), way = landing(130, -3500)
  // Within the last 1,000 m the reports say 0 m, as recorded arrivals do up to 400 m before they touch.
  const low = reports(pack, runway, way, { ...quick, altitude: (h) => ({ geomM: h < 65 ? 0 : h }) })
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: low }], way.endsS, (frame) => {
    const along = runway.where(frame.pose).alongM
    if (along > -250 && along < 300) {
      assert.ok(frame.pose.wheelHeightM >= 0.6 * standardHeight(along) - 0.1, `at least 0.6 of the standard height at ${along.toFixed(0)} m: ${frame.pose.wheelHeightM}`)
      check.sample()
    }
    if (along < 200) assert.ok(!frame.pose.onSurface, `not on the ground at ${along.toFixed(0)} m`)
    if (along > 650) assert.ok(frame.pose.wheelHeightM <= 0.1, 'down after 650 m')
  })
})

acceptance('MOT-1', 'going around after a low approach, the wheels leave the runway again', { samples: 600 }, (check) => {
  const pack = testPack('testfield'), runway = runwayOf(pack)
  // Down to 20 m above the standard approach's end, level for a moment, then up: the runway is never touched in truth.
  for (const lowestM of [4, 25]) {
    const lowAt = 300 - lowestM / Math.tan(3 * DEG), v = 135 * KT, upAt = (lowAt + 3500) / v
    const way = course({ alongM: -3500, speedMps: v }, upAt + 40, (now, s) => {
      const up = Math.max(0, s - upAt)
      return { accelerationMps2: 0, onSurface: false, heightM: s < upAt ? standardHeight(now.alongM) : lowestM + (up <= 4 ? up * up : 16 + 8 * (up - 4)) }
    })
    const worst = new Worst()
    fly(pack, [{ aircraft: [flyer('narrowbody')], reports: reports(pack, runway, way, { ...quick, status: (t) => status('arriving', t.verticalMps > 1.5 ? 'climbing' : 'descending') }) }], way.endsS, (frame) => {
      const { pose, before, seconds } = frame, say = sayFrame('narrowbody', frame, runway.where(pose).alongM)
      if (seconds < 2 || !before) return
      worst.see('height change in a frame', Math.abs(pose.wheelHeightM - before.wheelHeightM), say)
      worst.see('attitude change in a frame, degrees', Math.abs(pose.attitude - before.attitude) / DEG, say)
      if (seconds > upAt + 16) {
        const true_ = way.at((runway.where(pose).alongM + 3500) / v).heightM
        worst.see('main wheels from the expected height', Math.abs(pose.wheelHeightM - true_), say)
        assert.ok(!pose.onSurface, `in the air again: ${say()}`)
        check.sample()
      }
    })
    worst.atMost(0.1, 'main wheels from the expected height')
    worst.atMost(0.4, 'height change in a frame')
    worst.atMost(0.25, 'attitude change in a frame, degrees')
  }
})

// Take-off. The server says when it rolls; the drawn nose rises at the shape's own speed, on the main wheels.
acceptance('MOT-1', 'roll, rotation and climb of every type', { samples: 40_000, timeoutMs: 180_000 }, (check) => {
  const groups = byGeneric(), pack = testPack('testfield'), runway = runwayOf(pack)
  const rollStatus = (rolls: number, leaves: number): NonNullable<Reporting['status']> => (_, s) =>
    s < rolls ? status('departing', 'on-runway', { phase: 'lineup', runway: runway.end.name, why: 'test' })
      : s < leaves ? status('departing', 'takeoff-roll', { phase: 'roll', runway: runway.end.name, why: 'test' })
        : status('departing', 'climbing', { phase: 'airborne', runway: runway.end.name, why: 'test' })
  // The second kind is what real feeds do (js/takeofftrack.js:1-5): the ground flag clears 12 s before the wheels leave, with an altitude 40 m too high.
  for (const flagClearsEarly of [false, true]) for (const generic of WINGED) {
    const way = departure(generic), { leavesKt } = speedsOf(generic), shapes = groups.get(generic)!, worst = new Worst(), noseUp = new Map<string, number>()
    const rotatesAt = way.rollsAtS + (rotationKt[generic]! * KT) / 2
    const how: Reporting = {
      everyMs: 1000, lagMs: () => 400, status: rollStatus(way.rollsAtS, way.leavesAtS),
      ...(flagClearsEarly ? { ground: (t, s) => (s < way.leavesAtS - 12 ? 'ground' : 'air'), altitude: (h) => ({ geomM: h === 0 ? 40 : h }) } satisfies Partial<Reporting> : {}),
    }
    const all = reports(pack, runway, way, how)
    const airborneAt = (all.find((r) => r.seconds >= way.leavesAtS)!.receivedAt - START) / 1000
    let rotated: number | undefined, last = 0
    fly(pack, [{ aircraft: [flyer(generic)], reports: all }], way.endsS, (frame) => {
      const { pose, before, seconds } = frame, along = runway.where(pose).alongM, say = sayFrame(`${generic} leaving at ${leavesKt} kt`, frame, along)
      if (seconds < 1) return
      if (before) worst.see('attitude change in a frame, degrees', Math.abs(pose.attitude - before.attitude) / DEG, say)
      if (before) worst.see('height change in a frame', Math.abs(pose.wheelHeightM - before.wheelHeightM), say)
      if (seconds > airborneAt) worst.see('sinks back after lift-off', last - pose.wheelHeightM, say)
      last = pose.wheelHeightM
      if (rotated === undefined && pose.attitude > 0.5 * DEG) rotated = seconds
      if (pose.rotationDrawnAt !== undefined && rotated !== undefined) assert.ok(rotated - (pose.rotationDrawnAt - START) / 1000 < 2, `the noted rotation is the drawn one: ${say()}`)
      if (seconds < airborneAt) assert.ok(pose.onSurface && pose.gearDown, `on the runway, gear down: ${say()}`)
      if (seconds > airborneAt + 12) assert.ok(!pose.gearDown, `climbing, gear up: ${say()}`)
      for (const shape of shapes) {
        const { main, nose, wrong } = wheelsOf(shape, pose), where = sayFrame(shape, frame, along)
        worst.see('wheelHeights against our own sums', wrong, where)
        if (seconds < airborneAt) worst.see('main wheels off the runway in the roll', Math.abs(main), where)
        if (seconds < rotatesAt) worst.see('nose wheel off the runway before rotation', Math.abs(nose), where)
        if (seconds < airborneAt) noseUp.set(shape.type, nose - main)
        // From 10 s after lift-off the drawn height is the reported climb.
        if (seconds > airborneAt + 12) worst.see('main wheels from the expected height', Math.abs(main - heightWhere(way, along)), where)
      }
      check.sample()
    })
    assert.ok(rotated !== undefined && rotated >= rotatesAt && rotated < rotatesAt + 2.6, `${generic}: the nose rises from ${rotationKt[generic]} kt, at ${rotated} s, expected ${rotatesAt.toFixed(1)}`)
    for (const shape of shapes) assert.ok(noseUp.get(shape.type)! > 0.15, `${shape.type}: the nose wheel is ${noseUp.get(shape.type)} m up before the wheels leave`)
    worst.atMost(1e-6, 'wheelHeights against our own sums')
    worst.atMost(0.1, 'main wheels off the runway in the roll', 'nose wheel off the runway before rotation', 'main wheels from the expected height')
    worst.atMost(0.01, 'sinks back after lift-off')
    worst.atMost(0.4, 'height change in a frame')
    worst.atMost(0.25, 'attitude change in a frame, degrees')
  }
})

acceptance('MOT-1', 'gear up in cruise, from the first frame on', { samples: 1000 }, (check) => {
  const pack = testPack('testfield'), way = course({ alongM: 0, speedMps: 280 * KT }, 20, () => ({ accelerationMps2: 0, heightM: 3000, onSurface: false }))
  for (const generic of ['widebody', 'narrowbody', 'bizjet'])
    fly(pack, [{ aircraft: [flyer(generic)], reports: reports(pack, runwayOf(pack), way, { ...quick, status: () => status('passing', 'level') }) }], way.endsS, ({ pose, seconds }) => {
      assert.ok(!pose.gearDown && !pose.onSurface, `a ${generic} in cruise at ${seconds} s`)
      check.sample()
    })
})

acceptance('MOT-1', 'a rejected take-off puts the nose down again and never leaves the ground', { samples: 1000 }, (check) => {
  const pack = testPack('testfield'), runway = runwayOf(pack), top = 146 * KT, brakesAt = top / 2
  const way = course({ alongM: 60, speedMps: 0 }, brakesAt + 45, (_, s) => ({ accelerationMps2: s < brakesAt ? 2 : -2.5, heightM: 0, onSurface: true }))
  const all = reports(pack, runway, way, { ...quick, status: (_, s) => status(s < brakesAt ? 'departing' : 'ground', s < brakesAt ? 'takeoff-roll' : 'on-runway', { phase: s < brakesAt ? 'roll' : 'rejected', why: 'test' }) })
  let highest = 0
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: all }], way.endsS, ({ pose, before, seconds }) => {
    highest = Math.max(highest, pose.attitude / DEG)
    assert.ok(pose.onSurface && pose.wheelHeightM <= 0.1, `on the ground at ${seconds} s`)
    if (before) assert.ok(Math.abs(pose.attitude - before.attitude) <= 0.25 * DEG, `the nose moves smoothly at ${seconds} s`)
    if (seconds > brakesAt + 6) assert.ok(pose.attitude < 0.1 * DEG, `the nose is down at ${seconds} s`)
    check.sample()
  })
  assert.ok(highest > 2, `the nose had begun to rise: ${highest}`)
})

// Taxiing: everything that has wheels, level, on all of them, whatever a report leaves out.
acceptance('MOT-1', 'taxiing, stopped and restarted, with the ground flag and the altitude coming and going', { samples: 4000 }, (check) => {
  const groups = byGeneric(), pack = testPack('testfield'), runway = runwayOf(pack), worst = new Worst()
  const way = course({ alongM: 200, speedMps: 8 }, 60, (now, s) => ({ accelerationMps2: s > 20 && s < 30 ? -1 : s > 40 && now.speedMps < 10 ? 1 : 0, heightM: 0, onSurface: true }))
  const all = reports(pack, runway, way, {
    everyMs: 2000, lagMs: () => 700, acrossM: 180,
    ground: (_, s) => (s > 4 && s % 12 >= 6 ? 'air' : s % 12 >= 4 ? 'unknown' : 'ground'), altitude: (_, n) => (n % 3 === 0 ? {} : { geomM: n % 3 === 1 ? 7 : -9 }),
  })
  fly(pack, [{ aircraft: ALL.map(flyer), reports: all }], way.endsS, (frame) => {
    assert.ok(frame.pose.onSurface && frame.pose.gearDown, `${frame.aircraft.generic} is on the ground, gear down, at ${frame.seconds} s`)
    worst.see('pitch, degrees', Math.abs(frame.pose.attitude) / DEG, sayFrame(frame.aircraft.generic, frame, 0))
    for (const shape of groups.get(frame.aircraft.generic)!) {
      const { main, nose } = wheelsOf(shape, frame.pose), where = sayFrame(shape, frame, 0)
      worst.see('main wheels off the ground', Math.abs(main), where)
      worst.see('nose wheel off the ground', Math.abs(nose), where)
    }
    check.sample()
  })
  worst.atMost(0.1, 'main wheels off the ground', 'nose wheel off the ground', 'pitch, degrees')
})

// A helicopter has no approach to be put on: it is drawn as reported, level, and lands where it says.
acceptance('MOT-1', 'a helicopter comes down as reported, beside and on the runway', { samples: 2000 }, (check) => {
  const groups = byGeneric(), pack = testPack('testfield'), runway = runwayOf(pack)
  for (const acrossM of [0, 400]) {
    const worst = new Worst(), v = 30, downAt = 50
    const way = course({ alongM: -1200, speedMps: v }, 70, (_, s) => ({ accelerationMps2: s >= 35 && s < downAt ? -v / 15 : 0, heightM: Math.max(0, 3 * (downAt - s)), onSurface: s >= downAt }))
    fly(pack, [{ aircraft: [flyer('heli')], reports: reports(pack, runway, way, { ...quick, acrossM }) }], way.endsS, (frame) => {
      const { pose, before, seconds } = frame, say = sayFrame('heli', frame, runway.where(pose).alongM)
      if (seconds < 2) return
      worst.see('pitch, degrees', Math.abs(pose.attitude) / DEG, say)
      if (before) worst.see('height change in a frame', Math.abs(pose.wheelHeightM - before.wheelHeightM), say)
      // Steady flight: while it does not slow down, the drawn place tells when it was there.
      if (seconds < 34) worst.see('from the reported height', Math.abs(pose.wheelHeightM - 3 * (downAt - (runway.where(pose).alongM + 1200) / v)), say)
      if (seconds > downAt + 5) for (const shape of groups.get('heli')!) worst.see('off the ground', Math.abs(wheelsOf(shape, pose).main) + Math.abs(wheelsOf(shape, pose).nose), sayFrame(shape, frame, 0))
      check.sample()
    })
    worst.atMost(0.1, 'pitch, degrees', 'from the reported height', 'off the ground')
    worst.atMost(0.4, 'height change in a frame')
  }
})
