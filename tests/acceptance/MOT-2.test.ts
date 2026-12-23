// How far an aircraft is carried on when its reports stop. Expected numbers: SPEC section 12, PARITY.md P-C11, and the old
// app's js/traffic.js:40-56 and js/motion.js:175-205 (commit d10f0ca). All flights are invented.
import assert from 'node:assert/strict'
import type { AcceptedPosition } from '@msp-live/model'
import { acceleration, ageFade, predict, predictionS } from '@msp-live/motion'
import { acceptance, testPack } from '../harness/index.ts'
import { FT, KT, START, course, fly, kindOf, reports, runwayOf, status } from '../fixtures/flying.ts'
import type { Course, Reporting } from '../fixtures/flying.ts'

const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, expected ${expected} within ${within}`)
const position = (values: Partial<AcceptedPosition>): AcceptedPosition =>
  ({ observedAt: START, receivedAt: START, movedAt: START, source: 'test', method: 'adsb', lat: 0, lon: 0, ground: 'ground', ...values })

acceptance('MOT-2', 'seconds a report may be carried on: 10, 6 and 4, plus its delay up to 8', { samples: 20 }, (check) => {
  for (const [what, ageS, onSurface, lagS, kt, expected] of [
    ['in the air', 60, false, 0, 250, 10], ['in the air, slowly', 60, false, 0, 25, 10], ['rolling', 60, true, 0, 120, 6], ['at 30 kt', 60, true, 0, 30, 6],
    ['at 29.9 kt', 60, true, 0, 29.9, 4], ['stopped', 60, true, 0, 0, 4],
    ['in the air, 3 s late', 60, false, 3, 250, 13], ['rolling, 3 s late', 60, true, 3, 120, 9], ['taxiing, 3 s late', 60, true, 3, 12, 7],
    ['7.9 s late', 60, false, 7.9, 250, 17.9], ['8 s late', 60, false, 8, 250, 18], ['8.1 s late', 60, false, 8.1, 250, 18], ['30 s late', 60, true, 30, 120, 14], ['30 s late, taxiing', 60, true, 30, 12, 12],
    ['a delay below zero counts as none', 60, false, -5, 250, 10],
    ['never more than its age', 3, false, 5, 250, 3], ['its age, taxiing', 3.9, true, 0, 12, 3.9], ['no age', 0, true, 8, 120, 0],
    ['just before the limit', 9.99, false, 0, 250, 9.99], ['just after', 10.01, false, 0, 250, 10],
  ] as const) { near(predictionS(ageS, onSurface, lagS, kt), expected, 1e-9, what); check.sample() }
})

acceptance('MOT-2', 'speed change and the way ahead', { samples: 25 }, (check) => {
  // Three quarters of the change between two reports 1 to 15 s apart, held to -3 to 2.5 m/s2.
  const change = (seconds: number, fromKt: number, toKt: number) =>
    acceleration(position({ groundSpeedKt: fromKt }), position({ groundSpeedKt: toKt, observedAt: START + seconds * 1000, receivedAt: START + seconds * 1000, movedAt: START + seconds * 1000 }))
  for (const [what, got, expected] of [
    ['braking', change(5, 120, 110), -0.771666], ['speeding up', change(2, 60, 66), 1.157499], ['braking hard is limited', change(1, 120, 100), -3], ['speeding up is limited', change(1, 60, 80), 2.5],
    ['1 s apart', change(1, 60, 62), 0.771666], ['0.9 s apart', change(0.9, 60, 62), 0], ['15 s apart', change(15, 60, 90), 0.771666], ['15.1 s apart', change(15.1, 60, 90), 0],
    ['the first report', acceleration(undefined, position({ groundSpeedKt: 90 })), 0],
  ] as const) { near(got, expected, 1e-6, what); check.sample() }

  const at = { lat: 12.5, lon: 39.5 }, north = (p: { lat: number }) => (p.lat - at.lat) * 111320, east = (p: { lon: number }) => (p.lon - at.lon) * 111320 * Math.cos((at.lat * Math.PI) / 180)
  const ahead = (kt: number, trackDeg: number, a: number, seconds: number, more: Partial<AcceptedPosition> = {}, heightM = 0, onSurface = true) =>
    predict(position({ ...at, groundSpeedKt: kt, trackDeg, ...more }), heightM, onSurface, a, seconds)
  for (const [what, got, expected] of [
    ['100 kt north for 10 s', north(ahead(100, 0, 0, 10)), 514.444], ['and not east', east(ahead(100, 0, 0, 10)), 0], ['100 kt east', east(ahead(100, 90, 0, 10)), 514.444],
    ['100 kt at 210 degrees: north', north(ahead(100, 210, 0, 10)), -445.522], ['east', east(ahead(100, 210, 0, 10)), -257.222],
    ['braking at 2 m/s2 for 6 s', north(ahead(100, 0, -2, 6)), 272.666], ['speeding up at 2.5 m/s2 for 6 s', north(ahead(100, 0, 2.5, 6)), 353.666],
    // 40 kt is 20.578 m/s: at -3 m/s2 half of it is gone after 3.430 s and 52.93 m; then steady at 10.289 m/s.
    ['only until half the speed is gone', north(ahead(40, 0, -3, 6)), 79.377], ['no time', north(ahead(100, 0, 0, 0)), 0], ['1 kt is standing', north(ahead(1, 0, 0, 6)), 0],
  ] as const) { near(got, expected, 0.05, what); check.sample() }
  const up = { verticalRateFpm: (5 / FT) * 60, ground: 'air' as const }, down = { verticalRateFpm: (-4 / FT) * 60, ground: 'air' as const }
  near(ahead(150, 0, 0, 10, up, 300, false).heightM, 350, 1e-6, 'climbing at 5 m/s')
  near(ahead(150, 0, 0, 10, down, 300, false).heightM, 260, 1e-6, 'descending at 4 m/s')
  // 9 m after 2.75 s, then 9 exp(-4t/9) for the other 2.25 s.
  near(ahead(150, 0, 0, 5, down, 20, false).heightM, 3.31, 0.1, 'a descent tapers below 9 m')
  near(ahead(150, 0, 0, 6, down, 0, true).heightM, 0, 1e-9, 'on the ground it stays there')
  check.sample(4)

  // Drawn solid to 20 s, then fading to a fifth at 60 s; to no less than 0.35 while nothing can be heard at all.
  for (const [ageS, failing, expected] of [[0, false, 1], [20, false, 1], [40, false, 0.5], [51.9, false, 0.2025], [60, false, 0.2], [300, false, 0.2], [40, true, 0.5], [60, true, 0.35]] as const) {
    near(ageFade(ageS, failing), expected, 1e-9, `fade at ${ageS} s`); check.sample()
  }
})

// ---------------------------------------------------------------- drawn, after the last report

const LAST_S = 20
interface Case { what: string; generic: string; way: Course; seconds: number; status: ReturnType<typeof status>; accelerationMps2?: number; climbMps?: number; settling?: true /* corrections still fade after the last report: only its end is checked */ }
const steady = (kt: number, heightM: number, climbMps = 0) =>
  course({ alongM: 0, speedMps: kt * KT }, LAST_S, (_, s) => ({ accelerationMps2: 0, heightM: heightM + climbMps * s, onSurface: heightM === 0 }))
const changing = (kt: number, a: number) => course({ alongM: 0, speedMps: kt * KT }, LAST_S, () => ({ accelerationMps2: a, heightM: 0, onSurface: true }))
const airborne = status('passing', 'level'), rolling = status('departing', 'takeoff-roll', { phase: 'roll', why: 'test' }), landed = status('ground', 'on-runway'), taxiing = status('ground', 'taxiing')
const CASES: Case[] = [
  { what: 'level at 250 kt', generic: 'narrowbody', way: steady(250, 3000), seconds: 10, status: airborne },
  { what: 'climbing at 160 kt', generic: 'regional', way: steady(160, 900, 9), seconds: 10, status: status('departing', 'climbing'), climbMps: 9 },
  { what: 'descending at 140 kt', generic: 'widebody', way: steady(140, 1500, -4), seconds: 10, status: status('arriving', 'descending'), climbMps: -4 },
  { what: 'slowing in the air, which is not carried on', generic: 'light', way: course({ alongM: 0, speedMps: 60 }, LAST_S, () => ({ accelerationMps2: -1, heightM: 800, onSurface: false })), seconds: 10, status: airborne, settling: true },
  { what: 'a helicopter at 25 kt', generic: 'heli', way: steady(25, 300), seconds: 10, status: airborne },
  { what: 'on a roll at 100 kt, steady', generic: 'narrowbody', way: steady(100, 0), seconds: 6, status: rolling },
  { what: 'on a take-off roll', generic: 'narrowbody', way: changing(20, 2), seconds: 6, status: rolling, accelerationMps2: 1.5 },
  { what: 'braking after landing', generic: 'widebody4', way: changing(140, -1.5), seconds: 6, status: landed, accelerationMps2: -1.125 },
  { what: 'on the ground at 31 kt', generic: 'bizjet', way: steady(31, 0), seconds: 6, status: taxiing },
  { what: 'taxiing at 29 kt', generic: 'bizjet', way: steady(29, 0), seconds: 4, status: taxiing },
  { what: 'taxiing at 12 kt', generic: 'turboprop', way: steady(12, 0), seconds: 4, status: taxiing },
  { what: 'a vehicle at 20 kt', generic: 'vehicle', way: steady(20, 0), seconds: 4, status: status('vehicle', 'vehicle') },
]

acceptance('MOT-2', 'drawn on for exactly that long, then still, whatever the delay', { samples: 144, timeoutMs: 90_000 }, (check) => {
  const pack = testPack('testfield'), runway = runwayOf(pack)
  for (const lagS of [0, 3, 8, 12]) for (const item of CASES) for (const more of [{}, { feedFailing: true }, { filmed: true }]) {
    // Far to the side of every runway, so that no approach is drawn.
    const how: Reporting = { everyMs: 1000, lagMs: () => lagS * 1000, acrossM: 9000, status: () => item.status }
    const all = reports(pack, runway, item.way, how), last = all.at(-1)!
    assert.equal(last.seconds, LAST_S)
    const limitS = item.seconds + Math.min(8, lagS), endS = LAST_S + limitS
    const v = last.truth.speedMps, a = item.accelerationMps2 ?? 0, name = `${item.what}, ${lagS} s late${'filmed' in more ? ', filmed' : ''}`
    // Half the speed is never gone (asserted below), so the plain formula holds.
    const goes = v * limitS + (a * limitS * limitS) / 2, aimM = last.truth.alongM + goes, heightM = last.truth.heightM + (item.climbMps ?? 0) * limitS
    assert.ok(a >= 0 || limitS < v / 2 / -a, `${name}: the test's own sums hold`)
    let moving = 0, still = 0, beyond = 0
    fly(pack, [{ aircraft: [{ generic: item.generic, kind: kindOf(item.generic) }], reports: all }], endS + 25, ({ pose, before, seconds, frameS, latest }) => {
      if (!before || latest !== last) return
      const along = runway.where(pose).alongM, step = along - runway.where(before).alongM
      beyond = Math.max(beyond, along - aimM)
      near(pose.ageS, seconds - LAST_S, 0.001, `${name}: age`)
      // Until the limit it goes on at its speed; a late report has less time left than the 1 s that easing takes to settle.
      if (!item.settling && seconds > LAST_S + lagS + 1.5 && seconds < endS - 0.05) { near(step / frameS, v + a * (seconds - LAST_S - 0.45), 0.15 * v, `${name}: speed at ${seconds.toFixed(2)} s`); moving++ }
      // The easing (0.45 s) and the last correction (2 s) have run out 9 s later.
      if (seconds > endS + 9) {
        assert.ok(Math.abs(step) < 0.01, `${name}: it stands still at ${seconds.toFixed(2)} s, ${step} m in a frame`)
        // 2 m: a flat map 9 km from its centre is itself that far out over 5 km, and it is 0.02 s of flight.
        near(along, aimM, 2, `${name}: metres from the start, ${limitS} s after the last report`)
        near(runway.where(pose).acrossM, 9000, 2, `${name}: metres to the side`)
        near(pose.wheelHeightM, heightM, 0.1, `${name}: height`)
        still++
      }
    }, { frame: (now) => ('filmed' in more ? { filmed: { aircraftId: 'icao:a00000', mayCoast: false } } : { feedFailing: 'feedFailing' in more && now > last.receivedAt + 10_000 }) })
    assert.ok(beyond <= (a ? 5 : 2), `${name}: never past the end of the prediction, ${beyond} m`)
    if (!item.settling && limitS > lagS + 2) assert.ok(moving > 20, `${name}: it was still moving before the end`)
    assert.ok(still > 500, `${name}: watched for long enough after it`)
    check.sample()
  }
})
