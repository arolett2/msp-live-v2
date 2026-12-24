import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCatalog } from '@msp-live/engine/shared'
import type { UsableModel } from '@msp-live/viewer'
import { fromFile, stretch } from '@msp-live/viewer'
import { repositoryRoot } from '../../../tests/harness/folders.ts'
import { openGlb } from '../../../tests/fixtures/glb.ts'
import { markMaterial } from '../src/visuals/glb.ts'

const glb = readFileSync(join(repositoryRoot, 'visuals/aircraft/narrowbody/model.glb')), own = Uint8Array.from(glb).buffer

test('one material is marked, and nothing else of the file changes', () => {
  const { file, marked, nodes } = markMaterial(own, 'status'), before = openGlb(glb), after = openGlb(file)
  assert.ok(marked && nodes.has('gear'))
  assert.deepEqual([after.pieces, after.nodes, after.materials], [before.pieces, before.nodes, before.materials])
  const json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + new DataView(file.buffer).getUint32(12, true)))) as { materials: { name: string; emissiveFactor?: number[] }[] }
  assert.deepEqual(json.materials.filter((m) => m.emissiveFactor?.[0] === -1).map((m) => m.name), ['status'])
  const other = markMaterial(own, 'stripe')
  assert.equal(other.marked, false)
  assert.deepEqual(Buffer.from(other.file), glb)
  assert.throws(() => markMaterial(new ArrayBuffer(40), 'status'), /JSON/)
})

test('any nose axis and unit comes to left, up and nose in metres, without mirroring', () => {
  const nose = { '+z': [0, 0, 1], '-z': [0, 0, -1], '+x': [1, 0, 0], '-x': [-1, 0, 0] } as const
  for (const [noseAxis, way] of Object.entries(nose) as [keyof typeof nose, readonly [number, number, number]][]) {
    const model = { noseAxis, metresPerUnit: 0.01 }, turn = (v: [number, number, number]) => fromFile(model, v).map((n) => n * 100 + 0)
    assert.deepEqual(turn([...way]), [0, 0, 1], noseAxis)
    assert.deepEqual(turn([0, 1, 0]), [0, 1, 0], noseAxis)
    const [x, y, z] = [turn([1, 0, 0]), turn([0, 1, 0]), turn([0, 0, 1])] as [number[], number[], number[]]
    const determinant = x[0]! * (y[1]! * z[2]! - y[2]! * z[1]!) - y[0]! * (x[1]! * z[2]! - x[2]! * z[1]!) + z[0]! * (x[1]! * y[2]! - x[2]! * y[1]!)
    assert.equal(determinant, 1, `${noseAxis}: turned, not mirrored`)
  }
})

test('width goes by the span and the rest by the length, from the size of the model or of its type', () => {
  const model = (more: object) => ({ draws: [{ type: 'generic:narrowbody', fit: 'scaled' }], ...more }) as unknown as UsableModel, catalog = createCatalog(), size = { lengthM: 80, spanM: 36 }
  assert.deepEqual(stretch(model({ sizeM: { length: 40, span: 36 } }), size, catalog), [1, 2, 2])
  assert.deepEqual(stretch(model({ sizeM: { length: 40, span: 36 } }), undefined, catalog), [1, 1, 1])
  assert.deepEqual(stretch(model({}), size, catalog), [1, 1, 1], 'nobody knows its size')
  const { lengthM, spanM } = catalog.info('A321')
  assert.deepEqual(stretch(model({ draws: [{ type: 'A321', fit: 'exact' }] }), { lengthM: lengthM! * 2, spanM: spanM! }, catalog), [1, 2, 2])
})
