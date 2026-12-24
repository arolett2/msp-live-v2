import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lod } from '@msp-live/viewer'

const at = (truePx: number, distanceM = 1000, onGround = false, smallness = 1) => lod((truePx * distanceM) / 500, distanceM, 500, onGround, smallness)

test('a model from 22 px, never under 26, and the icon fades between 26 and 40', () => {
  assert.deepEqual([at(21.9).modelShown, at(22).modelShown], [false, true])
  assert.deepEqual([at(23).modelPx, at(80).modelPx], [26, 80])
  assert.deepEqual([26, 33, 40, 90].map((px) => at(px).iconOpacity), [1, 0.5, 0, 0])
  assert.equal(at(300).trueSizePx, 300)
})
test('past 12 km there is no model, so the icon stays whole', () => {
  assert.deepEqual([at(60, 12_000).modelShown, at(60, 12_000).iconOpacity], [true, 0])
  assert.deepEqual([at(60, 12_001).modelShown, at(60, 12_001).iconOpacity], [false, 1])
})
test('icons have a smallest size by distance, smaller on the ground and for small aircraft', () => {
  const px = (distanceM: number, onGround: boolean, smallness = 1) => lod(0.001, distanceM, 500, onGround, smallness).iconPx
  assert.deepEqual([1000, 3000, 111_500, 220_000, 1e6].map((d) => px(d, false)), [28, 28, 24, 20, 20])
  assert.deepEqual([3000, 12_500, 22_000, 1e6].map((d) => px(d, true)), [22, 16.5, 11, 11])
  assert.equal(px(3000, false, 0.55), 28 * 0.55)
  assert.equal(at(50).iconPx, 50)
})
