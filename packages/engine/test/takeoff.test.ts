import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pavementAt, startTakeoff, stepTakeoff } from '@msp-live/engine'
import type { TakeoffSample } from '@msp-live/engine'
import { createField } from '@msp-live/model'

const on = { end: '36', alongM: 200, acrossM: 0, offHeadingDeg: 0, lengthM: 3000 }
const base: TakeoffSample = { t: 0, onGround: true, groundSpeedKt: 0, verticalRateFpm: 0, on, arrived: false, lowNear: false }
const run = (...samples: Partial<TakeoffSample>[]) => {
  const track = startTakeoff()
  const phases = samples.map((s, i) => stepTakeoff(track, { ...base, t: i * 5000, ...s }).phase)
  return { track, phases }
}

test('the roll starts at the report before the first acceleration, and the lift-off lies between two reports', () => {
  const { track, phases } = run({ groundSpeedKt: 10 }, { groundSpeedKt: 40 }, { groundSpeedKt: 100, onGround: false, altFt: 900 }, { groundSpeedKt: 150, onGround: false, altFt: 960 })
  assert.deepEqual(phases, ['lineup', 'roll', 'roll', 'airborne'])
  assert.equal(track.rollStartedAt, 0)
  assert.deepEqual(track.liftoff, { notBefore: 10_000, notAfter: 15_000, groundSpeedKt: 150 })
  assert.equal(track.runway, '36')
})

test('a climb is said only of an aircraft whose first report it is, low and not an arrival', () => {
  const up: Partial<TakeoffSample> = { onGround: false, altFt: 2000, verticalRateFpm: 2000, groundSpeedKt: 160, lowNear: true }
  const first = run(up)
  assert.deepEqual(first.phases, ['climb']); assert.equal(first.track.runway, undefined); assert.equal(first.track.liftoff, undefined)
  assert.deepEqual(run({ ...up, arrived: true }).phases, ['none'])
  assert.deepEqual(run({ ...up, lowNear: false }).phases, ['none'])
  assert.deepEqual(run({ ...up, verticalRateFpm: 0 }, up).phases, ['none', 'none'])
})

test('two reports more than 12 s apart say nothing about acceleration', () => {
  assert.deepEqual(run({ groundSpeedKt: 20 }, { t: 12_000, groundSpeedKt: 40 }).phases, ['lineup', 'roll'])
  assert.deepEqual(run({ groundSpeedKt: 20 }, { t: 12_001, groundSpeedKt: 40 }).phases, ['lineup', 'lineup'])
})

test('without a direction an aircraft on the pavement counts as crossing it', () => {
  const field = createField({ lat: 40, lon: 10 }), ends = [{ name: '36', runway: '18/36', threshold: [10, 40] as [number, number], trueBearingDeg: 0, lengthM: 3000 }]
  assert.equal(pavementAt(field, ends, field.toLatLon({ x: 0, y: 500 }), undefined)?.offHeadingDeg, 90)
})
