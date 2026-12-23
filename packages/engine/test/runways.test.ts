import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RUNWAY, createRunwaysInUse, runwayAhead, runwayUnder, toThresholdM } from '@msp-live/engine'
import { NM_M, createField } from '@msp-live/model'
import type { RunwayEnd } from '@msp-live/model'

// Two parallel runways 1,500 m apart, landing north; the centre is at the threshold of 36L.
const field = createField({ lat: 40, lon: 10 })
const end = (name: string, east: number, bearing: number, north = 0): RunwayEnd => {
  const at = field.toLatLon({ x: east, y: north })
  return { name, runway: name, threshold: [at.lon, at.lat], trueBearingDeg: bearing, lengthM: 3000 }
}
const ends = [end('36L', 0, 0), end('18R', 0, 180, 3000), end('36R', 1500, 0), end('18L', 1500, 180, 3000)]
const at = (east: number, north: number) => field.toLatLon({ x: east, y: north })

test('of two runways ahead, an aligned one wins, and then the nearer', () => {
  assert.equal(runwayAhead(field, ends, at(600, -10_000), 0)?.end.name, '36L')
  assert.equal(runwayAhead(field, ends, at(800, -10_000), 0)?.end.name, '36R')
  const far = runwayAhead(field, ends, at(4000, -10_000), 0)
  assert.ok(far); assert.equal(far.end.name, '36R'); assert.equal(far.aligned, false)
  assert.ok(Math.abs(far.alongM + 10_000) < 1 && Math.abs(far.acrossM - 2500) < 1)
  assert.equal(runwayAhead(field, ends, at(0, -10_000), 90), undefined)
  // The direction is a circle: 350 is 10 degrees off north.
  assert.equal(runwayAhead(field, ends, at(0, -10_000), 350)?.end.name, '36L')
  assert.equal(runwayAhead(field, ends, at(0, -RUNWAY.farNm * NM_M - 10), 0), undefined)
})

test('the runway under the wheels is the end it points along', () => {
  assert.equal(runwayUnder(field, ends, at(10, 1000), 5), '36L')
  assert.equal(runwayUnder(field, ends, at(1490, 1000), 178), '18L')
  assert.equal(runwayUnder(field, ends, at(10, 1000), 90), undefined)
  assert.equal(runwayUnder(field, ends, at(750, 1000), 0), undefined)
})

test('the distance to a threshold is negative once past it', () => {
  assert.ok(Math.abs(toThresholdM(field, ends[0]!, at(200, -4000)) - 4000) < 1)
  assert.ok(Math.abs(toThresholdM(field, ends[0]!, at(0, 500)) + 500) < 1)
})

test('evidence that comes late does not make a runway look older', () => {
  const inUse = createRunwaysInUse()
  inUse.note('36L', 60_000); inUse.note('36L', 50_000)
  assert.deepEqual(inUse.at(60_000), [{ name: '36L', lastEvidenceAt: 60_000, basis: 'inferred' }])
  assert.deepEqual(inUse.at(60_000 + RUNWAY.inUseMs), [])
})
