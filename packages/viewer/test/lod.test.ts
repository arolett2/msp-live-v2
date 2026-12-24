import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lod } from '@msp-live/viewer'

const at = (truePx: number, distanceM = 1000, onGround = false, smallness = 1) => lod((truePx * distanceM) / 500, distanceM, 500, onGround, smallness)

test('a model from the size of its icon, never under 26 px', () => {
  assert.deepEqual([at(27.9).modelShown, at(28).modelShown], [false, true], 'in the air, where the smallest icon has 28 px')
  assert.deepEqual([at(25.9, 1000, true).modelShown, at(26, 1000, true).modelShown], [false, true], 'on the ground, where it has 22')
  assert.deepEqual([at(34.9, 1000, false, 1.25).modelShown, at(35, 1000, false, 1.25).modelShown], [false, true], 'a wide one')
  for (const smallness of [0.55, 1, 1.25]) for (const onGround of [false, true]) {
    let px = 10
    while (!at(px, 1000, onGround, smallness).modelShown) px += 0.01
    const { iconPx, modelPx } = at(px, 1000, onGround, smallness)
    assert.ok(Math.abs(iconPx - modelPx) < 0.02, `the change is no jump: ${iconPx} px, then ${modelPx} px`)
  }
  assert.equal(at(300).trueSizePx, 300)
})
test('a model stays a little longer than it takes to come, so nothing flickers at the limit', () => {
  const next = (truePx: number, wasModel: boolean) => lod(truePx * 2, 1000, 500, true, 1, wasModel)
  assert.deepEqual([next(25, false).modelShown, next(25, true).modelShown, next(23.8, true).modelShown], [false, true, false])
  assert.equal(next(25, true).modelPx, 26)
})
test('past 12 km there is no model', () => {
  assert.deepEqual([at(60, 12_000).modelShown, at(60, 12_001).modelShown], [true, false])
})
test('icons have a smallest size by distance, smaller on the ground and for small aircraft', () => {
  const px = (distanceM: number, onGround: boolean, smallness = 1) => lod(0.001, distanceM, 500, onGround, smallness).iconPx
  assert.deepEqual([1000, 3000, 111_500, 220_000, 1e6].map((d) => px(d, false)), [28, 28, 24, 20, 20])
  assert.deepEqual([3000, 12_500, 22_000, 1e6].map((d) => px(d, true)), [22, 16.5, 11, 11])
  assert.equal(px(3000, false, 0.55), 28 * 0.55)
  assert.equal(at(50).iconPx, 50)
})
