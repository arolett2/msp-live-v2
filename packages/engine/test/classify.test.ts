import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClassifier } from '@msp-live/engine'
import type { ClassifierSample, ClassifierState } from '@msp-live/engine'
import type { AirportPack } from '@msp-live/model'

const pack: Pick<AirportPack, 'center' | 'elevationMslFt' | 'runwayEnds' | 'nearbyFields' | 'classifier'> = {
  center: { lat: 0, lon: 0 }, elevationMslFt: 1000,
  runwayEnds: [{ name: '36', runway: '18/36', threshold: [0, 0], trueBearingDeg: 0, lengthM: 3000 }],
  nearbyFields: [{ id: 'NEAR', lat: 10 / 60, lon: 0, elevationFt: 1200, scored: true }],
  classifier: { rangeNm: 45, farNm: 20, behindNm: 12, fitLow: -1, fitHigh: 1.3,
    climbTable: [[0, -300, 0, 800], [5, 2100, 2850, 4200], [20, 8500, 10300, 14000], [90, 11250, 30150, 37750]],
    bands: { arrMin: { baseFt: -700, ftPerNm: 230 }, arrMax: { baseFt: 8000, ftPerNm: 400 }, lvlMax: { baseFt: 2500, ftPerNm: 450 }, lvlAny: { baseFt: 9000, ftPerNm: 400 },
      depMin: { baseFt: -1500, ftPerNm: 420, fromNm: 4, capFt: 9000 }, depMax: { baseFt: 12000, ftPerNm: 600 } } },
}
const classifier = createClassifier(pack)
// `north` nm north of the field, heights above it.
const air = (t: number, north: number, heightFt: number | undefined, more: Partial<ClassifierSample> = {}): ClassifierSample =>
  ({ t: t * 1000, onGround: false, lat: north / 60, lon: 0, ...(heightFt === undefined ? {} : { altFt: 1000 + heightFt }), trackDeg: 180, groundSpeedKt: 200, verticalRateFpm: 0, ...more })
const ground = (t: number, more: Partial<ClassifierSample> = {}): ClassifierSample => ({ t: t * 1000, onGround: true, lat: 0, lon: 0, groundSpeedKt: 10, verticalRateFpm: 0, ...more })
const run = (...samples: ClassifierSample[]): ClassifierState => samples.reduce((state, s) => classifier.step(state, s), classifier.start())

test('the state is plain JSON, also in the middle of a go-around', () => {
  const state = run(...[3, 2, 1].map((nm, i) => air(i * 5, -nm, nm * 318, { trackDeg: 0, verticalRateFpm: -700 })))
  assert.equal(state.role, 'arriving')
  assert.ok(state.lowestNearFt === 318 && state.lowestOnFinalFt === 318)
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
})

test('two reports in a row at 500 ft are flying at any speed, and other reports between them start again', () => {
  const slow = { groundSpeedKt: 60 }, start = [ground(0), ground(5)]
  assert.equal(run(...start, air(10, 1, 500, slow)).role, 'ground')
  assert.equal(run(...start, air(10, 1, 500, slow), air(15, 1, 500, slow)).role, 'departing')
  assert.equal(run(...start, air(10, 1, 500, slow), air(15, 1, 499, slow), air(20, 1, 500, slow)).role, 'ground')
  assert.equal(run(...start, air(10, 1, 500, slow), ground(15), air(20, 1, 500, slow)).role, 'ground')
  assert.equal(run(...start, air(10, 1, undefined, slow), air(15, 1, undefined, slow)).role, 'ground')
  // At another field it is not our departure.
  const there = { lat: 10 / 60 }
  assert.equal(run(ground(0, there), ground(5, there), air(10, 10, 700, slow), air(15, 10, 700, slow)).role, 'passing')
})

test('low at a nearby field it stays that field\'s traffic until it is low over ours', () => {
  const leaving = [air(0, 9, 1000, { verticalRateFpm: 1500, groundSpeedKt: 150 }), ...[5, 10, 15, 20].map((t) => air(t, 7, 4000, { verticalRateFpm: -900 }))]
  const state = run(...leaving)
  assert.equal(state.role, 'passing'); assert.equal(state.otherField, 'NEAR')
  const back = run(...leaving, ...[25, 30, 35, 40, 45].map((t) => air(t, 3, 2000, { verticalRateFpm: -900 })))
  assert.equal(back.otherField, undefined); assert.equal(back.role, 'arriving')
})

test('a vehicle is a vehicle, and is judged afresh when its category is corrected', () => {
  assert.equal(run(ground(0, { category: 'C1' })).role, 'vehicle')
  assert.equal(run(ground(0, { category: 'C1' }), ground(5, { category: 'A3' })).role, 'ground')
})
