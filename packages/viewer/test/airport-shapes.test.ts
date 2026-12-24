import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { XY } from '@msp-live/model'
import { testPack } from '../../../tests/harness/index.ts'
import { airportLights, runningM, strip, surfaceShapes } from '../src/scene/airport-shapes.ts'

/** How often the outline goes round a point: 0 is outside. */
function winding(p: XY, ring: XY[]): number {
  let sum = 0
  ring.forEach((b, i) => {
    const a = ring.at(i - 1)!, side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
    if (a.y <= p.y && b.y > p.y && side > 0) sum++
    if (a.y > p.y && b.y <= p.y && side < 0) sum--
  })
  return sum
}
const offLine = (p: XY, line: XY[]): number => Math.min(...line.slice(1).map((b, i) => {
  const a = line[i]!, dx = b.x - a.x, dy = b.y - a.y, f = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - f * dx, p.y - a.y - f * dy)
}))

test('a line drawn wide is filled on both sides, without holes at any corner', () => {
  const lines: XY[][] = [
    [{ x: 0, y: 0 }, { x: 100, y: 0 }],
    [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],                                                  // a right angle
    [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }],                                                 // and the other way
    [{ x: 0, y: 0 }, { x: 100, y: 3 }, { x: 100, y: 3 }, { x: 10, y: 20 }],                                  // nearly back, with a point twice
    Array.from({ length: 30 }, (_, i) => ({ x: 14 * Math.cos(i / 5), y: 14 * Math.sin(i / 5) })),            // a bend tighter than it is wide
  ]
  for (const [n, line] of lines.entries()) {
    const ring = strip(line, 23)
    for (let x = -45; x < 145; x += 2.7) for (let y = -145; y < 145; y += 2.7) {
      const p = { x, y }, off = offLine(p, line), inside = winding(p, ring) !== 0
      const byEnd = [line[0]!, line.at(-1)!].some((e) => Math.hypot(e.x - x, e.y - y) < 12) // it ends square, not round
      if (off < 11.4 && !byEnd) assert.ok(inside || n === 3 && x > 95, `line ${n}: a hole at ${x.toFixed(1)}, ${y.toFixed(1)}`)
      if (off > 17) assert.ok(!inside, `line ${n}: filled ${off.toFixed(0)} m away`)
    }
  }
  assert.deepEqual(strip([{ x: 1, y: 1 }, { x: 1, y: 1 }], 23), [])
})

for (const airport of ['kmsp', 'testfield'] as const) test(`${airport}: markings lie on their own runway, and the lights at its true width`, () => {
  const pack = testPack(airport), shapes = surfaceShapes(pack)
  for (const { ref } of pack.geometry.runways) {
    const strip = shapes.find((s) => s.kind === 'runway' && s.name === ref)!
    const paint = shapes.filter((s) => s.fill === 'paint' && (s.name === ref || pack.runwayEnds.some((e) => e.runway === ref && e.name === s.name)))
    assert.ok(paint.length > 50)
    for (const { ring } of paint) for (const p of ring) assert.ok(winding(p, strip.ring) !== 0 || offLine(p, [...strip.ring, strip.ring[0]!]) < 0.01, `${ref}: paint beside it`)
  }
  const groups = airportLights(pack)
  for (const end of pack.runwayEnds) {
    const { widthM } = pack.geometry.runways.find((r) => r.ref === end.runway)!, [first, ...bar] = groups.find((g) => g.kind === 'light-threshold' && g.name === end.name)!.lights, last = bar.at(-1)!
    assert.ok(Math.abs(Math.hypot(first!.at.x - last.at.x, first!.at.y - last.at.y) - widthM) < 0.01, `${end.name}: a bar as wide as the runway`)
    assert.equal(groups.find((g) => g.kind === 'light-approach' && g.name === end.name)!.lights.length, 156)
  }
})

test('taxiway lights keep their distance round corners; the running light goes in twice a second', () => {
  const pack = testPack('kmsp'), [way] = pack.geometry.taxiways
  const straight = airportLights({ ...pack, geometry: { ...pack.geometry, taxiways: [{ ...way!, coords: [[0, 0], [0, 0.0005], [0, 0.0015]] }] }, center: { lat: 0, lon: 0 }, runwayEnds: [] })
  const ys = straight[0]!.lights.map(({ at }) => at.y)
  assert.deepEqual(ys.map((y) => Math.round(y)), [0, 30, 60, 90, 120, 150])
  assert.deepEqual([0, 24, 25, 250, 499, 500, 1_700_000_000_000].map(runningM), [900, 900, 870, 600, 330, 900, 900])
})
