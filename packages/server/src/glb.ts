// Reads what a .glb says about itself, without drawing it. Used by the visuals check, model:add and model:check.
import { BadPayload } from '@msp-live/model'
import type { Vec3 } from '@msp-live/model'

export interface GlbFacts {
  bytes: number
  triangles: number
  min: Vec3; max: Vec3                 // in the file's own coordinates, node transforms applied
  lowPoints: Vec3[]                    // points within 5% of the height from the bottom, for guessing where wheels are
  nodes: string[]
  materials: string[]
}

type Matrix = readonly number[]        // 16 numbers by columns, as glTF writes them
interface Gltf {
  extensionsUsed?: string[]
  scene?: number; scenes?: { nodes?: number[] }[]
  nodes?: { name?: string; children?: number[]; mesh?: number; skin?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes?: { primitives: { attributes: { POSITION?: number }; indices?: number; mode?: number }[] }[]
  materials?: { name?: string }[]
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string; sparse?: unknown }[]
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[]
  buffers?: { uri?: string }[]
  images?: { uri?: string }[]
}

// Models that use one of these can be drawn, but not measured here, and an unmeasured one could be any size.
const CANNOT_MEASURE = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'EXT_mesh_gpu_instancing']
const MAGIC = 0x46546c67, JSON_PART = 0x4e4f534a, BIN_PART = 0x004e4942

export const readGlb = (file: Uint8Array): GlbFacts => { // throws BadPayload for anything it cannot read
  try { return measure(file) } catch (error) {
    if (error instanceof BadPayload) throw error
    // An offset outside the file, a list that is missing, a number where a list should be: it is not what glTF says.
    if (error instanceof RangeError || error instanceof TypeError || error instanceof SyntaxError) throw new BadPayload('the file is damaged: its parts do not fit together')
    throw error
  }
}

function measure(file: Uint8Array): GlbFacts {
  const { gltf, data } = open(file), { nodes = [], meshes = [], materials = [] } = gltf
  const extension = gltf.extensionsUsed?.find((name) => CANNOT_MEASURE.includes(name))
  if (extension) throw new BadPayload(`it uses ${extension}, which cannot be measured here. Export it without compression or instancing`)
  if ([...gltf.buffers ?? [], ...gltf.images ?? []].some(({ uri }) => uri !== undefined && !uri.startsWith('data:'))) throw new BadPayload('it needs other files. Export it with everything in one .glb')

  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity], points: Vec3[] = [], names: string[] = []
  const seen = new Set<number>()
  let triangles = 0
  const visit = (index: number, above: Matrix): void => {
    const node = nodes[index]!
    if (seen.has(index)) throw new BadPayload('the file is damaged: one of its parts is inside two others')
    seen.add(index)
    if (node.skin !== undefined) throw new BadPayload('it is moved by a skeleton (skin), which cannot be measured here. Export it without one')
    if (node.name) names.push(node.name)
    const matrix = multiply(above, placed(node))
    for (const { attributes, indices, mode = 4 } of node.mesh === undefined ? [] : meshes[node.mesh]!.primitives) {
      if (mode < 4 || attributes.POSITION === undefined) continue // points and lines, or nothing to draw
      const corners = reader(gltf, data, attributes.POSITION, 'VEC3'), order = indices === undefined ? undefined : reader(gltf, data, indices, 'SCALAR')
      const count = order?.count ?? corners.count
      triangles += mode === 4 ? Math.floor(count / 3) : Math.max(0, count - 2) // strips and fans share corners
      const used = new Uint8Array(corners.count) // a corner of many triangles is one point
      for (let i = 0; i < count; i++) {
        const at = order ? order.read(i, 0) : i
        if (at >= corners.count) throw new BadPayload('the file is damaged: a triangle has a corner that is not there')
        if (used[at]) continue
        used[at] = 1
        const x = corners.read(at, 0), y = corners.read(at, 1), z = corners.read(at, 2)
        const point = [0, 1, 2].map((k) => matrix[k]! * x + matrix[4 + k]! * y + matrix[8 + k]! * z + matrix[12 + k]!) as Vec3
        if (!point.every(Number.isFinite)) throw new BadPayload('the file is damaged: a point has no place')
        points.push(point)
        for (const k of [0, 1, 2] as const) { min[k] = Math.min(min[k], point[k]); max[k] = Math.max(max[k], point[k]) }
      }
    }
    for (const child of node.children ?? []) visit(child, matrix)
  }
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) visit(root, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  if (triangles === 0) throw new BadPayload('there is nothing in it to draw')
  const low = min[1] + 0.05 * (max[1] - min[1])
  return { bytes: file.byteLength, triangles, min, max, lowPoints: points.filter((point) => point[1] <= low), nodes: names, materials: materials.flatMap(({ name }) => name ? [name] : []) }
}

function open(file: Uint8Array): { gltf: Gltf; data: DataView } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), u32 = (at: number): number => view.getUint32(at, true)
  if (file.byteLength < 20 || u32(0) !== MAGIC) throw new BadPayload('it is not a .glb file')
  if (u32(4) !== 2) throw new BadPayload(`it is glTF version ${u32(4)}; only version 2 can be used`)
  if (u32(8) > file.byteLength) throw new BadPayload(`the file is damaged: it says it has ${u32(8)} bytes and has ${file.byteLength}`)
  if (u32(16) !== JSON_PART) throw new BadPayload('the file is damaged: it does not begin with its description')
  const end = 20 + u32(12), gltf: unknown = JSON.parse(new TextDecoder().decode(file.subarray(20, end)))
  if (typeof gltf !== 'object' || gltf === null) throw new BadPayload('the file is damaged: its description is empty')
  const hasData = end + 8 <= file.byteLength && u32(end + 4) === BIN_PART
  return { gltf, data: new DataView(file.buffer, file.byteOffset + (hasData ? end + 8 : 0), hasData ? u32(end) : 0) }
}

const NUMBERS: Record<number, { bytes: number; most: number; get: (data: DataView, at: number) => number }> = {
  5120: { bytes: 1, most: 127, get: (data, at) => data.getInt8(at) },
  5121: { bytes: 1, most: 255, get: (data, at) => data.getUint8(at) },
  5122: { bytes: 2, most: 32767, get: (data, at) => data.getInt16(at, true) },
  5123: { bytes: 2, most: 65535, get: (data, at) => data.getUint16(at, true) },
  5125: { bytes: 4, most: 4294967295, get: (data, at) => data.getUint32(at, true) },
  5126: { bytes: 4, most: 1, get: (data, at) => data.getFloat32(at, true) },
}

// One list of numbers in the file. Its length is checked first: a damaged file may claim any.
function reader(gltf: Gltf, data: DataView, index: number, type: 'VEC3' | 'SCALAR'): { count: number; read(i: number, k: number): number } {
  const accessor = gltf.accessors![index]!, { count, normalized } = accessor, number = NUMBERS[accessor.componentType], width = type === 'VEC3' ? 3 : 1
  if (accessor.bufferView === undefined || accessor.sparse !== undefined) throw new BadPayload('it keeps its shape in a form (sparse) that cannot be measured here')
  const view = gltf.bufferViews![accessor.bufferView]!
  if (gltf.buffers![view.buffer]!.uri !== undefined) throw new BadPayload('it keeps its shape as text (a data: address). Export it as an ordinary .glb')
  if (!number || accessor.type !== type || !Number.isSafeInteger(count) || count < 0) throw new BadPayload('the file is damaged: a list of numbers has an unknown form')
  const { bytes, most, get } = number, stride = Math.max(view.byteStride ?? 0, bytes * width), inView = accessor.byteOffset ?? 0, start = (view.byteOffset ?? 0) + inView
  const needed = count === 0 ? 0 : stride * (count - 1) + bytes * width
  if (inView + needed > view.byteLength || start + needed > data.byteLength) throw new BadPayload('the file is damaged: a part of its shape is missing')
  return { count, read: (i, k) => { const value = get(data, start + i * stride + k * bytes); return normalized ? Math.max(-1, value / most) : value } }
}

const multiply = (a: Matrix, b: Matrix): Matrix => b.map((_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + i % 4]! * b[Math.floor(i / 4) * 4 + k]!, 0))

function placed({ matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }: NonNullable<Gltf['nodes']>[number]): Matrix {
  if (matrix) return matrix
  const [x, y, z, w] = rotation as [number, number, number, number], [a, b, c] = scale as Vec3
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    ...translation, 1,
  ]
}
