import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog, genericOfCategory } from '@msp-live/engine'
import type { CatalogType } from '@msp-live/model'

const extra = (type: string, family: string): CatalogType => ({ type, name: `The ${type}`, family, generic: 'bizjet', engines: 2, layout: 'rear', lengthM: 25, spanM: 24 })

test('the Gulfstream G500 and G600 are business jets, not light aircraft', () => {
  const catalog = createCatalog()
  for (const type of ['GA5C', 'GA6C']) {
    const { familyName, generic, lengthM } = catalog.info(type)
    assert.deepEqual([familyName, generic], ['Business jets', 'bizjet'])
    assert.ok(lengthM! > 27)
  }
})

test('a model can bring a type the app does not know, but not change one it does', () => {
  const catalog = createCatalog([extra('ZZ01', 'BIZ'), extra('ZZ02', 'Airships'), extra('A321', 'Airships'), { ...extra('ZZ01', 'BIZ'), name: 'Second' }])
  assert.equal(catalog.info('zz01 ').name, 'The ZZ01')
  assert.equal(catalog.info('A321').familyName, 'Airbus A320 family')
  assert.deepEqual(catalog.families.at(-1), { id: 'Airships', name: 'Airships', types: ['ZZ02'] })
  assert.equal(catalog.families.length, 15)
  assert.equal(createCatalog().families.length, 14, 'one catalog does not change the next')
})

test('a category that says nothing about size gives no shape', () => {
  assert.equal(genericOfCategory('A5'), 'widebody')
  for (const category of ['A0', 'B2', '', undefined]) assert.equal(genericOfCategory(category), undefined)
})
