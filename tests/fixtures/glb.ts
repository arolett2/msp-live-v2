// A small reader of .glb files for tests, so that the bundled models are not judged by the product's own reader. It knows
// what glTF 2.0 says about nodes, meshes and triangles, and nothing about aircraft.
import assert from 'node:assert/strict'
import type { AircraftModel, Vec3 } from '@msp-live/model'

export interface Piece { nodes: string[] /* from the root down */; material: string; corners: Vec3[] /* three for each triangle */ }
export interface GlbContent { pieces: Piece[]; nodes: string[]; materials: string[]; nodeAxes: Map<string, (axis: Vec3) => Vec3> /* a direction in the node's own space, in the file's */ }

type Matrix = readonly number[] // 16, by columns, as glTF writes them
interface Gltf {
  scene?: number; scenes?: { nodes?: number[] }[]
  nodes?: { name?: string; children?: number[]; mesh?: number; matrix?: number[]; translation?: Vec3; rotation?: number[]; scale?: Vec3 }[]
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[]
  materials?: { name?: string }[]
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; sparse?: unknown }[]
  bufferViews?: { byteOffset?: number; byteStride?: number }[]
}
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const times = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)]! * b[Math.floor(i / 4) * 4 + k]!, 0))
const moved = (m: Matrix, [x, y, z]: Vec3, w: 0 | 1): Vec3 => [0, 1, 2].map((i) => m[i]! * x + m[4 + i]! * y + m[8 + i]! * z + m[12 + i]! * w) as Vec3
function placed(node: NonNullable<Gltf['nodes']>[number]): Matrix {
  if (node.matrix) return node.matrix
  const [x, y, z, w] = (node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number], [a, b, c] = node.scale ?? [1, 1, 1], t = node.translation ?? [0, 0, 0]
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, ...t, 1]
}

export function openGlb(file: Uint8Array): GlbContent {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), u32 = (at: number) => view.getUint32(at, true)
  assert.equal(u32(0), 0x46546c67, 'it is a glTF file')
  assert.equal(u32(4), 2, 'version 2')
  assert.equal(u32(8), file.byteLength, 'its length is what it says')
  assert.equal(u32(16), 0x4e4f534a, 'the first part is JSON')
  const gltf = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + u32(12)))) as Gltf, data = 20 + u32(12) + 8
  const numbers = (index: number): number[][] => {
    const accessor = gltf.accessors![index]!, width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type]!
    assert.ok(accessor.bufferView !== undefined && !accessor.sparse, 'the test reads plain accessors only')
    const bytes = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType]!, buffer = gltf.bufferViews![accessor.bufferView]!, stride = buffer.byteStride ?? bytes * width
    const read = (at: number) => accessor.componentType === 5126 ? view.getFloat32(at, true) : bytes === 4 ? u32(at) : bytes === 2 ? view.getUint16(at, true) : view.getUint8(at)
    return Array.from({ length: accessor.count }, (_, i) => Array.from({ length: width }, (_, k) => read(data + (buffer.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + i * stride + k * bytes)))
  }
  const pieces: Piece[] = [], nodes: string[] = [], nodeAxes: GlbContent['nodeAxes'] = new Map()
  const visit = (index: number, above: Matrix, path: string[]): void => {
    const node = gltf.nodes![index]!, name = node.name ?? '', matrix = times(above, placed(node)), names = [...path, name]
    nodes.push(name)
    nodeAxes.set(name, (axis) => moved(matrix, axis, 0))
    if (node.mesh !== undefined) for (const part of gltf.meshes![node.mesh]!.primitives) {
      assert.equal(part.mode ?? 4, 4, 'made of triangles')
      const points = numbers(part.attributes.POSITION!).map((p) => moved(matrix, p as Vec3, 1))
      const order = part.indices === undefined ? points.map((_, i) => i) : numbers(part.indices).map(([i]) => i!)
      pieces.push({ nodes: names, material: part.material === undefined ? '' : gltf.materials?.[part.material]?.name ?? '', corners: order.map((i) => points[i]!) })
    }
    for (const child of node.children ?? []) visit(child, matrix, names)
  }
  for (const root of gltf.scenes![gltf.scene ?? 0]!.nodes ?? []) visit(root, IDENTITY, [])
  return { pieces, nodes, materials: (gltf.materials ?? []).map((m) => m.name ?? ''), nodeAxes }
}

/** From the file's own axes to the aircraft's: x left wing, y up, z nose (spec/contracts.ts). */
export function toAircraft(model: AircraftModel, [x, y, z]: Vec3): Vec3 {
  const m = model.metresPerUnit ?? 1
  switch (model.noseAxis ?? '+z') {
    case '+z': return [x * m, y * m, z * m]
    case '-z': return [-x * m, y * m, -z * m]
    case '+x': return [-z * m, y * m, x * m]
    case '-x': return [z * m, y * m, -x * m]
  }
}
export function boxOf(points: Iterable<Vec3>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const point of points) for (const i of [0, 1, 2] as const) { min[i] = Math.min(min[i], point[i]); max[i] = Math.max(max[i], point[i]) }
  return { min, max }
}
