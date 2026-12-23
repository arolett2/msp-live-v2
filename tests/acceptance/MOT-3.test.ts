// An arrival shaped like recorded ones (uneven delays, 25 ft steps, a late ground flag), drawn from reports 1, 2 and 5 s
// apart. Limits: SPEC section 12 and the old app's scripts/chase-smooth.cjs. Every flight is invented.
import assert from 'node:assert/strict'
import { originHeight } from '@msp-live/motion'
import { acceptance, testPack } from '../harness/index.ts'
import { DEG, KT, SMOOTH, UNEVEN, Worst, bundledShapes, course, fly, kindOf, reports, runwayOf, speedsOf, standardHeight } from '../fixtures/flying.ts'
import type { Course, Frame, Reporting, Shape } from '../fixtures/flying.ts'

const WINGED = ['widebody', 'widebody3', 'widebody4', 'narrowbody', 'regional', 'bizjet', 'turboprop', 'light']
type Flyer = { generic: string; kind: Shape['kind'] }
const flyer = (generic: string): Flyer => ({ generic, kind: kindOf(generic) })
const FROM_M = -9000

// 25 kt fast at 9 km, slowing to approach speed; down the standard approach; brakes to a taxi.
function arrival(approachKt: number): Course & { touchesAtS: number } {
  const v = approachKt * KT, extra = Math.min(25, approachKt / 5) * KT, taxi = 14 * KT, brake = approachKt < 100 ? 1.2 : 2.1
  let touchesAtS = 0
  const slowing = 0.3, coastM = 500 - FROM_M, slowS = extra / slowing
  touchesAtS = slowS + (coastM - (v + extra / 2) * slowS) / v
  const way = course({ alongM: FROM_M, speedMps: v + extra }, touchesAtS + (v - taxi) / brake + 15, (now) => ({
    accelerationMps2: now.alongM < 500 ? (now.speedMps > v ? -slowing : 0) : now.speedMps > taxi ? -brake : 0,
    heightM: standardHeight(now.alongM), onSurface: now.alongM >= 500,
  }))
  return { ...way, touchesAtS }
}
// Always the same uneven numbers from 0 to 1.
const wobble = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x) }

// How late reports are: 0.3 to 1.8 s, as straight from a public feed. At 5 s they vary by under 1 s in all: a rolling
// aircraft is carried on for 6 s and its known delay (MOT-2), so a later report would find it standing still, rightly.
const SPACINGS: { everyMs: number; lagMs: (n: number) => number; jitterMs: (n: number) => number }[] = [
  { everyMs: 1000, lagMs: (n) => 300 + 500 * wobble(n), jitterMs: () => 0 },
  { everyMs: 2000, lagMs: (n) => 900 + 900 * wobble(n), jitterMs: (n) => 600 * wobble(n + 500) },
  { everyMs: 5000, lagMs: (n) => 1000 + 500 * wobble(n), jitterMs: (n) => 400 * wobble(n + 500) },
]

acceptance('MOT-3', 'an arrival of every type moves evenly from 5 nm out to the taxi, at 1, 2 and 5 s between reports', { samples: 250_000, timeoutMs: 240_000 }, (check) => {
  const shapes = bundledShapes()
  for (const { pack, frameMs } of [{ pack: testPack('testfield'), frameMs: SMOOTH }, { pack: testPack('kmsp'), frameMs: UNEVEN }]) for (const spacing of SPACINGS) for (const generic of WINGED) {
    const runway = runwayOf(pack), way = arrival(speedsOf(generic).approachKt), worst = new Worst(), mine = shapes.filter((shape) => shape.generic === generic)
    assert.ok(mine.length, `there is a model for a ${generic}`)
    const how: Reporting = {
      ...spacing, steps: true, acrossM: 4, altitude: (h, n) => ({ geomM: h + 3 * wobble(n + 900) - 1, baroM: h + 12 }),
      ground: (truth, s) => (truth.onSurface && s > way.touchesAtS + 9 ? 'ground' : 'air'),
    }
    const origins = new Map<Shape, number>()
    let fast: number[] = [], slow: number[] = [], frames = 0
    fly(pack, [{ aircraft: [flyer(generic)], reports: reports(pack, runway, way, how) }], way.endsS, (frame: Frame<Flyer>) => {
      const { pose, before, seconds, frameS } = frame
      for (const shape of mine) {
        const origin = originHeight(shape.wheels, shape.scale, pose.attitude, pose.wheelHeightM)
        if (before && seconds > 8) worst.see('height step of a model, m', Math.abs(origin - origins.get(shape)!), () => `${shape.type} at ${seconds.toFixed(2)} s`)
        origins.set(shape, origin)
      }
      if (!before || seconds < 8) return // the first reports, before a speed change is known
      const here = runway.where(pose), there = runway.where(before), step = here.alongM - there.alongM, truth = way.at(seconds - 0.45)
      const say = () => `${generic}, a report every ${spacing.everyMs / 1000} s, ${pack.id}, at ${seconds.toFixed(2)} s and ${here.alongM.toFixed(0)} m`
      worst.see('backward step, m', -step, say)
      worst.see('metres beyond drawn speed x frame time', Math.hypot(step, here.acrossM - there.acrossM) - pose.groundSpeedKt * KT * frameS, say)
      worst.see('height step of the wheels, m', Math.abs(pose.wheelHeightM - before.wheelHeightM), say)
      worst.see('height step of the tracked point, m', Math.abs(pose.trackingHeightM - before.trackingHeightM), say)
      worst.see('attitude change in a frame, degrees', Math.abs(pose.attitude - before.attitude) / DEG, say)
      worst.see('metres from the centreline it flies', Math.abs(here.acrossM - 4), say)
      // Held to where it truly is as well: an aircraft drawn far behind would move evenly too.
      worst.see('seconds of flight from its true place, beyond 15 m', (Math.abs(here.alongM - way.at(seconds).alongM) - 15) / truth.speedMps, say)
      // The drawn aircraft trails by 0.45 s. Three frames beyond 35%, not more than 150 ms apart, are a surge or a stall.
      const ratio = step / frameS / truth.speedMps
      fast = ratio > 1.35 ? [...fast.filter((t) => seconds - t < 0.15 + frameS * 2), seconds] : fast
      slow = ratio < 0.65 ? [...slow.filter((t) => seconds - t < 0.15 + frameS * 2), seconds] : slow
      if (truth.speedMps > 15) assert.ok(fast.length < 3 && slow.length < 3, `speed ${ratio.toFixed(2)} times the true one for three frames: ${say()}`)
      frames++
    }, { frameMs: frameMs === UNEVEN ? UNEVEN() : SMOOTH })
    worst.atMost(0.02, 'backward step, m')
    worst.atMost(1.1, 'metres beyond drawn speed x frame time')
    worst.atMost(0.4, 'height step of the wheels, m', 'height step of the tracked point, m', 'height step of a model, m')
    worst.atMost(0.25, 'attitude change in a frame, degrees')
    worst.atMost(1, 'metres from the centreline it flies')
    worst.atMost(1, 'seconds of flight from its true place, beyond 15 m')
    check.sample(frames)
  }
})

// ---------------------------------------------------------------- corrections (js/motion.js:155-162,175-250)

const level = (kt: number, endsS: number) => course({ alongM: -20_000, speedMps: kt * KT }, endsS, () => ({ accelerationMps2: 0, heightM: 1500, onSurface: false }))

acceptance('MOT-3', 'a correction fades over 2 s: no step, no overshoot', { samples: 400 }, (check) => {
  const pack = testPack('testfield'), runway = runwayOf(pack), way = level(200, 40), shiftM = 60, shiftsAt = 20
  const how: Reporting = { everyMs: 2000, lagMs: () => 500 }
  // From the report at 20 s on, every report is 60 m to the side of the ones before.
  const all = [...reports(pack, runway, way, how).filter((r) => r.seconds < shiftsAt), ...reports(pack, runway, way, { ...how, acrossM: shiftM }).filter((r) => r.seconds >= shiftsAt)]
  const left = new Map<number, number>()
  let before = 0
  fly(pack, [{ aircraft: [flyer('narrowbody')], reports: all }], 38, ({ pose, seconds, frameS }) => {
    const across = runway.where(pose).acrossM, since = seconds - shiftsAt - 0.5
    if (since > 0) {
      assert.ok(across >= before - 0.01 && across <= shiftM + 0.5, `${across} m to the side after ${since} s: it goes there and no farther`)
      assert.ok(across - before < shiftM * 0.8 * Math.max(frameS, 0.001), `no step: ${across - before} m in a frame`)
      check.sample()
    } else assert.ok(Math.abs(across) < 0.5, 'straight before that')
    for (const mark of [0.25, 1, 2, 4, 9]) if (since >= mark && !left.has(mark)) left.set(mark, 1 - across / shiftM)
    before = across
  })
  // A 2 s fade seen through the 0.45 s easing leaves 0.96, 0.75, 0.47, 0.17 and 0.01 of it.
  for (const [mark, share] of [[0.25, 0.96], [1, 0.75], [2, 0.47], [4, 0.17], [9, 0.01]] as const)
    assert.ok(Math.abs(left.get(mark)! - share) < 0.06, `after ${mark} s ${left.get(mark)!.toFixed(3)} of the correction is left, expected ${share}`)
})

acceptance('MOT-3', 'after an outage it eases to its new place in about 1 s; after a jump it is there at once', { samples: 200 }, (check) => {
  const pack = testPack('testfield'), runway = runwayOf(pack), climbMps = 4
  const way = course({ alongM: -20_000, speedMps: 200 * KT }, 90, (_, s) => ({ accelerationMps2: 0, heightM: 1500 + climbMps * s, onSurface: false }))
  const all = reports(pack, runway, way, { everyMs: 2000, lagMs: () => 500, only: (s) => s <= 20 || s >= 60 }), back = all.find((r) => r.seconds >= 60)!
  for (const kind of ['easeFast', 'jump'] as const) {
    let gap = NaN, last = NaN, frames = 0, told = false
    const left = new Map<number, number>()
    fly(pack, [{ aircraft: [flyer('narrowbody')], reports: all }], 75, ({ pose, before, seconds, latest }) => {
      if (latest.seconds < 60) return
      const behind = way.at(seconds).alongM - runway.where(pose).alongM, since = seconds - 60.5
      const under = way.at(seconds).heightM - pose.wheelHeightM
      if (Number.isNaN(gap)) gap = way.at(seconds).alongM - runway.where(before!).alongM
      if (kind === 'jump') {
        if (!before || left.size === 0) { assert.ok(Math.abs(behind) < 1, `at its place in the first frame: ${behind} m behind`); assert.ok(Math.abs(under) < 1, `and at its height: ${under} m under`); left.set(0, 0) }
        // From there it trails again, by up to 0.45 s of flight.
        assert.ok(behind > -1 && behind < 50, `and it stays there: ${behind} m`)
      } else {
        if (frames === 0) { assert.ok(gap > 2500, `held through the outage: ${gap} m`); assert.ok(behind > 0.85 * gap, `no leap in the first frame: ${behind} of ${gap} m left`)
          const missed = way.at(seconds).heightM - before!.wheelHeightM
          assert.ok(missed > 60 && under > 0.85 * missed, `nor in height: ${under} of ${missed} m left`)
        }
        else assert.ok(behind <= last + 1 && behind > -1, `it closes in without passing: ${behind} m after ${since.toFixed(2)} s`)
        for (const mark of [0.2, 1, 2.5]) if (since >= mark && !left.has(mark)) left.set(mark, behind / gap)
        if (since > 4) assert.ok(Math.abs(under) < 4, `at its height after 4 s: ${under} m under`)
      }
      last = behind
      frames++
      check.sample()
    }, { frame: (now) => { const first = !told && now >= back.receivedAt; told ||= first; return { [kind]: first } } })
    assert.ok(frames > 100)
    if (kind === 'easeFast') {
      assert.ok(left.get(0.2)! > 0.4, `over several frames: ${left.get(0.2)} of the way is left after 0.2 s`)
      assert.ok(left.get(1)! < 0.25, `nearly there after 1 s: ${left.get(1)}`)
      assert.ok(left.get(2.5)! < 0.04, `there after 2.5 s: ${left.get(2.5)}`)
    }
  }
})
