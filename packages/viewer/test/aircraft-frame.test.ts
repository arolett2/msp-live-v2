import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Cartesian3, Cartographic, Math as CesiumMath, Matrix4 } from 'cesium'
import type { Vec3 } from '@msp-live/model'
import { originHeight, wheelHeights } from '@msp-live/motion'
import { fileToAircraft, inWorld, standAt } from '../src/scene/aircraft-frame.ts'

const LON = -93, LAT = 45
const local = (at: Cartesian3): { east: number; north: number; up: number } => {
  const { longitude, latitude, height } = Cartographic.fromCartesian(at), toDeg = CesiumMath.toDegrees
  return { east: (toDeg(longitude) - LON) * 111_320 * Math.cos((LAT * Math.PI) / 180), north: (toDeg(latitude) - LAT) * 111_132, up: height }
}
const near = (got: number, want: number, within = 0.15) => assert.ok(Math.abs(got - want) <= within, `${got}, expected ${want}`)

test('nose, left wing and fin are where they should be, at every heading', () => {
  for (const heading of [0, 37, 90, 200, 271]) {
    const frame = standAt(Cartesian3.fromDegrees(LON, LAT, 10), heading, 0, [2, 1, 1]), h = (heading * Math.PI) / 180
    const nose = local(inWorld(frame, [0, 0, 20])), left = local(inWorld(frame, [10, 0, 0])), fin = local(inWorld(frame, [0, 5, 0]))
    near(nose.east, 20 * Math.sin(h)); near(nose.north, 20 * Math.cos(h)); near(nose.up, 10)
    near(left.east, -20 * Math.cos(h)); near(left.north, 20 * Math.sin(h)) // the span is stretched by two
    near(fin.up, 15); near(fin.east, 0)
  }
})
test('wheels are where motion says, pitched and stretched', () => {
  const wheels: { at: Vec3; main: boolean }[] = [{ at: [3, 0, -1], main: true }, { at: [0, 0.2, 14], main: false }], scale: Vec3 = [1.1, 0.9, 0.9], attitude = 0.12
  const origin = originHeight(wheels, scale, attitude, 2.5), frame = standAt(Cartesian3.fromDegrees(LON, LAT, origin), 77, attitude, scale)
  const heights = wheels.map(({ at }) => local(inWorld(frame, at)).up)
  wheelHeights(wheels, scale, attitude, origin).forEach(({ heightM }, i) => near(heights[i]!, heightM, 0.001))
  near(Math.min(...heights), 2.5, 0.001)
})
test('a file with its nose along any axis, in any unit', () => {
  for (const [noseAxis, nose, left] of [['+z', [0, 0, 1], [1, 0, 0]], ['-z', [0, 0, -1], [-1, 0, 0]], ['+x', [1, 0, 0], [0, 0, -1]], ['-x', [-1, 0, 0], [0, 0, 1]]] as [('+z' | '-z' | '+x' | '-x'), Vec3, Vec3][]) {
    const axes = fileToAircraft({ noseAxis, metresPerUnit: 0.01 }), to = (at: Vec3) => { const { x, y, z } = Matrix4.multiplyByPoint(axes, new Cartesian3(...at), new Cartesian3()); return [x, y, z].map((v) => Math.round(v * 1e6) / 1e6 + 0) }
    assert.deepEqual([to(nose), to(left), to([0, 1, 0])], [[0, 0, 0.01], [0.01, 0, 0], [0, 0.01, 0]], noseAxis)
  }
})
