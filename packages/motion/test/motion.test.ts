// Whole flights, all invented. The acceptance tests MOT-1 to MOT-3 hold the main cases; these are the ones beside them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, Flight } from '@msp-live/model'
import { createMotion } from '@msp-live/motion'
import type { MotionFrame } from '@msp-live/motion'
import { testPack } from '../../../tests/harness/index.ts'
import { DEG, KT, START, course, flightOf, fly, kindOf, landing, reports, runwayOf, speedsOf, status } from '../../../tests/fixtures/flying.ts'
import type { Reporting } from '../../../tests/fixtures/flying.ts'

const pack = testPack('testfield'), runway = runwayOf(pack), ID = 'icao:a00000' as AircraftId
const flyer = (generic: string) => ({ generic, kind: kindOf(generic) })
const quick: Reporting = { everyMs: 1000, lagMs: () => 400 }
const wobble = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x) }

test('a late airborne report does not begin the touchdown again, whatever its altitude says', () => {
  // Pressure altitude 30 m high, ground flag 12 s late, and no vertical rate in half of the reports.
  const way = landing(132, -3500), touchesAt = 4000 / (132 * KT), touchdowns = new Set<number>()
  const late = reports(pack, runway, way, { everyMs: 2000, lagMs: () => 600, steps: true, altitude: (h) => ({ baroM: h + 30 }), ground: (t, s) => (t.onSurface && s > touchesAt + 12 ? 'ground' : 'air') })
  late.forEach(({ position }, n) => { if (n % 2) delete position.verticalRateFpm })
  let nose = Infinity
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: late }], way.endsS, ({ pose, seconds }) => {
    if (pose.touchdownDrawnAt !== undefined) touchdowns.add(pose.touchdownDrawnAt)
    if (seconds > touchesAt + 6 && seconds < touchesAt + 12) nose = Math.min(nose, pose.attitude)
    if (seconds > touchesAt + 3) assert.ok(pose.wheelHeightM < 0.1 && pose.onSurface, `down at ${seconds} s`)
  })
  assert.equal(touchdowns.size, 1)
  assert.ok(nose < 0.1 * DEG, `the nose wheel is down before the ground flag: ${nose / DEG}`)
})

test('a ground report that comes before the drawn touchdown brings the wheels down in about a second', () => {
  // Straight down 3 degrees without a flare, to touch 300 m past the threshold: 200 m short of the standard approach.
  const v = 140 * KT, touchesAt = 3800 / v, slope = Math.tan(3 * DEG)
  const way = course({ alongM: -3500, speedMps: v }, touchesAt + 15, (now) => ({
    accelerationMps2: now.alongM >= 300 ? -1.8 : 0, heightM: Math.max(0, (300 - now.alongM) * slope), onSurface: now.alongM >= 300,
  }))
  const all = reports(pack, runway, way, quick), told = all.find(({ position }) => position.ground === 'ground')!, toldAt = (told.position.receivedAt - START) / 1000
  let highest = 0, frames = 0
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: all }], way.endsS, ({ pose, before, seconds, frameS }) => {
    if (before) assert.ok(before.wheelHeightM - pose.wheelHeightM < 8 * frameS + 0.01, `it does not drop at ${seconds} s`)
    if (seconds > toldAt + 1.2) { highest = Math.max(highest, pose.wheelHeightM); frames++ }
  })
  assert.ok(frames > 300); assert.ok(highest < 0.1, `${highest} m above the runway`)
})

test('heights of two kinds are not taken for a climb after the touchdown', () => {
  const way = landing(132, -3500), touchesAt = 4000 / (132 * KT)
  const mixed = reports(pack, runway, way, { ...quick, ground: () => 'air', altitude: (h, n) => (n % 2 ? { baroM: h + 60 } : { geomM: h + 16 }) })
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: mixed }], way.endsS, ({ pose, seconds }) => { if (seconds > touchesAt + 3) assert.ok(pose.onSurface, `down at ${seconds} s`) })
})

test('a slow aircraft without a vertical rate leaves the runway again once it has gained 60 ft', () => {
  // A light aircraft at 66 kt touches and goes: too slow for the rule by rate, so the height has to tell.
  const v = 66 * KT, upAt = 4100 / v
  const way = course({ alongM: -3500, speedMps: v }, upAt + 40, (now, s) => ({ accelerationMps2: 0, onSurface: false, heightM: s < upAt ? Math.max(0, (300 - now.alongM) * Math.tan(3 * DEG)) : 3 * (s - upAt) }))
  const all = reports(pack, runway, way, quick)
  for (const { position } of all) delete position.verticalRateFpm
  let touched = false, last = 0
  fly(pack, [{ aircraft: [flyer('light')], reports: all }], way.endsS, ({ pose, before, seconds }) => {
    touched ||= pose.onSurface
    if (before) assert.ok(Math.abs(pose.wheelHeightM - before.wheelHeightM) < 0.4, `no step at ${seconds} s`)
    last = pose.wheelHeightM
    if (seconds > upAt + 12) assert.ok(!pose.onSurface, `flying at ${seconds} s`)
  })
  // Without a rate the drawn height trails the reports by about 3 s of climb.
  assert.ok(touched); assert.ok(last > 3 * 36 && last < 3 * 40, `at its height in the end: ${last}`)
})

test('an aircraft that only flew along the runway is not left on the ground behind it', () => {
  // Level at 100 m: drawn onto the approach, as the old app did, but released where the runway ends.
  const v = 120 * KT, endM = runway.end.lengthM, way = course({ alongM: -3000, speedMps: v }, (endM + 3000) / v + 25, () => ({ accelerationMps2: 0, heightM: 100, onSurface: false }))
  let last = 0
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: reports(pack, runway, way, quick) }], way.endsS, ({ pose, before }) => {
    if (before) assert.ok(Math.abs(pose.wheelHeightM - before.wheelHeightM) < 0.5, 'no step')
    last = pose.wheelHeightM
  })
  assert.ok(Math.abs(last - 100) < 1, `at its height again: ${last}`)
})

test('reports 5 s apart and 0.5 to 4.5 s late never stop a rollout in the middle', () => {
  let slowest = Infinity, frames = 0
  for (let seed = 0; seed < 8; seed++) for (const generic of ['narrowbody', 'widebody4', 'turboprop']) {
    const { approachKt } = speedsOf(generic), way = landing(approachKt, -4000), touchesAt = 4500 / (approachKt * KT)
    const late = reports(pack, runway, way, {
      everyMs: 5000, lagMs: (n) => 500 + 4000 * wobble(n + seed * 77), jitterMs: (n) => 400 * wobble(n + 500 + seed * 31), steps: true,
      ground: (t, s) => (t.onSurface && s > touchesAt + 9 ? 'ground' : 'air'),
    })
    fly(pack, [{ aircraft: [flyer(generic)], reports: late }], way.endsS, ({ pose, before, seconds, frameS }) => {
      const true_ = way.at(seconds - 0.45).speedMps
      if (!before || seconds < 8 || true_ < 16) return
      const step = runway.where(pose).alongM - runway.where(before).alongM
      assert.ok(step >= 0, 'never backwards')
      slowest = Math.min(slowest, step / frameS / true_); frames++
    })
  }
  assert.ok(frames > 20_000); assert.ok(slowest > 0.4, `at its slowest it is drawn at ${slowest.toFixed(2)} of its speed`)
})

// ---------------------------------------------------------------- the filmed arrival, and coming and going

const filmed: Partial<MotionFrame> = { filmed: { aircraftId: ID, mayCoast: true, runway: runway.end.name } }

test('the filmed arrival coasts through a gap of 30 s without a jump, on final and in the rollout', () => {
  for (const from of [35, 62]) {
    const way = landing(132, -3500, 60), all = reports(pack, runway, way, { ...quick, altitude: (h) => ({ geomM: h + 4, baroM: h }), only: (s) => s <= from || s >= from + 30 })
    let coasted = 0, down = false, dropped = 0, slowest = Infinity
    fly(pack, [{ aircraft: [flyer('narrowbody')], reports: all }], from + 40, ({ pose, before, seconds, frameS }) => {
      if (!before || seconds < 3) return
      const step = runway.where(pose).alongM - runway.where(before).alongM
      assert.ok(step > -0.6 && step < 80 * frameS + 1.1, `at ${seconds.toFixed(2)} s: ${step} m`)
      assert.ok(Math.abs(pose.wheelHeightM - before.wheelHeightM) < 0.4, `height at ${seconds} s`)
      if (pose.estimate) {
        coasted++; down ||= pose.estimate.onSurface
        assert.equal(pose.fade, 1); assert.equal(pose.estimate.runway, runway.end.name)
        assert.ok(Math.abs(pose.estimate.sinceMs - (seconds - from) * 1000) < 1)
        if (pose.estimate.onSurface) assert.ok(pose.onSurface && pose.touchdownDrawnAt !== undefined && Math.abs(pose.estimate.altMslFt - pack.elevationMslFt) < 1e-6)
      } else if (seconds > from + 15 && seconds < from + 30) dropped++
      // Back on real reports it goes on at once, and does not wait for the second one.
      if (seconds > from + 30.5 && seconds < from + 31.4) slowest = Math.min(slowest, step / frameS / way.at(seconds).speedMps)
    }, { frame: () => filmed })
    assert.ok(coasted > 800, `${coasted} frames`); assert.equal(dropped, 0); assert.ok(down); assert.ok(slowest > 0.4, `${from}: ${slowest}`)
  }
})

test('after 45 s it holds on the ground where the estimate left it, also when the server has dropped it at once', () => {
  const way = landing(132, -3500), all = reports(pack, runway, way, { ...quick, only: (s) => s <= 30 }), motion = createMotion(pack)
  const last = all.at(-1)!, flights = new Map([[ID, flightOf(ID, 'jet', last)]]), traits = () => ({ generic: 'narrowbody' })
  for (const dropped of [false, true]) {
    motion.reset(); assert.equal(motion.drawn.size, 0)
    motion.setFlights(flights, traits)
    let before: { lat: number; lon: number } | undefined
    for (let s = 1; s < 60; s += 1 / 60) {
      if (dropped) motion.setFlights(new Map(), traits)
      motion.step({ now: last.observedAt + s * 1000, jump: false, easeFast: false, feedFailing: false, ...filmed })
      const pose = motion.drawn.get(ID)
      if (dropped && s > 45) { assert.equal(pose, undefined); continue }
      assert.ok(pose); assert.equal(pose.coastEnded, s > 45)
      if (s > 45) {
        assert.equal(pose.estimate, undefined); assert.ok(pose.onSurface && pose.wheelHeightM < 0.05, `on the runway: ${pose.wheelHeightM}`)
        if (before) assert.deepEqual({ lat: pose.lat, lon: pose.lon }, before)
        before = { lat: pose.lat, lon: pose.lon }
      }
    }
  }
})

test('a departure does not coast, and one that is not filmed is dropped with its flight', () => {
  const position = reports(pack, runway, landing(132, -3500), quick)[20]!, motion = createMotion(pack), traits = () => ({ generic: 'narrowbody' })
  const step = (s: number, more: Partial<MotionFrame>) => motion.step({ now: position.observedAt + s * 1000, jump: false, easeFast: false, feedFailing: false, ...more })
  motion.setFlights(new Map([[ID, flightOf(ID, 'jet', position)]]), traits)
  step(1, {}); step(20, { filmed: { aircraftId: ID, mayCoast: false, runway: runway.end.name } })
  assert.equal(motion.drawn.get(ID)?.estimate, undefined)
  motion.setFlights(new Map(), traits); step(21, {})
  assert.equal(motion.drawn.size, 0)
})

test('a new aircraft is drawn at once where it is now, facing its way', () => {
  const way = course({ alongM: -20_000, speedMps: 100 }, 5, () => ({ accelerationMps2: 0, heightM: 1500, onSurface: false }))
  const first = reports(pack, runway, way, { ...quick, lagMs: () => 3000 })[0]!, motion = createMotion(pack)
  motion.setFlights(new Map([[ID, flightOf(ID, 'jet', first)]]), () => ({ generic: 'narrowbody' }))
  motion.step({ now: first.receivedAt, jump: false, easeFast: false, feedFailing: false })
  const pose = motion.drawn.get(ID)!
  assert.ok(Math.abs(runway.where(pose).alongM + 19_700) < 1); assert.equal(pose.headingDeg, runway.end.trueBearingDeg)
})

test('a status that changes without a new report lifts nothing off and puts nothing down in one frame', () => {
  // The ground flag has cleared early and the altitude is 40 m too high: only the status keeps the wheels down.
  const way = course({ alongM: 300, speedMps: 60 }, 5, () => ({ accelerationMps2: 0, heightM: 0, onSurface: true }))
  const one = reports(pack, runway, way, { ...quick, ground: () => 'air', altitude: () => ({ geomM: 40 }) })[0]!, motion = createMotion(pack)
  const flight = (more: Pick<Flight, 'role' | 'phase' | 'takeoff'>) => new Map([[ID, { ...flightOf(ID, 'jet', one), ...more }]])
  const roll = status('departing', 'takeoff-roll', { phase: 'roll', why: 'test' }), climb = status('departing', 'climbing', { phase: 'airborne', why: 'test' })
  let height = 0
  for (let s = 0; s < 14; s += 1 / 60) {
    if (s === 0) motion.setFlights(flight(roll), () => ({ generic: 'narrowbody' }))
    if (Math.abs(s - 2) < 1 / 120) motion.setFlights(flight(climb), () => ({ generic: 'narrowbody' }))
    motion.step({ now: START + 400 + s * 1000, jump: false, easeFast: false, feedFailing: false })
    const now = motion.drawn.get(ID)!.wheelHeightM
    if (s < 1.9) assert.equal(now, 0)
    assert.ok(now - height < 0.4, `${now - height} m at ${s}`); height = now
  }
  assert.ok(height > 38)
})

test('an aircraft crosses the 180th meridian without a jump', () => {
  const motion = createMotion({ ...pack, center: { lat: 0, lon: 179.99 }, runwayEnds: [] }), traits = () => ({ generic: 'narrowbody' })
  const one = reports(pack, runway, course({ alongM: 0, speedMps: 100 }, 1, () => ({ accelerationMps2: 0, heightM: 1500, onSurface: false })), quick)[0]!
  let last: number | undefined, crossed = false
  for (let s = 0; s < 40; s += 1 / 60) {
    const n = Math.floor(s / 2), observedAt = START + n * 2000, lon = 179.99 + (n * 200) / 111320
    const position = { ...one.position, observedAt, receivedAt: observedAt, movedAt: observedAt, lat: 0, lon: lon > 180 ? lon - 360 : lon, trackDeg: 90 }
    crossed ||= lon > 180
    motion.setFlights(new Map([[ID, flightOf(ID, 'jet', { ...one, position })]]), traits)
    motion.step({ now: START + s * 1000, jump: false, easeFast: false, feedFailing: false })
    const drawnLon = motion.drawn.get(ID)!.lon
    if (last !== undefined) assert.ok(Math.abs(drawnLon - last) < 0.0001, `${last} to ${drawnLon}`)
    last = drawnLon
  }
  assert.ok(crossed)
})
