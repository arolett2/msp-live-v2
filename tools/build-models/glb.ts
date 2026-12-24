// Writes a .glb file (glTF 2.0, binary): the same input gives the same bytes.
import type { Vec3 } from '@msp-live/model'
import type { Mesh } from './parts.ts'

/** `pictures`: PNG files for the colour, and for roughness and metal. A mesh with them has closed skins, so its backs are
 * not drawn. */
export interface Material { name: string; alpha?: number; roughness: number; metallic: number; pictures?: { colour: Buffer; surface: Buffer } }
export interface Part { name: string; at?: Vec3; meshes: { mesh: Mesh; material: Material }[] } // one node

const FLOAT = 5126, UINT32 = 5125, UINT16 = 5123, UINT8 = 5121, VERTICES = 34962, INDICES = 34963

// Shapes are drawn with x right, y nose, z up; the file has x left, y up, z nose. That is a turn, not a mirror, so
// triangles keep their front.
export const toFile = ([x, y, z]: Vec3): Vec3 => [0 - x, z, y]
const turned = (list: number[]): Float32Array => {
  const out = new Float32Array(list.length)
  for (let i = 0; i < list.length; i += 3) out.set(toFile([list[i]!, list[i + 1]!, list[i + 2]!]), i)
  return out
}

/** The first part holds the others. */
export function writeGlb(parts: Part[]): Buffer {
  const chunks: Buffer[] = [], bufferViews: object[] = [], accessors: object[] = [], materials: Material[] = []
  let offset = 0
  const append = (data: Float32Array | Uint32Array | Uint16Array | Uint8Array, target?: number): number => {
    const padding = (4 - (data.byteLength % 4)) % 4
    chunks.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength), Buffer.alloc(padding))
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength, ...(target ? { target } : {}) })
    offset += data.byteLength + padding
    return bufferViews.length - 1
  }
  const accessor = (data: Float32Array | Uint32Array | Uint16Array | Uint8Array, target: number, type: string, componentType: number, count: number, extra = {}): number =>
    accessors.push({ bufferView: append(data, target), componentType, count, type, ...extra }) - 1
  const primitive = (mesh: Mesh, material: Material): object => {
    const positions = turned(mesh.positions), count = positions.length / 3, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    positions.forEach((v, i) => { min[i % 3] = Math.min(min[i % 3]!, v); max[i % 3] = Math.max(max[i % 3]!, v) })
    // Colours as bytes, a quarter of the size of floats.
    const colours = new Uint8Array(count * 4).fill(255)
    mesh.colours.forEach((v, i) => { colours[Math.floor(i / 3) * 4 + (i % 3)] = Math.round(v * 255) })
    const wide = count > 65535
    if (!materials.includes(material)) materials.push(material)
    return {
      attributes: {
        POSITION: accessor(positions, VERTICES, 'VEC3', FLOAT, count, { min, max }),
        NORMAL: accessor(turned(mesh.normals), VERTICES, 'VEC3', FLOAT, count),
        COLOR_0: accessor(colours, VERTICES, 'VEC4', UINT8, count, { normalized: true }),
        ...(material.pictures ? { TEXCOORD_0: accessor(Uint16Array.from(mesh.uvs, (v) => Math.round(v * 65535)), VERTICES, 'VEC2', UINT16, count, { normalized: true }) } : {}),
      },
      indices: accessor(wide ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices), INDICES, 'SCALAR', wide ? UINT32 : UINT16, mesh.indices.length),
      material: materials.indexOf(material),
    }
  }
  const meshes = parts.map(({ name, meshes }) => ({ name, primitives: meshes.map(({ mesh, material }) => primitive(mesh, material)) }))
  const nodes = parts.map(({ name, at }, i) => ({ name, mesh: i, ...(at ? { translation: toFile(at) } : {}), ...(i === 0 && parts.length > 1 ? { children: parts.slice(1).map((_, k) => k + 1) } : {}) }))
  const images: object[] = [], picture = (png: Buffer): { index: number } => ({ index: images.push({ bufferView: append(png), mimeType: 'image/png' }) - 1 })
  const looks = materials.map(({ name, alpha, metallic, roughness, pictures }) => ({
    name, pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, alpha ?? 1], metallicFactor: metallic, roughnessFactor: roughness,
      ...(pictures ? { baseColorTexture: picture(pictures.colour), metallicRoughnessTexture: picture(pictures.surface) } : {}),
    }, ...(alpha === undefined ? {} : { alphaMode: 'BLEND' }), doubleSided: !pictures,
  }))
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0', generator: 'tools/build-models' }, scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, accessors, bufferViews,
    materials: looks,
    // From far off a picture must be made smaller first (9987), or its lines flicker. It does not repeat (33071).
    ...(images.length > 0 ? { images, textures: images.map((_, source) => ({ sampler: 0, source })), samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }] } : {}),
    buffers: [{ byteLength: offset }],
  }))
  const chunk = (data: Buffer, type: number): Buffer => {
    const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, 0x20)]), head = Buffer.alloc(8)
    head.writeUInt32LE(padded.length, 0); head.writeUInt32LE(type, 4)
    return Buffer.concat([head, padded])
  }
  const body = Buffer.concat([chunk(json, 0x4e4f534a), chunk(Buffer.concat(chunks), 0x004e4942)]), head = Buffer.alloc(12)
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8)
  return Buffer.concat([head, body])
}
