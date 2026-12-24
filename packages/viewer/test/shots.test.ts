import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Cartesian3, Cartographic, Math as CesiumMath, PerspectiveFrustum } from 'cesium'
import type { Camera } from 'cesium'
import { createField } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { pose } from '../../../tests/fixtures/camera-rules.ts'
import { createShots, filmedLength, sunSide } from '../src/camera/shots.ts'

const HOME = { lat: 44.88, lon: -93.22 }, field = createField(HOME), LENGTH = 40
// The few things of Cesium's camera that a shot touches.
function newCamera() {
  const frustum = new PerspectiveFrustum()
  frustum.fov = 0.2
  const camera = {
    frustum, heading: 0, positionWC: Cartesian3.fromDegrees(HOME.lon, HOME.lat, 1000), directionWC: new Cartesian3(0, 0, -1), upWC: new Cartesian3(),
    setView({ destination, orientation: { direction, up } }: { destination: Cartesian3; orientation: { direction: Cartesian3; up: Cartesian3 } }) {
      Object.assign(camera, { positionWC: destination, directionWC: direction, upWC: up })
    },
  }
  // Seen from a place on the field: metres east, north and up, less the curve of the earth.
  const from = (heightM: number) => { const { longitude, latitude, height } = Cartographic.fromCartesian(camera.positionWC); const { x, y } = field.toXY({ lat: CesiumMath.toDegrees(latitude), lon: CesiumMath.toDegrees(longitude) }); return [x, y, height - heightM].map(Math.round) }
  return { camera, shots: createShots(camera as unknown as Camera, field), from, fovDeg: () => CesiumMath.toDegrees(frustum.fov!) }
}
const at = (more: Partial<DrawnPose> = {}): DrawnPose => pose({ ...HOME, trackingHeightM: 300, headingDeg: 90, ...more })
const near = (got: number[], want: number[]) => assert.ok(got.every((value, i) => Math.abs(value - want[i]!) <= 1), `${got} is not ${want}`)

test('a chase stands behind and above, a side shot abeam on the side asked for; both with the normal lens and a level horizon', () => {
  const { camera, shots, from, fovDeg } = newCamera(), who = () => ({ pose: at(), lengthM: LENGTH })
  shots.chase(who, 3.5, 0.8)
  shots.step(16)
  near(from(300), [-140, 0, 32])
  assert.equal(Math.round(fovDeg()), 60)
  for (const [sideSign, y] of [[1, -280], [-1, 280]] as const) {
    shots.side(who, 7, { sideSign })
    shots.step(16)
    near(from(300), [-48, y, -10])
  }
  const up = Cartesian3.normalize(camera.positionWC, new Cartesian3()), right = Cartesian3.cross(camera.directionWC, camera.upWC, new Cartesian3())
  assert.ok(Math.abs(Cartesian3.dot(right, up)) < 0.01, 'level')
})
test('it goes with the aircraft at once and with its turns slowly, the same at any frame rate', () => {
  const places = [16, 50].map((ms) => {
    const { shots, from } = newCamera()
    let now = at()
    shots.chase(() => ({ pose: now, lengthM: LENGTH }), 3.5, 0)
    shots.step(ms)
    now = at({ ...field.offset(HOME, 90, 500) })
    shots.step(ms)
    near(from(300), [360, 0, 0])
    now = at({ ...field.offset(HOME, 90, 500), headingDeg: 0 })
    for (let passed = 0; passed < 400; passed += ms) shots.step(ms)
    const early = from(300)
    for (let passed = 0; passed < 6000; passed += ms) shots.step(ms)
    near(from(300), [500, -140, 0])
    return early
  })
  assert.ok(places[0]![1]! < -10 && places[0]![1]! > -80, `part of the way after 0.4 s: ${places[0]}`)
  assert.ok(Math.abs(places[0]![1]! - places[1]![1]!) < 15, `${places[0]} and ${places[1]}`)
})
test('the fixed camera stays; its lens is right from the cut on, then follows slowly, within its limits', () => {
  const { shots, from, fovDeg } = newCamera(), place = { ...field.offset(HOME, 180, 400), heightM: 6 }
  let far = 1000
  shots.stop()
  shots.fixedTrack(place, () => ({ pose: at(field.offset(HOME, 180, 400 - far)), lengthM: LENGTH }), { fill: 0.2, minFovDeg: 12 })
  shots.step(16)
  assert.equal(Math.round(fovDeg()), 12, 'no zoom to be seen after the cut')
  near(from(6), [0, -400, 0])
  assert.equal(Math.round(fovDeg()), 12, `at ${far} m`) // 200 m high at 1,000 m: 11.4 degrees
  far = 300
  shots.step(16)
  assert.ok(fovDeg() < 13, 'no jump')
  for (let i = 0; i < 100; i++) shots.step(100)
  assert.ok(Math.abs(fovDeg() - 26.6) < 1, `at ${far} m and 294 m up: ${fovDeg()}`)
})
test('from where the camera is there is no cut, so the lens has no jump either', () => {
  const { shots, fovDeg } = newCamera()
  shots.stop()
  shots.fixedTrack('camera', () => ({ pose: at(field.offset(HOME, 90, 1500)), lengthM: LENGTH }), { fill: 0.2, minFovDeg: 5 })
  shots.step(16)
  assert.ok(fovDeg() > 55)
})
test('riding beside a runway the camera stays down when the aircraft climbs', () => {
  const { shots, from } = newCamera()
  let up = 3
  shots.groundRide(() => ({ pose: at({ trackingHeightM: up }), lengthM: LENGTH }), 90, { ahead: 1.5, abeam: 2, heightM: 4, sideSign: 1 })
  shots.step(16)
  near(from(0), [60, -80, 4])
  up = 60
  for (let i = 0; i < 300; i++) shots.step(16)
  near(from(0), [60, -80, 4])
})
test('a path begins and ends slowly, and ends on time whatever the frames do', () => {
  const { shots, from } = newCamera(), place = (east: number) => ({ at: { ...field.offset(HOME, 90, east), heightM: 500 }, look: { ...HOME, heightM: 0 } })
  shots.flyPath(['camera', place(300), place(600)], 10_000)
  shots.step(500)
  assert.ok(from(0)[0]! < 10, 'slow at first')
  shots.step(4500)
  near(from(0), [300, 0, 500])
  shots.step(5000)
  near(from(0), [600, 0, 500])
})
test('an orbit turns by its own rate from the heading asked for', () => {
  const { shots, from } = newCamera()
  shots.orbit(() => ({ ...HOME, heightM: 0 }), { rangeM: 1000, pitchDeg: -30, degPerS: 9, headingDeg: 0 })
  shots.step(0)
  near(from(0), [0, -866, 500])
  for (let i = 0; i < 100; i++) shots.step(100)
  near(from(0), [-866, 0, 500])
})
test('without a subject the camera stays; the sunny side, and a wide aircraft', () => {
  const { shots, from } = newCamera()
  shots.chase(() => undefined, 3, 1)
  shots.step(16)
  near(from(0), [0, 0, 1000])
  assert.deepEqual([sunSide(300), sunSide(120), sunSide(170)], [-1, 1, 1])
  assert.deepEqual([filmedLength({}), filmedLength({ lengthM: 30, spanM: 28 }), filmedLength({ lengthM: 20, spanM: 40 })], [35, 30, 36])
})
test('the hand takes over without a jump, also from a long lens, goes round, and stays out of the ground and the aircraft', () => {
  for (const heightM of [300, 4]) {
    const { camera, shots, from, fovDeg } = newCamera(), who = () => ({ pose: at({ trackingHeightM: heightM }), lengthM: LENGTH })
    shots.fixedTrack({ ...field.offset(HOME, 0, 400), heightM: 6 }, who, { fill: 0.3, minFovDeg: 8 })
    for (let i = 0; i < 300; i++) shots.step(16)
    const before = { place: from(heightM), lens: fovDeg(), direction: Cartesian3.clone(camera.directionWC) }
    assert.ok(before.lens < 25, `a long lens: ${before.lens}`)
    assert.equal(shots.hold(who), true)
    // The first frame changes the lens by little, and the size of the aircraft by nothing.
    const size = (): number => Math.hypot(...from(heightM)) * Math.tan(CesiumMath.toRadians(fovDeg()) / 2), sizeBefore = size()
    shots.step(16)
    assert.ok(Math.abs(size() / sizeBefore - 1) < 0.01, `${sizeBefore} and ${size()}`)
    assert.ok(Cartesian3.angleBetween(before.direction, camera.directionWC) < 0.02)
    for (let i = 0; i < 600; i++) shots.step(16)
    assert.ok(Math.abs(size() / sizeBefore - 1) < 0.02 && Math.round(fovDeg()) === 60, 'the normal lens, and as large')
    // A quarter round, and then as low and as near as it goes.
    const [x0, y0] = from(heightM) as [number, number]
    shots.turn(90, 0)
    for (let i = 0; i < 200; i++) shots.step(16)
    const [x1, y1] = from(heightM) as [number, number]
    assert.ok(Math.abs(x0 * x1 + y0 * y1) < 0.02 * (x0 ** 2 + y0 ** 2), `${[x0, y0]} and ${[x1, y1]}`)
    shots.turn(0, -500); shots.zoom(1e-6)
    for (let i = 0; i < 300; i++) shots.step(16)
    const low = from(0)
    assert.ok(low[2]! >= 1 && Math.abs(Math.hypot(...from(heightM)) - LENGTH * 0.75) < 1, `${low}, ${Math.hypot(...from(heightM))} m away`)
    shots.zoom(1e6); shots.turn(0, 500)
    for (let i = 0; i < 300; i++) shots.step(16)
    assert.ok(Math.abs(Math.hypot(...from(heightM)) - LENGTH * 25) < 5 && from(heightM)[2]! > 24 * LENGTH, 'from above, far off')
    // The film's own shot again.
    shots.letGo()
    shots.chase(who, 3.5, 0.8)
    shots.step(16)
    near(from(heightM), [-140, 0, 32])
  }
})
