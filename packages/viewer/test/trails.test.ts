import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, Flight } from '@msp-live/model'
import { TRAIL_MS, createTrails } from '@msp-live/viewer'
import type { Traffic } from '@msp-live/viewer'

const PACK = { elevationMslFt: 1000, ellipsoidHeightM: 200 }, A = 'icao:aaaaaa' as AircraftId, B = 'icao:bbbbbb' as AircraftId
interface Row { id?: AircraftId; t: number; northM?: number; ground?: boolean; altBaroFt?: number; altGeomHaeFt?: number }
const traffic = (at: number, rows: Row[], kind: Traffic['kind'] = 'live'): Traffic => ({
  kind, at,
  flights: new Map(rows.map(({ id = A, t, northM = 0, ground = false, ...altitude }) => [id, {
    aircraftId: id, position: { observedAt: t, lat: 45 + northM / 111_320, lon: -93, ground: ground ? 'ground' : 'air', ...altitude },
  } as unknown as Flight])),
} as unknown as Traffic)
const add = (rows: Row[], kind?: Traffic['kind']) => {
  const trails = createTrails(PACK)
  for (const row of rows) trails.add(traffic(row.t, [row], kind))
  return trails.points.get(A)?.map(({ t }) => t)
}

test('a point for each report that moved 60 m, or 8 m on the ground', () => {
  assert.deepEqual(add([{ t: 0 }, { t: 1, northM: 55 }, { t: 2, northM: 65 }, { t: 3, northM: 120 }, { t: 4, northM: 130 }]), [0, 2, 4])
  assert.deepEqual(add([{ t: 0, ground: true }, { t: 1, northM: 7, ground: true }, { t: 2, northM: 9, ground: true }]), [0, 2])
  assert.deepEqual(add([{ t: 0, altBaroFt: 2000 }, { t: 1, altBaroFt: 2300 }]), [0, 1], 'straight up counts too')
  assert.deepEqual(add([{ t: 5 }, { t: 3, northM: 900 }]), [5], 'an older report is no news')
})

test('heights are metres above the field, as they are drawn', () => {
  const trails = createTrails(PACK)
  trails.add(traffic(0, [{ t: 0, altGeomHaeFt: 1000 / 0.3048, altBaroFt: 9 }]))
  trails.add(traffic(1, [{ t: 1, altBaroFt: 2000 }]))
  trails.add(traffic(2, [{ t: 2, ground: true, northM: 500, altBaroFt: 1100 }]))
  assert.deepEqual(trails.points.get(A)!.map(({ heightM, onSurface }) => [Math.round(heightM), onSurface]), [[800, false], [305, false], [0, true]])
  trails.add(traffic(3, [{ t: 3, northM: 700 }]))
  assert.equal(trails.points.get(A)!.at(-1)!.heightM, 0, 'without an altitude it is where it was')
})

test('who is looked at keeps 15 minutes, and has the path the server saw before the page did', () => {
  const MIN = 60_000, trails = createTrails(PACK), seen = () => trails.points.get(A)!.map(({ t, heightM, onSurface }) => [t / MIN, onSurface ? 'ground' : Math.round(heightM)])
  // The page's heights are from the geometric altitude, 200 m of it below the field, and the server's track has the other one.
  const own = (min: number): void => trails.add(traffic(min * MIN, [{ t: min * MIN, northM: min * 1000, altGeomHaeFt: (min * 100 + 200) / 0.3048, altBaroFt: (min * 100 + 330) / 0.3048 }]))
  const at = (min: number, altFt?: number) => ({ t: min * MIN, lat: 45 + (min * 1000) / 111_320, lon: -93, ...(altFt === undefined ? {} : { altFt }) })
  const detail = (from: number, to: number) => ({ flight: { aircraftId: A, position: {} } as Flight, track: Array.from({ length: to - from + 1 }, (_, i) => at(from + i, from + i < 2 ? undefined : ((from + i) * 100 + 330) / 0.3048)) })
  own(6); own(7)
  trails.lookAt(detail(0, 7))
  assert.deepEqual(seen(), [[0, 'ground'], [1, 'ground'], [2, 200], [3, 300], [4, 400], [5, 500], [6, 600], [7, 700]])
  for (let min = 8; min <= 16; min++) own(min)
  trails.lookAt(detail(9, 15))         // a server that was started again: what the page knows stays, before and after
  assert.deepEqual(seen().map(([min]) => min), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
  trails.lookAt(undefined)
  own(17)
  assert.deepEqual(seen().map(([min]) => min), [9, 10, 11, 12, 13, 14, 15, 16, 17], 'and 8 minutes when nobody looks')

  const alone = createTrails(PACK)
  alone.lookAt({ ...detail(0, 0), track: [at(0, 1000), at(1, 2000)] })
  assert.deepEqual(alone.points.get(A)!.map(({ heightM }) => Math.round(heightM)), [0, 305], 'without a report in common the height is above the field')

  // It landed before the page was opened, on a day whose pressure puts the field at 520 ft on the server's altimeter.
  const landed = createTrails(PACK), way = [at(0, 3800), at(1, 2160), at(2, 530)], down = { ...at(2.1), t: way[2]!.t + 2000 }
  for (let again = 0; again < 2; again++) {
    landed.lookAt({ ...detail(0, 0), track: [...way, down] })
    assert.deepEqual(landed.points.get(A)!.map(({ heightM, onSurface }) => onSurface ? 'ground' : Math.round(heightM)), [997, 497, 0, 'ground'], 'the last report before the landing is as high as the field')
    landed.add(traffic(3 * MIN, [{ t: 3 * MIN, ground: true, northM: 2101 }]))
  }
})

test('on a cold day the way up begins at the field, and what only the page saw stays', () => {
  // The pressure puts the field at 1,300 ft on the server's altimeter, which goes up 7% faster than the aircraft does.
  const trails = createTrails(PACK), up = [0, 60, 500, 1000, 2000, 3000], altFt = (heightM: number): number => 1300 + (heightM * 1.07) / 0.3048
  const row = (i: number) => ({ t: i * 60_000, northM: i * 1000, altGeomHaeFt: (up[i]! + 200) / 0.3048, altBaroFt: altFt(up[i]!) })
  const track = up.map((heightM, i) => ({ t: i ? i * 60_000 : 52_000, lat: 45 + (i * 1000) / 111_320, lon: -93, ...(i ? { altFt: altFt(heightM) } : {}) }))
  const lookAt = (position: object, without?: number): void => trails.lookAt({ flight: { aircraftId: A, position } as Flight, track: track.filter((_, i) => i !== without) })
  const heights = (): (number | string)[] => trails.points.get(A)!.map(({ heightM, onSurface }) => onSurface ? 'ground' : Math.round(heightM))
  trails.add(traffic(240_000, [row(4)])); trails.add(traffic(300_000, [row(5)]))
  lookAt({ altBaroFt: altFt(3000), altCorrectedFt: altFt(3000) - 300 })
  assert.deepEqual(heights(), ['ground', 60, 500, 1000, 2000, 3000])
  lookAt({})                           // at 18,000 ft no pressure of the day is given: the first report after the ground is as high as the field
  assert.deepEqual(heights(), ['ground', 0, 454, 969, 2000, 3000])
  lookAt({}, 4)                        // the server leaves a report without an altitude out
  assert.deepEqual(heights().slice(-2), [2000, 3000])
})

test('points go by age, also of an aircraft that stands still; whoever leaves loses its trail', () => {
  const trails = createTrails(PACK)
  trails.add(traffic(0, [{ t: 0 }, { id: B, t: 0 }]))
  trails.add(traffic(1000, [{ t: 1000, northM: 100 }]))
  assert.deepEqual([...trails.points.keys()], [A])
  const before = trails.points.get(A)
  trails.add(traffic(TRAIL_MS.live, [{ t: 1000, northM: 100 }]))
  assert.equal(trails.points.get(A), before, 'the same list when nothing changed')
  trails.add(traffic(TRAIL_MS.live + 1, [{ t: 1000, northM: 100 }]))
  assert.deepEqual(trails.points.get(A)!.map(({ t }) => t), [1000])
  trails.add(traffic(TRAIL_MS.live + 1001, [{ t: 1000, northM: 100 }]))
  assert.equal(trails.points.has(A), false)
  trails.add(traffic(TRAIL_MS.live + 1002, [{ t: 1000, northM: 100 }]))
  assert.equal(trails.points.has(A), false, 'an old report begins no trail')
  assert.equal(add([{ t: 0 }, { t: TRAIL_MS.live + 5, northM: 99 }], 'replay')!.length, 2, 'a replay keeps 15 minutes')
  trails.add(traffic(TRAIL_MS.live + 1003, [{ t: TRAIL_MS.live + 1003, northM: 300 }]))
  trails.reset()
  assert.equal(trails.points.size, 0)
})
