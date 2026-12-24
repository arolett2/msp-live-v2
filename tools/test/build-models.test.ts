import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { readGlb } from '@msp-live/server'
import type { Vec3 } from '@msp-live/model'
import { airliner } from '../build-models/airliner.ts'
import type { TipStyle } from '../build-models/airliner.ts'
import { toFile, writeGlb } from '../build-models/glb.ts'
import { Mesh, WHITE } from '../build-models/parts.ts'
import { Picture } from '../build-models/picture.ts'
import { BUNDLED } from '../build-models/shapes.ts'
import { emergencyVehicle, serviceVehicle } from '../build-models/vehicles.ts'

const widest = (mesh: Mesh) => mesh.positions.filter((_, i) => i % 3 === 0).reduce((most, x) => Math.max(most, Math.abs(x)), 0)

test('a published span counts the winglets, whatever their style', () => {
  for (const tipStyle of [undefined, 'sharklet', 'blended', 'ejet', 'split', 'canted', 'fence'] satisfies (TipStyle | undefined)[]) {
    const { body } = airliner({
      length: 38, span: 35.8, width: 3.9, height: 4, belly: 1.6, nose: 'airbus', noseLength: 5.2, tailLength: 7.6, tailUp: 0.55,
      wing: { lead: 13.2, root: 6.2, tip: 1.5, sweep: 27, dihedral: 5.5, z: 0.6, ...(tipStyle ? { tipStyle } : {}), tipHeight: 2.4 },
      engines: { x: [5.7], diameter: 2.1, length: 4.4, clear: 0.5, forward: 2.6 },
      tail: { lead: 29.6, height: 6, root: 5.6, tip: 2, sweep: 35, plane: { lead: 31.8 }, planeSpan: 12.8, planeRoot: 3.3, planeTip: 1.3, planeSweep: 30 },
      gear: { main: 19.4, nose: 5.5, track: 7, mainR: 0.57, mainWidth: 0.4, noseR: 0.37, noseWidth: 0.24 },
      doors: [], windows: { from: 7, to: 32, pitch: 0.53, width: 0.24, height: 0.33 },
    })
    assert.ok(Math.abs(widest(body) - 17.9) < 0.001, `${tipStyle}: ${widest(body)}`)
  }
})

test('the file is turned, not mirrored: left stays left and fronts stay fronts', () => {
  const right: Vec3 = [1, 0, 0], nose: Vec3 = [0, 1, 0], up: Vec3 = [0, 0, 1]
  assert.deepEqual([toFile(right), toFile(nose), toFile(up)], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]])
  const mesh = new Mesh()
  mesh.triangle([0, 0, 0], [1, 0, 0], [0, 1, 0], WHITE, [0, 0, -1])
  const file = writeGlb([{ name: 'body', meshes: [{ mesh, material: { name: 'livery', roughness: 1, metallic: 0 } }] }])
  const points = file.subarray(20 + file.readUInt32LE(12) + 8), at = (i: number) => [0, 1, 2].map((k) => points.readFloatLE(i * 12 + k * 4)) as Vec3
  const [a, b, c] = [at(0), at(1), at(2)], up2 = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
  assert.ok(up2 > 0, 'the front of a triangle that faces up still faces up')
})

test('there are 34 models, each of finite numbers', () => {
  assert.equal(BUNDLED.length, 34)
  for (const { id, build } of BUNDLED) {
    const { body, status, gear, propellers, rotor, finishes = [] } = build()
    for (const mesh of [body, status, gear, propellers, rotor?.mesh, ...finishes.map((one) => one.mesh)]) if (mesh) {
      assert.ok(mesh.indices.length > 0 && mesh.positions.every(Number.isFinite), id)
      assert.equal(mesh.normals.length, mesh.positions.length)
      assert.equal(mesh.colours.length, mesh.positions.length)
    }
  }
})


// ---------------------------------------------------------------- the detailed models

const DETAILED = BUNDLED.map(({ id, build }) => ({ id, shape: build() })).filter(({ shape }) => shape.far), AT_LEAST = 14
const folder = (id: string) => new URL(`../../visuals/aircraft/${id}/`, import.meta.url)
const box = (meshes: Mesh[]) => [0, 1, 2].map((axis) => { let low = Infinity, high = -Infinity; for (const { positions } of meshes) for (let i = axis; i < positions.length; i += 3) { low = Math.min(low, positions[i]!); high = Math.max(high, positions[i]!) } return [low, high] as const })
/** The sheets that are not closed: pieces with edges that no other triangle runs along the other way, so with a hole, or
 * with triangles that are inside out beside their neighbour. The size of each, in metres. */
function openSheets({ positions, indices }: Mesh): number[] {
  const edges = new Map<string, number>(), root = new Map<string, string>(), at = (i: number) => positions.slice(i * 3, i * 3 + 3).map((v) => Math.round(v * 1e4)).join()
  const find = (a: string): string => { let top = a; while (root.get(top) !== undefined && root.get(top) !== top) top = root.get(top)!; root.set(a, top); return top }
  for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = at(indices[i + k]!), b = at(indices[i + ((k + 1) % 3)]!)
    if (a === b) continue
    edges.set(a < b ? `${a} ${b}` : `${b} ${a}`, (edges.get(a < b ? `${a} ${b}` : `${b} ${a}`) ?? 0) + (a < b ? 1 : -1))
    root.set(find(a), find(b))
  }
  const open = new Map<string, number[][]>()
  for (const [edge, count] of edges) if (count !== 0) { const [a] = edge.split(' '), piece = find(a!); open.set(piece, [...(open.get(piece) ?? []), a!.split(',').map(Number)]) }
  return [...open.values()].map((points) => Math.max(...[0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]!)) - Math.min(...points.map((p) => p[k]!)))) / 1e4)
}

test('a detailed model is within its limits, and its far file is light', () => {
  assert.ok(DETAILED.length >= AT_LEAST)
  for (const { id } of DETAILED) {
    const near = readGlb(readFileSync(new URL('model.glb', folder(id)))), far = readGlb(readFileSync(new URL('far.glb', folder(id))))
    assert.ok(near.triangles >= 15_000 && near.triangles <= 40_000 && near.bytes <= 900_000, `${id}: ${near.triangles} triangles, ${near.bytes} bytes`)
    assert.ok(far.triangles < 10_000 && far.bytes <= 200_000, `${id}, far: ${far.triangles} triangles, ${far.bytes} bytes`)
    assert.deepEqual([far.nodes, far.materials], [near.nodes, near.materials], `${id}: the same parts under the same names`)
    assert.ok(near.nodes.includes('gear') && near.materials.includes('status'), id)
  }
})

test('near and far have the same size, and stand on the same ground', () => {
  assert.ok(DETAILED.length >= AT_LEAST)
  for (const { id, shape: { body, status, gear, far, length, span } } of DETAILED) {
    // A round tyre has corners in the far file, and the aerials under the body are only in the near one.
    for (const [near, simple, part] of [[[body], [far!.body], 'body'], [[status], [far!.status], 'status'], [[gear!], [far!.gear], 'gear']] as const)
      box([...near]).forEach((range, axis) => range.forEach((v, k) => assert.ok(Math.abs(v - box([...simple])[axis]![k]!) < (part === 'gear' ? 0.1 : axis === 2 && k === 0 ? 0.3 : 0.06), `${id}, ${part}, axis ${axis}: ${v} and ${box([...simple])[axis]![k]}`)))
    for (const meshes of [[body, status, gear!], [far!.body, far!.status, far!.gear]]) {
      const [x, y, z] = box(meshes) as [readonly [number, number], readonly [number, number], readonly [number, number]]
      assert.ok(Math.abs(x[1] - x[0] - span) < 0.05 && Math.abs(y[1] - y[0] - length) < 0.05 && Math.abs(z[0]) < 0.001, `${id}: ${x[1] - x[0]} by ${y[1] - y[0]}, from ${z[0]}`)
    }
  }
})

const FANS: Record<string, number> = { b744: 4, widebody4: 4, widebody3: 3, turboprop: 0 } // all others have two
// Their backs are not drawn, so a hole or a triangle that is inside out would be seen.
test('the skins of a detailed model are closed and face outwards', () => {
  assert.ok(DETAILED.length >= AT_LEAST)
  for (const { id, shape: { body, status, gear, far, length } } of DETAILED) {
    for (const [part, mesh] of Object.entries({ status, gear: gear!, 'far status': far!.status, 'far gear': far!.gear })) assert.deepEqual(openSheets(mesh), [], `${id}, ${part}`)
    // The cockpit's panes are sheets on top of the skin, with an edge; close by so are the marks on the spinners.
    const panes = openSheets(far!.body), sheets = openSheets(body)
    assert.ok(panes.length >= 2 && panes.length <= 8 && [...panes, ...sheets].every((size) => size < 3), `${id}: ${panes.length} panes, ${Math.max(...panes, ...sheets)} m`)
    assert.equal(sheets.length, panes.length + (FANS[id] ?? 2), `${id}, body`)
    for (const { positions: p, normals: n, indices } of [body, status, gear!, far!.body, far!.gear]) for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => indices[i + k]! * 3) as [number, number, number], u = [0, 1, 2].map((k) => p[b + k]! - p[a + k]!) as Vec3, v = [0, 1, 2].map((k) => p[c + k]! - p[a + k]!) as Vec3
      const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], agree = [0, 1, 2].reduce((sum, k) => sum + face[k]! * (n[a + k]! + n[b + k]! + n[c + k]!), 0)
      assert.ok(agree > 0, `${id}: triangle ${i / 3} is lit from behind`)
    }
    // The volume inside is positive only when the fronts are outside.
    const { positions: p, indices } = far!.body
    let volume = 0
    for (let i = 0; i < indices.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => indices[i + k]! * 3) as [number, number, number]; volume += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6 }
    assert.ok(volume > length * 2 && volume < length * 40, `${id}: ${volume.toFixed(0)} cubic metres`)
  }
})

test('a picture is written as a PNG that can be read again, and a quarter of it has the same colours', () => {
  const picture = new Picture(8, 4)
  picture.box(0, 0, 4, 4, { colour: [0, 0, 1], rough: 0.5, metal: 0 })
  picture.box(4, 0, 4, 4, { colour: [1, 0, 0], rough: 0, metal: 1 })
  // The rows of a PNG: a byte for how it is written, 1 from the pixel before or 2 from the row above, then the differences.
  const read = (png: Buffer, width: number) => {
    const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))), out: number[][] = []
    for (let y = 0; y * (width * 3 + 1) < rows.length; y++) { const row = rows.subarray(y * (width * 3 + 1), (y + 1) * (width * 3 + 1)), made: number[] = []; for (let i = 0; i < width * 3; i++) made.push((row[i + 1]! + (row[0] === 2 ? out[y - 1]?.[i] ?? 0 : made[i - 3] ?? 0)) & 255); out.push(made) }
    return out
  }
  const left = [0, 0, 255], right = [255, 0, 0]
  assert.deepEqual(read(picture.colourPng(), 8), Array.from({ length: 4 }, () => [left, left, left, left, right, right, right, right].flat()))
  assert.deepEqual(read(picture.reduced(4).colourPng(), 2), [[...left, ...right]])
  assert.deepEqual(read(picture.reduced(4).surfacePng(), 2), [[255, 128, 0, 255, 0, 255]])
})

const VEHICLES = [
  { id: 'vehicle', build: serviceVehicle, lengthM: [5.8, 6.6], widthM: [2.2, 2.6], heightM: [1.9, 2.6] },
  { id: 'emergency', build: emergencyVehicle, lengthM: [7, 9], widthM: [2.7, 3.2], heightM: [2.9, 3.5] },
] as const
const meshesOf = ({ body, status, finishes = [] }: ReturnType<typeof serviceVehicle>) => [body, status, ...finishes.map((one) => one.mesh)]

test('the vehicles have the size of real ones, stand on the ground, and say their size', () => {
  for (const { id, build, lengthM, widthM, heightM } of VEHICLES) {
    const shape = build(), axis = (k: number) => meshesOf(shape).flatMap(({ positions }) => positions.filter((_, i) => i % 3 === k))
    const [x, y, z] = [0, 1, 2].map((k) => { const all = axis(k); return { min: all.reduce((a, b) => Math.min(a, b)), max: all.reduce((a, b) => Math.max(a, b)) } }) as [Range, Range, Range]
    for (const [what, range, [least, most]] of [['length', y, lengthM], ['width', x, widthM], ['height', z, heightM]] as const) assert.ok(range.max - range.min >= least && range.max - range.min <= most, `${id}: ${what} ${range.max - range.min}`)
    assert.ok(Math.abs(shape.length - (y.max - y.min)) < 0.01 && Math.abs(shape.span - (x.max - x.min)) < 0.01, `${id}: the size it says`)
    assert.ok(Math.abs(z.min) < 1e-6, `${id}: its lowest point is ${z.min}`)
    assert.ok(Math.abs(x.max + x.min) < 1e-6 && Math.abs(y.max + y.min) < 0.12, `${id}: its origin is under its middle`)
  }
})
interface Range { min: number; max: number }

test('the vehicles are light: 3,000 to 9,000 triangles and at most 250 KB', () => {
  for (const { id, build } of VEHICLES) {
    const triangles = meshesOf(build()).reduce((sum, { indices }) => sum + indices.length / 3, 0), { length } = readFileSync(new URL(`../../visuals/aircraft/${id}/model.glb`, import.meta.url))
    assert.ok(triangles >= 3000 && triangles <= 9000, `${id}: ${triangles} triangles`)
    assert.ok(length <= 250_000, `${id}: ${length} bytes`)
  }
})

test('no panel of a vehicle is inside out: whatever is seen first from outside faces the one who looks', () => {
  const STEP_M = 0.05
  for (const { id, build } of VEHICLES) for (const k of [0, 1, 2] as const) for (const way of [1, -1]) { // along each axis, from both ends
    const u = (k + 1) % 3, v = (k + 2) % 3, first = new Map<string, { depth: number; front: boolean }>()
    for (const { positions, indices } of meshesOf(build())) for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => positions.slice(indices[t + i]! * 3, indices[t + i]! * 3 + 3)) as [number[], number[], number[]]
      const area = (b[u]! - a[u]!) * (c[v]! - a[v]!) - (b[v]! - a[v]!) * (c[u]! - a[u]!) // above 0: its front is towards +k
      if (Math.abs(area) < 1e-9) continue
      // Half a step off, so that no line of sight runs along the middle.
      const range = (axis: number) => { const all = [a[axis]!, b[axis]!, c[axis]!]; return [Math.ceil(Math.min(...all) / STEP_M - 0.5), Math.floor(Math.max(...all) / STEP_M - 0.5)] as const }
      const [fromI, toI] = range(u), [fromJ, toJ] = range(v)
      for (let i = fromI; i <= toI; i++) for (let j = fromJ; j <= toJ; j++) {
        const p = (i + 0.5) * STEP_M - a[u]!, q = (j + 0.5) * STEP_M - a[v]!
        const wb = (p * (c[v]! - a[v]!) - q * (c[u]! - a[u]!)) / area, wc = ((b[u]! - a[u]!) * q - (b[v]! - a[v]!) * p) / area
        if (wb < 0 || wc < 0 || wb + wc > 1) continue
        const depth = way * (a[k]! + wb * (b[k]! - a[k]!) + wc * (c[k]! - a[k]!)), key = `${i} ${j}`
        if (depth > (first.get(key)?.depth ?? -Infinity)) first.set(key, { depth, front: area * way > 0 })
      }
    }
    const wrong = [...first.values()].filter(({ front }) => !front).length
    assert.ok(first.size > 1000, `${id}: ${first.size} lines of sight`)
    // A few lines of sight pass between two panels, into the hollow of the body.
    assert.ok(wrong / first.size < 0.01, `${id}: ${wrong} of ${first.size} seen from the back, along axis ${k}, ${way}`)
  }
})
