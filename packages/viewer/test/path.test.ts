import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onTheWay } from '../src/camera/path.ts'
import type { Shot } from '../src/camera/path.ts'

const shot = (lon: number, rangeM: number, headingDeg = 0, pitchDeg = -45): Shot => ({ at: { lon, lat: 45, heightM: 0 }, headingDeg, pitchDeg, rangeM })
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a}, expected ${b}`)

test('it begins and ends exactly at the two views', () => {
  for (const [from, to] of [[shot(-93, 8500), shot(-93.1, 240, 90, -32)], [shot(-93, 240), shot(-93.1, 241)], [shot(-93, 100), shot(-93, 100, 40)]] as const) {
    for (const [share, one] of [[0, from], [1, to], [7, to]] as const) {
      const got = onTheWay(from, to, 8000, share)
      for (const key of ['headingDeg', 'pitchDeg', 'rangeM'] as const) near(got[key], one[key])
      near(got.at.lon, one.at.lon)
    }
  }
})
test('it turns the short way, also over north and over the date line', () => {
  near(onTheWay(shot(0, 100, 350), shot(0, 100, 20), 0, 0.5).headingDeg, 365)
  near(Math.abs(onTheWay(shot(179.9, 100), shot(-179.9, 100), 0, 0.5).at.lon), 180)
})
test('closing in, most of the way is behind it before it is near; far apart it rises', () => {
  const half = onTheWay(shot(0, 8000), shot(1, 80), 5000, 0.5)
  near(half.rangeM, 800)
  assert.ok(half.at.lon > 0.9)
  assert.ok(onTheWay(shot(0, 240), shot(1, 240), 80_000, 0.5).rangeM > 30_000)
})
