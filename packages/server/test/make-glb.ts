// Makes small .glb files for the tests of glb.ts and visuals.ts.
import type { Vec3 } from '@msp-live/model'

export const TRIANGLE: Vec3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 1]]

export function partsOf(json: object, data: Buffer): Buffer {
  const chunk = (type: number, body: Buffer, fill: string): Buffer => {
    const padded = Buffer.concat([body, Buffer.alloc((4 - body.length % 4) % 4, fill)]), head = Buffer.alloc(8)
    head.writeUInt32LE(padded.length, 0); head.writeUInt32LE(type, 4)
    return Buffer.concat([head, padded])
  }
  const body = Buffer.concat([chunk(0x4e4f534a, Buffer.from(JSON.stringify(json)), ' '), chunk(0x004e4942, data, '\0')]), head = Buffer.alloc(12)
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8)
  return Buffer.concat([head, body])
}

// One mesh. `json` replaces whole fields of the description.
export function makeGlb({ points, indices, mode, json = {} }: { points: Vec3[]; indices?: number[]; mode?: number; json?: object }): Buffer {
  const corners = Buffer.from(new Float32Array(points.flat()).buffer), order = Buffer.from(new Uint32Array(indices ?? []).buffer)
  return partsOf({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], buffers: [{ byteLength: corners.length + order.length }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, ...(indices ? { indices: 1 } : {}), ...(mode === undefined ? {} : { mode }) }] }],
    bufferViews: [{ buffer: 0, byteLength: corners.length }, { buffer: 0, byteOffset: corners.length, byteLength: order.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: points.length, type: 'VEC3' }, { bufferView: 1, componentType: 5125, count: indices?.length ?? 0, type: 'SCALAR' }], ...json,
  }, Buffer.concat([corners, order]))
}
