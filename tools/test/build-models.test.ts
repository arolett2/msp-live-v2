import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Vec3 } from '@msp-live/model'
import { airliner } from '../build-models/airliner.ts'
import type { TipStyle } from '../build-models/airliner.ts'
import { toFile, writeGlb } from '../build-models/glb.ts'
import { Mesh, WHITE } from '../build-models/parts.ts'
import { BUNDLED } from '../build-models/shapes.ts'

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

test('there are 33 models, each of finite numbers', () => {
  assert.equal(BUNDLED.length, 33)
  for (const { id, build } of BUNDLED) {
    const { body, status, gear, propellers, rotor } = build()
    for (const mesh of [body, status, gear, propellers, rotor?.mesh]) if (mesh) {
      assert.ok(mesh.indices.length > 0 && mesh.positions.every(Number.isFinite), id)
      assert.equal(mesh.normals.length, mesh.positions.length)
      assert.equal(mesh.colours.length, mesh.positions.length)
    }
  }
})
