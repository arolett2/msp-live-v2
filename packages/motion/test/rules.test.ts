import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AcceptedPosition, RunwayEnd } from '@msp-live/model'
import { createField } from '@msp-live/model'
import { approachEnd, coastAt, flareDescent, nightFactor, nightStep, planCoast, predict, rotationSpeedKt, sunElevationDeg } from '@msp-live/motion'
import type { CoastStart } from '@msp-live/motion'

const near = (actual: number, expected: number, within: number, what = '') => assert.ok(Math.abs(actual - expected) <= within, `${what} ${actual}, expected ${expected}`)
const field = createField({ lat: 0, lon: 0 })
const end = (name: string, lon: number, lat: number, trueBearingDeg: number): RunwayEnd => ({ name, runway: name, threshold: [lon, lat], trueBearingDeg, lengthM: 3000 })
const north = end('36', 0, 0, 0), beside = end('36R', 200 / 111320, 0, 0)
const at = (x: number, y: number) => field.toLatLon({ x, y })

test('the approach is drawn onto the nearest runway end, inside its limits only', () => {
  const found = (x: number, y: number, track: number) => approachEnd(field, [north, beside], at(x, y), track)?.end.name
  assert.equal(found(90, -1000, 0), '36'); assert.equal(found(110, -1000, 0), '36R')
  assert.equal(found(-119, -1000, 0), '36'); assert.equal(found(-121, -1000, 0), undefined)
  assert.equal(found(0, -1499, 0), '36'); assert.equal(found(0, -1501, 0), undefined)
  assert.equal(found(0, 2699, 0), '36'); assert.equal(found(0, 2701, 0), undefined)
  assert.equal(found(0, 0, 341), '36'); assert.equal(found(0, 0, 339), undefined)
})

test('the sun: overhead at an equinox noon, at the tilt of the axis at midsummer, and night only below the horizon', () => {
  near(sunElevationDeg(Date.UTC(2026, 2, 20, 12, 7, 30), 0, 0), 90, 0.5)
  near(sunElevationDeg(Date.UTC(2026, 5, 21, 12, 2), 60, 0), 90 - 60 + 23.44, 0.1)
  near(sunElevationDeg(Date.UTC(2026, 5, 22, 0, 2), 60, 0), 60 + 23.44 - 90, 0.1)
  near(sunElevationDeg(Date.UTC(2026, 5, 21, 18, 2), 60, -90), 90 - 60 + 23.44, 0.1, 'a quarter of the way round, six hours later')
  assert.deepEqual([10, 0, -3, -6, -40].map(nightFactor), [0, 0, 0.5, 1, 1])
})

test('the dusk goes in small steps, and reaches day and night', () => {
  let drawn = 0, changes = 0
  for (let i = 0; i <= 10_000; i++) { const next = nightStep(drawn, i / 10_000); if (next !== drawn) changes++; assert.ok(Math.abs(next - i / 10_000) <= 0.004); drawn = next }
  assert.ok(changes > 200 && changes < 260, `${changes} changes`)
  assert.equal(drawn, 1)
  assert.deepEqual([nightStep(0.003, 0), nightStep(0.5, 0.503), nightStep(0, 1)], [0, 0.5, 1])
})

test('without a direction an aircraft is not carried anywhere, but it still climbs', () => {
  const position: AcceptedPosition = { observedAt: 0, receivedAt: 0, movedAt: 0, source: 'a', method: 'adsb', lat: 10, lon: 20, ground: 'air', groundSpeedKt: 200, verticalRateFpm: 600 }
  const { lat, lon, heightM } = predict(position, 500, false, 0, 10)
  assert.deepEqual([lat, lon], [10, 20]); near(heightM, 530.48, 1e-6)
})

test('a descent is the same whether or not it is followed in small steps', () => {
  near(flareDescent(30, -4, 5.25), 9, 1e-9)
  near(flareDescent(30, -4, 5.26), 8.96, 1e-3)
})

test('helicopters and vehicles never rotate; an unknown shape does like a regional jet', () => {
  assert.equal(rotationSpeedKt('heli', 'heli'), Infinity); assert.equal(rotationSpeedKt('light', 'vehicle'), Infinity)
  assert.equal(rotationSpeedKt('something new', 'jet'), 135)
})

const start: CoastStart = { at: at(40, -1900), heightM: 120, onSurface: false, groundSpeedKt: 140, trackDeg: 2, verticalMps: -3.77 }
test('a coasting arrival comes down on the runway, moves onto the centreline over 15 s, and brakes without a step', () => {
  const plan = planCoast(field, start, north)
  assert.ok(plan)
  const v = 140 * 0.514444
  near(plan.touchdownAfterS, 120 / Math.tan(Math.atan2(3.77, v)) / v, 1e-6)
  let before = coastAt(field, plan, 12, 0)
  near(field.toXY(before).x, 40, 1e-6)
  for (let s = 12.1; s < 45; s += 0.1) {
    const pose = coastAt(field, plan, s, s - 12), step = field.toXY(pose).y - field.toXY(before).y
    assert.ok(step > 0 && step < v * 0.1 + 0.01, `forward by ${step} m`)
    assert.ok(pose.heightM <= before.heightM && before.heightM - pose.heightM < 0.45, 'down without a step')
    assert.equal(pose.onSurface, s >= plan.touchdownAfterS)
    before = pose
  }
  near(field.toXY(before).x, 0, 1e-6); near(coastAt(field, plan, 90, 78).groundSpeedKt, 8 / 0.514444, 1e-6, 'never slower than a taxi')
})

test('it coasts only when lined up or rolling out', () => {
  const may = (change: Partial<CoastStart>) => planCoast(field, { ...start, ...change }, north) !== undefined
  assert.ok(may({ at: at(999, -5000) })); assert.ok(!may({ at: at(1001, -5000) }))
  assert.ok(may({ trackDeg: 341 })); assert.ok(!may({ trackDeg: 339 })); assert.ok(!may({ groundSpeedKt: 29 })); assert.ok(!may({ at: at(0, 2200) }))
  const rolling = { onSurface: true, heightM: 0, verticalMps: 0 }
  assert.ok(may({ ...rolling, at: at(44, 1000) })); assert.ok(!may({ ...rolling, at: at(46, 1000) })); assert.ok(!may({ ...rolling, at: at(0, -101) })); assert.ok(!may({ ...rolling, at: at(0, 2950) }))
  // Its touchdown is 300 m past the threshold at the earliest, and two seconds away.
  near(planCoast(field, { ...start, at: at(0, -600), heightM: 1 }, north)!.touchdownAfterS * 140 * 0.514444, 900, 1e-6)
  near(planCoast(field, { ...start, at: at(0, 900), heightM: 1 }, north)!.touchdownAfterS, 2, 1e-9)
})
