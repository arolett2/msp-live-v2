import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NO_TYPES, createCatalog, passesTypeFilter, toggleType, typeFilterActive, typeFilterWords, typeOptions } from '@msp-live/engine/shared'
import type { TypeOption, TypeSelection, TypedAircraft } from '@msp-live/engine/shared'

const catalog = createCatalog([{ type: 'NEWX', name: 'New Thing', family: 'NEWFAM', generic: 'bizjet', engines: 2, layout: 'rear', lengthM: 25, spanM: 24 }])
const here: TypedAircraft[] = [
  { typeCode: 'CRJ9', category: 'A3' }, { typeCode: ' crj9 ', category: 'A3' }, { typeCode: 'CRJ7' }, { typeCode: 'A321' }, { typeCode: 'B738' }, { category: 'A1' }, {}, { typeCode: 'ZZZZ', category: 'A1' },
]
const choose = (...options: [TypeOption['kind'], string][]): TypeSelection => options.reduce((selection, [kind, id]) => toggleType(selection, { kind, id }), NO_TYPES)
const passing = (selection: TypeSelection): number[] => here.flatMap((aircraft, i) => (passesTypeFilter(selection, catalog, aircraft) ? [i] : []))
const offered = (selection: TypeSelection, query = ''): string[] => typeOptions(selection, catalog, here, query).map(({ kind, id, count, selected }) => `${kind} ${id} ${count}${selected ? ' chosen' : ''}`)

test('any of the chosen lets an aircraft pass, and nothing chosen lets all pass', () => {
  assert.deepEqual(passing(NO_TYPES), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(passing(choose(['type', 'CRJ9'], ['type', 'A321'])), [0, 1, 3])
  assert.deepEqual(passing(choose(['family', 'CRJ'], ['type', 'A321'])), [0, 1, 2, 3])
  assert.deepEqual(passing(choose(['unknown', 'unknown'])), [5, 6, 7])
  assert.deepEqual(passing(choose(['type', 'ZZZZ'])), [7], 'a code outside the catalog can be chosen exactly')
})

test('a second choice takes away, and a selection is never changed in place', () => {
  const one = choose(['family', 'CRJ']), two = toggleType(one, { kind: 'type', id: 'A321' })
  assert.deepEqual([one.types.size, two.types.size], [0, 1])
  const none = toggleType(toggleType(two, { kind: 'type', id: 'A321' }), { kind: 'family', id: 'CRJ' })
  assert.deepEqual([typeFilterActive(two), typeFilterActive(none), typeFilterActive(choose(['unknown', '']))], [true, false, true])
  assert.equal(typeFilterActive(NO_TYPES), false)
})

test('without a query: what is here and what is chosen; the busiest type first, then by code', () => {
  assert.deepEqual(offered(choose(['type', 'B744'], ['family', 'WIDE'])), [
    'family A320 1', 'family B737 1', 'family CRJ 3', 'family WIDE 0 chosen',
    'type CRJ9 2', 'type A321 1', 'type B738 1', 'type CRJ7 1', 'type ZZZZ 1', 'type B744 0 chosen', 'unknown unknown 3',
  ])
  const details = new Map(typeOptions(choose(['family', 'WIDE']), catalog, here, '').map(({ id, detail }) => [id, detail]))
  assert.deepEqual(['CRJ', 'WIDE', 'CRJ9', 'ZZZZ'].map((id) => details.get(id)), ['CRJ7 CRJ9', 'none here now', 'Bombardier CRJ900', 'not in the type catalog'])
})

test('a query searches codes, names and families, here or not; the exact code comes first', () => {
  assert.deepEqual(offered(NO_TYPES, ' a321 '), ['type A321 1', 'type A21N 0'])
  assert.equal(offered(NO_TYPES, 'A320')[0], 'type A320 0', 'ahead of its family')
  assert.deepEqual(offered(NO_TYPES, 'newf'), ['family NEWFAM 0', 'type NEWX 0'], 'a family that a model brings')
  assert.deepEqual(offered(NO_TYPES, 'unk'), ['unknown unknown 3'])
  assert.deepEqual(offered(choose(['unknown', '']), 'qqqq'), ['unknown unknown 3 chosen'], 'a chosen Unknown can always be taken away')
  assert.deepEqual(offered(NO_TYPES, 'qqqq'), [])
})

test('the summary names up to three', () => {
  assert.equal(typeFilterWords(choose(['type', 'CRJ9'], ['type', 'A321']), catalog), 'CRJ9, A321')
  assert.equal(typeFilterWords(choose(['type', 'CRJ9'], ['unknown', ''], ['family', 'B737']), catalog), 'Boeing 737, CRJ9, Unknown type')
  assert.equal(typeFilterWords(choose(['type', 'CRJ9'], ['type', 'A321'], ['unknown', ''], ['family', 'B737']), catalog), 'Boeing 737, CRJ9 +2')
})
