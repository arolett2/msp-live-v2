import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog, feetWords, planeSize, sortBySize } from '@msp-live/engine/shared'
import type { SizeRow } from '@msp-live/engine/shared'

const catalog = createCatalog()

test('only a known fixed-wing type has a size to compare by', () => {
  assert.deepEqual(planeSize(catalog, { typeCode: ' c172 ' }), { lengthM: 8.3, spanM: 11 })
  for (const aircraft of [{ typeCode: 'ZZZZ', category: 'A5' }, { category: 'A1' }, { typeCode: 'C172', category: 'A7' }, { typeCode: 'C172', category: 'C1' }, { typeCode: 'UH1' }]) {
    assert.equal(planeSize(catalog, aircraft), undefined, JSON.stringify(aircraft))
  }
  assert.deepEqual([feetWords(8.3), feetWords(44.5)], ['27 ft', '146 ft'])
})

test('filtered out, old and unknown stay last in either order; equals go by id', () => {
  const row = (id: string, typeCode: string, more: Partial<SizeRow> = {}): SizeRow => {
    const size = planeSize(catalog, { typeCode })
    return { id, filteredOut: false, old: false, ...(size && { size }), ...more }
  }
  // The A388 has the greater span, the B748 the greater length.
  const rows = [row('b', 'A388'), row('a', 'A388'), row('j', 'B748'), row('u', 'ZZZZ'), row('s', 'C172'), row('old', 'B748', { old: true }), row('hidden', 'C172', { filteredOut: true })]
  const ids = (order: 'largest' | 'smallest', of: SizeRow[]) => sortBySize(of, order, (r) => r).map(({ id }) => id)
  assert.deepEqual(ids('largest', rows), ['j', 'a', 'b', 's', 'u', 'old', 'hidden'])
  assert.deepEqual(ids('smallest', rows.toReversed()), ['s', 'a', 'b', 'j', 'u', 'old', 'hidden'])
  assert.equal(rows[0]!.id, 'b', 'the rows given are left alone')
  const close = [row('a', '', { size: { lengthM: 10.01, spanM: 9 } }), row('b', '', { size: { lengthM: 10.02, spanM: 9 } })]
  assert.deepEqual(ids('largest', close), ['b', 'a'], 'compared before rounding')
})
