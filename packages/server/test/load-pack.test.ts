import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { angleBetweenDeg, checkMap, checkPack, createField, distanceToLineM, latLon, M_PER_DEG, runwayOffset } from '@msp-live/model'
import type { AirportPack } from '@msp-live/model'
import { loadPack } from '../src/plugins.ts'

const root = join(import.meta.dirname, '../../..')
const load = (id: string) => loadPack(join(root, 'airports', id))
const copyOf = (t: TestContext, id: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(join(root, 'airports', id), dir, { recursive: true })
  return dir
}

test('MSP has the old app\'s numbers', () => {
  const pack = load('kmsp')
  assert.deepEqual([pack.elevationMslFt, pack.ellipsoidHeightM, pack.range], [841, 229, { feedNm: 60, historyNm: 40, historyMaxAltFt: 18000 }])
  assert.deepEqual(pack.nearbyFields.filter((f) => f.scored).map((f) => f.id), ['STP', 'FCM', 'ANE', 'MIC'])
  assert.equal(pack.nearbyFields.length, 7)
  assert.equal(pack.classifier.climbTable.length, 13)
  assert.deepEqual(pack.views.map((v) => v.name), ['Airport', 'Top-down', 'Airspace', 'Terminal 1'])
  assert.deepEqual([pack.geometry.runways, pack.geometry.taxiways, pack.geometry.gates, pack.geometry.terminals].map((l) => l.length), [4, 363, 121, 13])
  assert.deepEqual(Object.fromEntries(pack.geometry.runways.map((r) => [r.ref, r.widthM])), { '17/35': 46, '12R/30L': 61, '04/22': 46, '12L/30R': 46 }) // 200 ft and 150 ft
  assert.ok(pack.geometry.terminals.every((t) => t.name.trim() !== ''))
  // The thresholds and landing directions the old classifier had written into it.
  const old: Record<string, [lat: number, lon: number, deg: number]> = {
    '30L': [44.8735, -93.20114, 301.4], '30R': [44.88126, -93.19399, 301.4], '12R': [44.88778, -93.23412, 121.4], '12L': [44.89294, -93.22097, 121.4],
    17: [44.88776, -93.24227, 169.6], 35: [44.86617, -93.23666, 349.6], 22: [44.89362, -93.20831, 224.9], '04': [44.87205, -93.23864, 44.9],
  }
  assert.equal(pack.runwayEnds.length, 8)
  for (const end of pack.runwayEnds) {
    const [lat, lon, deg] = old[end.name]!
    assert.ok(Math.abs(end.threshold[1] - lat) < 1e-5 && Math.abs(end.threshold[0] - lon) < 1e-5 && Math.abs(end.trueBearingDeg - deg) < 0.051, end.name)
  }
})

test('the test airport is as unlike MSP as the spec asks', () => {
  const msp = load('kmsp'), pack = load('testfield')
  assert.ok(Math.abs(pack.center.lat - msp.center.lat) >= 30)
  assert.ok(pack.elevationMslFt > 4000)
  assert.notEqual(pack.timeZone, msp.timeZone)
  assert.ok(pack.runwayEnds.length >= 3)
  for (const end of pack.runwayEnds) for (const other of msp.runwayEnds) {
    assert.notEqual(end.name, other.name)
    assert.ok(angleBetweenDeg(end.trueBearingDeg, other.trueBearingDeg) > 20, `${end.name} lies like ${other.name}`)
  }
  assert.ok(!JSON.stringify(pack).includes('Terminal 1'))
  assert.ok(pack.geometry.taxiways.length < 20)
})

for (const id of ['kmsp', 'testfield']) test(`${id}: runways, chart and surroundings agree with each other`, () => {
  const pack = load(id), field = createField(pack.center)
  for (const end of pack.runwayEnds) {
    const other = pack.runwayEnds.find((e) => e.runway === end.runway && e !== end)!
    const seen = runwayOffset(field, end, latLon(other.threshold), other.trueBearingDeg)
    assert.ok(Math.abs(seen.alongM - end.lengthM) < 1 && seen.acrossM < 1 && Math.abs(seen.offHeadingDeg! - 180) < 0.01, end.name)
    const line = pack.geometry.runways.find((r) => r.ref === end.runway)!.coords
    assert.ok(distanceToLineM(field, latLon(end.threshold), line) < 1, end.name)
    for (const point of line) assert.ok(runwayOffset(field, end, latLon(point)).acrossM < 5, `${end.runway} is not straight`)
  }
  const { west, east, south, north } = pack.surfaceBounds, [x, y, width, height] = pack.groundChart.frameM
  const surface = [...pack.runwayEnds.map((e) => e.threshold), ...pack.geometry.gates.map((g) => g.at), ...pack.simulator.taxiPaths.flat()]
  assert.ok(surface.length > 20)
  for (const [lon, lat] of surface) {
    assert.ok(lon > west && lon < east && lat > south && lat < north)
    const p = field.toXY({ lat, lon })
    assert.ok(p.x > x && p.x < x + width && -p.y > y && -p.y < y + height)
  }
  // Every runway end has its name on the chart, near its threshold.
  for (const end of pack.runwayEnds) {
    const label = pack.groundChart.runwayLabels.find((l) => l.name === end.name)!, p = field.toXY(latLon(end.threshold))
    assert.ok(Math.hypot(label.xM - p.x, -label.yM - p.y) < 1000, end.name)
  }
  for (const near of pack.nearbyFields) assert.ok(field.nmFromCenter(near) > 6, near.id)
  const map = JSON.parse(readFileSync(join(root, 'visuals/map', pack.defaultMap, 'map.json'), 'utf8'))
  assert.deepEqual(checkMap(map, 'public').problems, [])
})

test('the test airport has what the scenarios need', () => {
  const pack = load('testfield'), field = createField(pack.center)
  let crossings = 0, closest = Infinity
  for (const path of pack.simulator.taxiPaths) for (let i = 1; i < path.length; i++) {
    const a = latLon(path[i - 1]!), b = latLon(path[i]!), heading = field.bearingDeg(a, b)
    for (const end of pack.runwayEnds) {
      const from = runwayOffset(field, end, a, heading), to = runwayOffset(field, end, b, heading), off = from.offHeadingDeg!
      const beside = from.alongM > -100 && from.alongM < end.lengthM + 100
      if (!beside) continue
      if (off < 25) closest = Math.min(closest, from.acrossM, to.acrossM)
      const side = (p: typeof a) => { const xy = field.toXY(p), t = field.toXY(latLon(end.threshold)), r = end.trueBearingDeg * Math.PI / 180; return Math.sign((xy.x - t.x) * Math.cos(r) - (xy.y - t.y) * Math.sin(r)) }
      if (side(a) * side(b) <= 0 && Math.min(off, 180 - off) >= 60) crossings++
    }
  }
  assert.equal(crossings, 2, 'one crossing, seen from both ends of the runway')
  assert.ok(closest > 150, `a taxi path runs along a runway, ${closest} m from it`)
  // After landing anywhere on a runway there is a taxi path within reach.
  let samples = 0
  for (const end of pack.runwayEnds) for (let along = 0; along <= end.lengthM; along += 100, samples++) {
    const at = field.offset(latLon(end.threshold), end.trueBearingDeg, along)
    assert.ok(Math.min(...pack.simulator.taxiPaths.flat().map((p) => field.nmBetween(at, latLon(p)))) * M_PER_DEG / 60 < 300, `${end.name} ${along} m`)
  }
  assert.ok(samples > 100)
  assert.ok(pack.geometry.gates.length >= 30)
})

test('checkPack names what is wrong and gives no pack', () => {
  const pack = load('testfield')
  const paths = (change: (p: AirportPack) => unknown) => {
    const copy = structuredClone(pack)
    change(copy)
    const checked = checkPack(copy)
    assert.equal(checked.value, undefined)
    return checked.problems.map((p) => p.path)
  }
  assert.deepEqual(paths((p) => delete (p as Partial<AirportPack>).timeZone), ['timeZone'])
  assert.deepEqual(paths((p) => { p.timeZone = 'Mars/Olympus' }), ['timeZone'])
  assert.deepEqual(paths((p) => { p.runwayEnds[2]!.name = '' }), ['runwayEnds[2].name'])
  assert.deepEqual(paths((p) => { p.runwayEnds[1]!.name = p.runwayEnds[0]!.name; p.runwayEnds[1]!.trueBearingDeg = 0 }).includes('runwayEnds[1]'), true)
  assert.deepEqual(paths((p) => { p.runwayEnds[1]!.runway = '01/19' }), ['runwayEnds[1].runway'])
  assert.deepEqual(paths((p) => { p.simulator.arrivalRunways = ['30L'] }), ['simulator.arrivalRunways[0]'])
  assert.deepEqual(paths((p) => { p.tour.defaultRunway = '30L' }), ['tour.defaultRunway'])
  assert.deepEqual(paths((p) => { p.quietHours.to = '24:00' }), ['quietHours.to'])
  assert.deepEqual(paths((p) => { p.classifier.climbTable[1]![1] = p.classifier.climbTable[1]![2] }), ['classifier.climbTable[1]'])
  assert.deepEqual(paths((p) => { p.classifier.climbTable[1]![0] = 0 }), ['classifier.climbTable[1]'])
  // Numbers that are each believable and do not fit each other.
  const other = pack.runwayEnds.findIndex((e, i) => i > 0 && e.runway === pack.runwayEnds[0]!.runway)
  assert.deepEqual(paths((p) => { p.runwayEnds[0]!.trueBearingDeg = 10 }), ['runwayEnds[0].trueBearingDeg'])
  assert.deepEqual(paths((p) => { p.runwayEnds[0]!.lengthM = 1 }), ['runwayEnds[0].lengthM'])
  assert.deepEqual(paths((p) => { p.runwayEnds[other]!.lengthM *= 1.03 }), [`runwayEnds[${other}].lengthM`])
  assert.deepEqual(paths((p) => { p.runwayEnds[2]!.runway = p.runwayEnds[0]!.runway }), ['runwayEnds[2].runway'])
  assert.deepEqual(paths((p) => { p.center = { lat: 0, lon: 0 } }), ['center'])
  assert.deepEqual(paths((p) => { p.classifier.climbTable = [[50, 1, 2, 3], [60, 1, 2, 3]] }), ['classifier.climbTable[0]'])
  const one = structuredClone(pack)     // a runway used from one end only
  one.runwayEnds = one.runwayEnds.filter((_, i) => i !== other)
  const { name: gone } = pack.runwayEnds[other]!
  const elsewhere = one.runwayEnds[0]!.name, change = (name: string) => name === gone ? elsewhere : name
  one.simulator.arrivalRunways = one.simulator.arrivalRunways.map(change); one.simulator.departureRunways = one.simulator.departureRunways.map(change)
  one.simulator.defaultRunway = change(one.simulator.defaultRunway); one.tour.defaultRunway = change(one.tour.defaultRunway)
  one.groundChart.runwayLabels = one.groundChart.runwayLabels.filter((l) => l.name !== gone)
  assert.deepEqual(checkPack(one).problems, [])
  assert.deepEqual(paths((p) => { p.geometry.gates[3]!.at = [200, 0] }), ['geometry.gates[3].at[0]'])
  assert.deepEqual(paths((p) => { p.links = [{ id: 'a', label: 'A', kind: 'page', url: 'javascript:alert(1)', opensIn: 'tab' }] }), ['links[0].url'])
  assert.deepEqual(paths((p) => { Object.assign(p, { elevationFt: 3 }) }), ['elevationFt'])
  assert.deepEqual(paths((p) => { p.licences = [] }), ['licences'])
  assert.deepEqual(checkPack([]).problems.map((p) => p.path), [''])
})

test('loadPack says in one message what is wrong with a folder', (t) => {
  const fails = (dir: string, message: RegExp) => assert.throws(() => loadPack(dir), { name: 'StartupError', message })
  fails(join(root, 'airports/nowhere'), /no airport "nowhere"/)
  const dir = copyOf(t, 'testfield'), original = readFileSync(join(dir, 'airport.json'), 'utf8')
  assert.deepEqual(loadPack(dir), load('testfield'))
  writeFileSync(join(dir, 'more.json'), '{"icao":"XXXX"}')
  fails(dir, /"icao" is in both .*airport\.json and .*more\.json/)
  writeFileSync(join(dir, 'more.json'), '{}')
  fails(dir, /no origin and licence for more\.json/)
  writeFileSync(join(dir, 'more.json'), '[]')
  fails(dir, /more\.json must hold a JSON object/)
  rmSync(join(dir, 'more.json'))
  writeFileSync(join(dir, 'airport.json'), original.slice(0, 100))
  fails(dir, /airport\.json cannot be read/)
  writeFileSync(join(dir, 'airport.json'), original.replace('Africa/Gaborone', 'Nowhere'))
  fails(dir, /\n  timeZone must be an IANA time zone/)
})

test('both public maps are usable', () => {
  for (const id of ['usgs', 'plain']) {
    const checked = checkMap(JSON.parse(readFileSync(join(root, 'visuals/map', id, 'map.json'), 'utf8')), 'public')
    assert.deepEqual(checked.problems, [])
    assert.equal(checked.value?.id, id)
  }
})
