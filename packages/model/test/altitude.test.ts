import assert from 'node:assert/strict'
import { test } from 'node:test'
import { correctedAltitudeFt, drawnHeightM, ruleHeightFt } from '@msp-live/model'

const pack = { elevationMslFt: 1000, ellipsoidHeightM: 280 }
const near = (actual: number | undefined, expected: number) => assert.ok(Math.abs(actual! - expected) < 1e-6, `${actual} is not ${expected}`)

test('corrected by 27.3 ft for each hPa, below 18,000 ft only', () => {
  near(correctedAltitudeFt(5000, 1023.25), 5273)
  near(correctedAltitudeFt(5000, 1003.25), 4727)
  near(correctedAltitudeFt(17999, 1003.25), 17726)
  assert.equal(correctedAltitudeFt(18000, 1003.25), 18000)
  assert.equal(correctedAltitudeFt(35000, 990), 35000)
})

test('height for the rules: barometric first, and zero is a real altitude', () => {
  assert.equal(ruleHeightFt({ altBaroFt: 4000, altGeomHaeFt: 4200 }, pack), 3000)
  assert.equal(ruleHeightFt({ altBaroFt: 0, altGeomHaeFt: 4200 }, pack), -1000)
  assert.equal(ruleHeightFt({ altGeomHaeFt: 4200 }, pack), 3200)
  assert.equal(ruleHeightFt({}, pack), undefined)
})

test('height for drawing: geometric first, each less its own field height', () => {
  near(drawnHeightM({ altBaroFt: 4000, altGeomHaeFt: 1000 }, pack), 24.8)
  near(drawnHeightM({ altBaroFt: 4000 }, pack), 914.4)
  near(drawnHeightM({ altBaroFt: 4000, altGeomHaeFt: 0 }, pack), -280)
  assert.equal(drawnHeightM({}, pack), undefined)
})
