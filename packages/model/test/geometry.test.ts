import assert from 'node:assert/strict'
import { test } from 'node:test'
import { angleBetweenDeg, createField, distanceToLineM, FT_M, M_PER_DEG, runwayOffset } from '@msp-live/model'
import type { LonLat, RunwayEnd } from '@msp-live/model'

const near = (actual: number, expected: number, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`)

// 60° north: a degree of longitude is half a degree of latitude.
const field = createField({ lat: 60, lon: 10 })

test('distances use the airport\'s own latitude, wherever the points are', () => {
  near(field.nmFromCenter({ lat: 61, lon: 10 }), 60)
  near(field.nmFromCenter({ lat: 60, lon: 12 }), 60)
  near(field.nmBetween({ lat: 61, lon: 10 }, { lat: 61, lon: 12 }), 60)
})

test('bearings run clockwise from north, 0 to 360', () => {
  const c = field.center
  near(field.bearingDeg(c, { lat: 61, lon: 10 }), 0)
  near(field.bearingDeg(c, { lat: 60, lon: 11 }), 90)
  near(field.bearingDeg(c, { lat: 59, lon: 10 }), 180)
  near(field.bearingDeg(c, { lat: 60, lon: 9 }), 270)
  near(field.bearingDeg(c, { lat: 60.5, lon: 11 }), 45)
})

test('metres and positions turn into each other, south of the equator too', () => {
  const south = createField({ lat: -30, lon: 20 })
  const xy = south.toXY({ lat: -31, lon: 21 })
  near(xy.x, M_PER_DEG * Math.cos(Math.PI / 6)); near(xy.y, -M_PER_DEG)
  const back = south.toLatLon(xy)
  near(back.lat, -31); near(back.lon, 21)
  const moved = south.toXY(south.offset({ lat: -31, lon: 21 }, 90, 500))
  near(moved.x, xy.x + 500); near(moved.y, xy.y)
})

test('an airport beside the 180th meridian', () => {
  const edge = createField({ lat: 0, lon: 179.9 })
  near(edge.nmFromCenter({ lat: 0, lon: -179.9 }), 12)
  near(edge.bearingDeg(edge.center, { lat: 0, lon: -179.9 }), 90)
  near(edge.offset(edge.center, 90, 0.2 * M_PER_DEG).lon, -179.9)
})

test('the smaller angle', () => {
  assert.deepEqual([[350, 10], [10, 350], [0, 180], [90, 90], [-10, 10], [725, 0]].map(([a, b]) => angleBetweenDeg(a!, b!)), [20, 20, 180, 0, 20, 5])
})

test('a point seen from a runway end', () => {
  const end: RunwayEnd = { name: '09', runway: '09/27', threshold: [10, 60], trueBearingDeg: 90, lengthM: 3000 }
  const at = field.toLatLon({ x: -2000, y: 300 })
  const seen = runwayOffset(field, end, at, 70)
  near(seen.alongM, -2000); near(seen.acrossM, 300); near(seen.offHeadingDeg!, 20)
  near(runwayOffset(field, end, field.toLatLon({ x: 100, y: -300 }), 0).acrossM, 300)
  near(runwayOffset(field, end, at, 0).offHeadingDeg!, 90) // zero is a direction
  assert.ok(!('offHeadingDeg' in runwayOffset(field, end, at)))
})

test('distance to a line: beside it, past its end, at a corner', () => {
  const line = [[0, 0], [100, 0], [100, 100]].map(([x, y]): LonLat => { const p = field.toLatLon({ x: x!, y: y! }); return [p.lon, p.lat] })
  const from = (x: number, y: number) => distanceToLineM(field, field.toLatLon({ x, y }), line)
  near(from(50, -20), 20); near(from(-30, 40), 50); near(from(103, -4), 5); near(from(100, 60), 0)
  near(distanceToLineM(field, field.toLatLon({ x: 3, y: 4 }), line.slice(0, 1)), 5)
  assert.equal(distanceToLineM(field, field.center, []), Infinity)
  assert.equal(FT_M, 0.3048)
})
