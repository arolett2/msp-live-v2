import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Vec3 } from '@msp-live/model'
import { readGlb } from '@msp-live/server'
import { makeGlb, partsOf, TRIANGLE } from './make-glb.ts'

const near = (actual: readonly number[], expected: readonly number[], what?: string): void => {
  assert.equal(actual.length, expected.length)
  actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]!) < 1e-4, `${what ?? ''} ${actual.join()} is not ${expected.join()}`))
}
const refused = (file: Uint8Array, reason: RegExp): void => { assert.throws(() => readGlb(file), (error: Error) => error.name === 'BadPayload' && reason.test(error.message) || assert.fail(`${error.name}: ${error.message}`)) }

test('triangles, box, low points and names of a plain file', () => {
  const file = makeGlb({ points: [[0, 0, 5], [2, 10, 0], [-3, 0.4, 0], [1, 0.6, 0], [9, 0.2, 1]], indices: [0, 1, 2, 0, 1, 3], json: { nodes: [{ mesh: 0, name: 'body' }], materials: [{ name: 'white' }, {}, { name: 'status' }] } })
  const facts = readGlb(file)
  assert.deepEqual([facts.bytes, facts.triangles, facts.nodes, facts.materials], [file.length, 2, ['body'], ['white', 'status']])
  near(facts.min, [-3, 0, 0], 'a point no triangle uses is not drawn, so it does not count')
  near(facts.max, [2, 10, 5])
  assert.deepEqual(facts.lowPoints.map((p) => p.map((n) => +n.toFixed(3))), [[0, 0, 5], [-3, 0.4, 0]])
})

test('parts are measured where their parents put them, once for each place', () => {
  const half = Math.SQRT1_2
  // A quarter turn about y takes +x to -z. The parent then doubles and lifts.
  const nodes = [
    { name: 'gear', children: [1, 2], scale: [2, 2, 2], translation: [0, 10, 0] }, { name: 'turned', mesh: 0, rotation: [0, half, 0, half], translation: [1, 0, 0] },
    { name: 'matrix', mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 50, 1] }, { name: 'not in the scene', mesh: 0, translation: [1000, 0, 0] },
  ]
  const facts = readGlb(makeGlb({ points: [[0, 0, 0], [3, 0, 0], [0, 4, 0]], json: { nodes, scenes: [{ nodes: [3] }, { nodes: [0] }], scene: 1 } }))
  assert.deepEqual([facts.triangles, facts.nodes], [2, ['gear', 'turned', 'matrix']])
  near(facts.min, [0, 10, -6]); near(facts.max, [6, 18, 100])
})

test('strips, fans, lines, small whole numbers and a wider stride', () => {
  const five: Vec3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1]]
  for (const [mode, triangles] of [[4, 1], [5, 3], [6, 3]]) assert.equal(readGlb(makeGlb({ points: five, mode: mode! })).triangles, triangles)
  refused(makeGlb({ points: five, mode: 1 }), /nothing in it to draw/)
  // Quantized: 32767 stands for 1, in 8 bytes a point.
  const data = Buffer.alloc(24)
  ;[[0, 0, 0], [32767, 0, 0], [0, 32767, -32767]].forEach((p, i) => p.forEach((n, k) => data.writeInt16LE(n, i * 8 + k * 2)))
  const facts = readGlb(partsOf({
    scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, scale: [7, 7, 7] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], buffers: [{ byteLength: 24 }],
    bufferViews: [{ buffer: 0, byteLength: 24, byteStride: 8 }], accessors: [{ bufferView: 0, componentType: 5122, normalized: true, count: 3, type: 'VEC3' }],
  }, data))
  near([...facts.min, ...facts.max], [0, 0, -7, 7, 7, 0])
})

test('a file inside a larger piece of memory is read from its own beginning', () => {
  const file = makeGlb({ points: TRIANGLE }), larger = Buffer.concat([Buffer.alloc(8, 1), file, Buffer.alloc(8, 1)])
  assert.deepEqual(readGlb(larger.subarray(8, 8 + file.length)), readGlb(file))
})

test('what cannot be read is refused in plain words', () => {
  const good = makeGlb({ points: TRIANGLE }), withJson = (json: object) => makeGlb({ points: TRIANGLE, json })
  const changed = (at: number, value: number): Buffer => { const copy = Buffer.from(good); copy.writeUInt32LE(value, at); return copy }
  refused(Buffer.alloc(0), /not a \.glb/); refused(Buffer.from('a text that is long enough to be read'), /not a \.glb/)
  refused(changed(4, 1), /version 1/)
  refused(good.subarray(0, good.length - 5), /says it has/)
  refused(changed(12, 0xfffffff0), /damaged/); refused(changed(16, 7), /damaged/)
  refused(partsOf({}, Buffer.alloc(0)), /nothing in it to draw/)
  for (const json of [
    { nodes: [{ mesh: 4 }] }, { nodes: 7 }, { scenes: [{ nodes: [8] }] }, { nodes: [{ mesh: 0, children: [0] }] }, { nodes: [{ children: [1, 1] }, { mesh: 0 }] }, { accessors: [] },
    { accessors: [{ bufferView: 0, componentType: 5126, count: 1e12, type: 'VEC3' }] }, { accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC2' }] }, { accessors: [{ bufferView: 0, componentType: 1, count: 3, type: 'VEC3' }] },
    { accessors: [{ bufferView: 0, byteOffset: -900, componentType: 5126, count: 3, type: 'VEC3' }] }, { nodes: [{ mesh: 0, translation: ['x', 0, 0] }] },
  ]) refused(withJson(json), /damaged/)
  refused(makeGlb({ points: TRIANGLE, json: { bufferViews: [{ buffer: 0, byteLength: 24 }] } }), /a part of its shape is missing/)
  refused(makeGlb({ points: TRIANGLE, indices: [0, 1, 3] }), /corner that is not there/)
  refused(makeGlb({ points: [[0, 0, 0], [NaN, 0, 0], [0, 1, 0]] }), /no place/)
  refused(withJson({ extensionsUsed: ['KHR_materials_unlit', 'KHR_draco_mesh_compression'] }), /KHR_draco_mesh_compression.*without compression/)
  refused(withJson({ nodes: [{ mesh: 0, skin: 0 }] }), /skeleton/)
  refused(withJson({ images: [{ uri: 'paint.png' }] }), /other files/); refused(withJson({ buffers: [{ uri: 'shape.bin' }] }), /other files/); refused(withJson({ buffers: [{ uri: 'data:,x' }] }), /ordinary \.glb/)
  refused(withJson({ accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', sparse: {} }] }), /sparse/)
  assert.equal(readGlb(withJson({ extensionsUsed: ['KHR_materials_unlit'], images: [{ uri: 'data:image/png;base64,' }] })).triangles, 1)
})

test('no damage to one byte does anything but refuse or measure', () => {
  const good = makeGlb({ points: TRIANGLE, indices: [0, 1, 2] })
  let refusals = 0
  for (let at = 0; at < good.length; at++) for (const value of [0, 0x2d, 0xff]) {
    const copy = Buffer.from(good)
    copy[at] = value
    try { readGlb(copy) } catch (error) { assert.equal((error as Error).name, 'BadPayload', `byte ${at}: ${(error as Error).stack}`); refusals++ }
  }
  assert.ok(refusals > 100)
})
