// Writes small aircraft as .glb files, so that the tests of models need nobody's artwork. Built in the aircraft's own axes
// (x to the left wing, y up, z to the nose), in metres, standing on y = 0, and only then turned or scaled as asked.
import type { Vec3 } from '@msp-live/model'

export interface MadeAircraft {
  lengthM: number; spanM: number
  unitsPerMetre?: number               // 100: a file in centimetres
  noseToMinusZ?: boolean               // the whole aircraft faces the other way
  gear?: boolean                       // default true: wheels, in a part named 'gear'
  status?: boolean                     // default true: a fin with a material named 'status'
  triangles?: number                   // at least this many in all, by cutting the body finer
}
interface Mesh { name: string; material: number; points: Vec3[]; order: number[] }

function box(name: string, material: number, min: Vec3, max: Vec3, cuts = 1): Mesh {
  const points: Vec3[] = [], order: number[] = []
  for (const axis of [0, 1, 2] as const) for (const side of [0, 1] as const) {
    const u = ((axis + 1) % 3) as 0 | 1 | 2, v = ((axis + 2) % 3) as 0 | 1 | 2, first = points.length
    for (let i = 0; i <= cuts; i++) for (let k = 0; k <= cuts; k++) {
      const p: Vec3 = [0, 0, 0]
      p[axis] = side ? max[axis] : min[axis]; p[u] = min[u] + ((max[u] - min[u]) * i) / cuts; p[v] = min[v] + ((max[v] - min[v]) * k) / cuts
      points.push(p)
    }
    for (let i = 0; i < cuts; i++) for (let k = 0; k < cuts; k++) {
      const a = first + i * (cuts + 1) + k, b = a + cuts + 1
      order.push(...(side ? [a, b, b + 1, a, b + 1, a + 1] : [a, b + 1, b, a, a + 1, b + 1]))
    }
  }
  return { name, material, points, order }
}

export function makeGlb({ lengthM: L, spanM: S, unitsPerMetre = 1, noseToMinusZ = false, gear = true, status = true, triangles = 0 }: MadeAircraft): Buffer {
  const r = L * 0.05, low = gear ? r * 0.9 : 0, turn = noseToMinusZ ? -1 : 1, cuts = Math.max(1, Math.ceil(Math.sqrt(triangles / 12)))
  const materials = [{ name: 'body', pbrMetallicRoughness: { baseColorFactor: [0.85, 0.85, 0.88, 1], metallicFactor: 0, roughnessFactor: 0.8 } }, { name: status ? 'status' : 'fin', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.8 } }]
  const meshes = [
    box('fuselage', 0, [-r, low, -L / 2], [r, low + 2 * r, L / 2], cuts), box('nosecone', 0, [-r / 2, low + r / 2, L / 2 - r], [r / 2, low + r, L / 2]),
    box('wings', 0, [-S / 2, low + r * 0.6, -L * 0.08], [S / 2, low + r * 0.8, L * 0.06]), box('tailplane', 0, [-S * 0.18, low + 1.6 * r, -L / 2], [S * 0.18, low + 1.8 * r, -L * 0.42]),
    box('fin', 1, [-r * 0.45, low + 2 * r, -L / 2], [r * 0.45, low + 5 * r, -L * 0.36]),
    ...(gear ? [box('nosewheel', 0, [-r * 0.15, 0, L * 0.38], [r * 0.15, low, L * 0.4]), box('leftwheel', 0, [r * 1.6, 0, -L * 0.04], [r * 1.9, low, -L * 0.02]), box('rightwheel', 0, [-r * 1.9, 0, -L * 0.04], [-r * 1.6, low, -L * 0.02])] : []),
  ]
  const out: Buffer[] = [], bufferViews: object[] = [], accessors: object[] = []
  let at = 0
  const add = (bytes: Buffer, target: number, accessor: object): number => {
    bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length, target }); accessors.push({ bufferView: bufferViews.length - 1, ...accessor }); out.push(bytes); at += bytes.length
    return accessors.length - 1
  }
  const written = meshes.map(({ name, material, points, order }) => {
    const moved = points.map(([x, y, z]) => [x * unitsPerMetre * turn, y * unitsPerMetre, z * unitsPerMetre * turn].map(Math.fround) as Vec3), xyz = Buffer.alloc(points.length * 12), index = Buffer.alloc(order.length * 4)
    moved.forEach((p, i) => p.forEach((value, k) => xyz.writeFloatLE(value, i * 12 + k * 4)))
    order.forEach((value, i) => index.writeUInt32LE(value, i * 4))
    const of = (pick: (a: number, b: number) => number) => [0, 1, 2].map((k) => moved.reduce((best, p) => pick(best, p[k]!), moved[0]![k]!))
    const POSITION = add(xyz, 34962, { componentType: 5126, count: points.length, type: 'VEC3', min: of(Math.min), max: of(Math.max) })
    return { name, primitives: [{ attributes: { POSITION }, indices: add(index, 34963, { componentType: 5125, count: order.length, type: 'SCALAR' }), material }] }
  })
  const wheels = written.map((mesh, i) => (mesh.name.endsWith('wheel') ? i + 1 : -1)).filter((i) => i > 0)
  const nodes: object[] = [{ name: 'aircraft', children: [...written.map((_, i) => i + 1).filter((i) => !wheels.includes(i)), ...(gear ? [written.length + 1] : [])] }, ...written.map((mesh, i) => ({ name: mesh.name, mesh: i })), ...(gear ? [{ name: 'gear', children: wheels }] : [])]
  const text = JSON.stringify({ asset: { version: '2.0', generator: 'MSP Live tests' }, scene: 0, scenes: [{ nodes: [0] }], nodes, meshes: written, materials, accessors, bufferViews, buffers: [{ byteLength: at }] })
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4, ' ')), head = Buffer.alloc(20), part = Buffer.alloc(8)
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + at, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16)
  part.writeUInt32LE(at, 0); part.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([head, json, part, ...out])
}
export const triangleCount = (file: Buffer): number => {
  const gltf = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12))) as { meshes: { primitives: { indices: number }[] }[]; accessors: { count: number }[] }
  return gltf.meshes.flatMap((mesh) => mesh.primitives).reduce((sum, part) => sum + gltf.accessors[part.indices]!.count / 3, 0)
}
