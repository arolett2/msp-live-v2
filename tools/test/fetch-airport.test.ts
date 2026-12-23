import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { LonLat } from '@msp-live/model'
import { loadPack } from '@msp-live/server'
import { endsOf, layOut, readGeometry } from '../fetch-airport.ts'
import type { OsmElement } from '../fetch-airport.ts'

const folder = (id: string) => new URL(`../../airports/${id}`, import.meta.url).pathname

// Invented ways; a point used twice is one node, as in OpenStreetMap.
function map(ways: [coords: LonLat[], tags: Record<string, string>][]): OsmElement[] {
  const ids = new Map<string, number>(), elements: OsmElement[] = []
  const node = (at: LonLat) => {
    const known = ids.get(at.join())
    if (known) return known
    ids.set(at.join(), ids.size + 1)
    elements.push({ type: 'node', id: ids.size, lon: at[0], lat: at[1] })
    return ids.size
  }
  ways.forEach(([coords, tags], i) => { const nodes = coords.map(node); elements.push({ type: 'way', id: 1000 + i, nodes, tags }) })
  return elements
}
const runway = (ref: string, coords: LonLat[], tags = {}): [LonLat[], Record<string, string>] => [coords, { aeroway: 'runway', ref, ...tags }]
const P: LonLat[] = [[10, 50], [10.01, 50], [10.02, 50], [10.03, 50]]

test('the pieces of a runway become one line, whatever their order and direction', () => {
  const pieces = [runway('09/27', [P[1]!, P[2]!]), runway('09/27', [P[3]!, P[2]!]), runway('09/27', [P[0]!, P[1]!])]
  const [only, ...more] = readGeometry(map(pieces), [{ ref: '09/27', widthM: 46, coords: [] }]).runways
  assert.equal(more.length, 0)
  assert.deepEqual(only!.coords[0]![0] < 10.005 ? only!.coords : only!.coords.toReversed(), P)
  assert.throws(() => readGeometry(map([pieces[1]!, pieces[2]!]), [{ ref: '09/27', widthM: 46, coords: [] }]), /do not meet/)
})

test('a width comes from the pack, then from the map, and is never made up', () => {
  const width = (tags: object, known: number | undefined) => readGeometry(map([runway('09/27', P, tags)]), known ? [{ ref: '09/27', widthM: known, coords: [] }] : []).runways[0]!.widthM
  assert.equal(width({ width: '45' }, 61), 61)
  assert.equal(width({ width: '45' }, undefined), 45)
  assert.throws(() => width({}, undefined), /how wide/)
  assert.throws(() => width({ width: "150'" }, undefined), /how wide/)
})

test('missing names stay missing or are said to be', () => {
  const { taxiways, terminals } = readGeometry(map([[P, { aeroway: 'taxiway' }], [P, { aeroway: 'terminal' }]]), [])
  assert.deepEqual(Object.keys(taxiways[0]!), ['coords'])
  assert.equal(terminals[0]!.name, 'Unnamed terminal building')
})

test('the ends in both packs are what is worked out from their runways', () => {
  for (const id of ['kmsp', 'testfield']) {
    const pack = loadPack(folder(id)), byName = (ends: typeof pack.runwayEnds) => ends.toSorted((a, b) => a.name.localeCompare(b.name))
    const made = byName(endsOf(pack.geometry, pack.center)), kept = byName(pack.runwayEnds)
    assert.equal(made.length, kept.length)
    made.forEach((end, i) => {
      const { name, runway, threshold, trueBearingDeg, lengthM } = kept[i]!
      assert.deepEqual([end.name, end.runway, end.threshold], [name, runway, threshold])
      assert.ok(Math.abs(end.trueBearingDeg - trueBearingDeg) < 0.01 && Math.abs(end.lengthM - lengthM) < 0.2, `${id} ${name}: ${end.trueBearingDeg}, ${end.lengthM}`)
    })
  }
  assert.throws(() => endsOf({ runways: [{ ref: 'H1', widthM: 20, coords: P }], taxiways: [], gates: [], terminals: [] }, { lat: 50, lon: 10 }), /two ends/)
})

test('a file that has not changed is written as it was', () => {
  for (const id of ['kmsp', 'testfield']) {
    const text = readFileSync(`${folder(id)}/geometry.json`, 'utf8')
    assert.equal(`${layOut(JSON.parse(text))}\n`, text, id)
  }
})
