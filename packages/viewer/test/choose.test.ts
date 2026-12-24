import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog } from '@msp-live/engine/shared'
import type { ModelUse } from '@msp-live/model'
import { chooseModels, drawnSize, fromFile, replacedBy } from '@msp-live/viewer'
import type { ModelNeed, UsableModel } from '@msp-live/viewer'

const catalog = createCatalog()
const model = (id: string, draws: ModelUse[], more: Partial<UsableModel> = {}): UsableModel => ({
  kind: 'aircraft', modelVersion: 1, id, name: id, file: 'model.glb', credit: '', licence: 'MIT', draws, origin: 'public', baseUrl: `/${id}/`, triangles: 3000, sizeM: { length: 40, span: 36 }, ...more,
})
const use = (type: string, fit: ModelUse['fit'], airline?: string): ModelUse => ({ type, fit, ...(airline ? { airline } : {}) })
const shape = (name: string) => model(name, [use(`generic:${name}`, 'scaled')])
const shapes = ['narrowbody', 'widebody', 'regional', 'light', 'heli', 'vehicle'].map(shape)
const steps = (models: UsableModel[], need: ModelNeed, light = false) => chooseModels(models, need, catalog, { light }).map((c) => `${c.model.id} ${c.step}`)

test('airline and exact, exact, airline and scaled, scaled, shape of the type, shape of the size', () => {
  const models = [...shapes, model('stretched', [use('CRJ9', 'scaled')]), model('delta-stretched', [use('CRJ9', 'scaled', 'DAL')]),
    model('own', [use('CRJ9', 'exact')]), model('delta', [use('CRJ9', 'exact', 'DAL')]), model('united', [use('CRJ9', 'exact', 'UAL')])]
  const need: ModelNeed = { type: 'crj9', airline: 'DAL', kind: 'jet', category: 'A5' }
  assert.deepEqual(steps(models, need), ['delta airline-exact', 'own exact', 'delta-stretched airline-scaled', 'stretched scaled',
    'regional generic-type', 'widebody generic-size', 'narrowbody generic-size'])
  assert.deepEqual(steps(models, { ...need, airline: 'SKW' }).slice(0, 2), ['own exact', 'stretched scaled'])
})

test('models that fit equally well keep the order the server gave', () => {
  const models = [model('b', [use('A321', 'exact')]), model('a', [use('A321', 'exact')])]
  assert.deepEqual(steps(models, { type: 'A321', kind: 'jet' }), ['b exact', 'a exact'])
})

test('a model for several uses is offered once, for the best of them', () => {
  assert.deepEqual(steps([model('one', [use('generic:narrowbody', 'scaled'), use('A321', 'scaled'), use('A321', 'exact')])], { type: 'A321', kind: 'jet' }), ['one exact'])
})

test('a heavy model without a simple version is left out for aircraft that need a light one', () => {
  const models = [model('heavy', [use('A321', 'exact')], { triangles: 10_001 }), model('with-far', [use('A321', 'exact')], { triangles: 90_000, farFile: 'far.glb' }), model('limit', [use('A321', 'exact')], { triangles: 10_000 })]
  assert.deepEqual(steps(models, { type: 'A321', kind: 'jet' }, true), ['with-far exact', 'limit exact'])
  assert.equal(steps(models, { type: 'A321', kind: 'jet' }).length, 3)
})

test('the kind wins over a type code that contradicts it', () => {
  const models = [...shapes, model('b738', [use('B738', 'exact')]), model('zeppelin', [use('ZZ01', 'exact')])]
  assert.deepEqual(steps(models, { type: 'B738', kind: 'heli', category: 'A7' }), ['heli generic-size'])
  assert.deepEqual(steps(models, { type: 'B738', kind: 'vehicle', category: 'C1' }), ['vehicle generic-size'])
  assert.deepEqual(steps(models, { type: 'ZZ01', kind: 'heli' }), ['zeppelin exact', 'heli generic-size'])
  assert.deepEqual(steps(models, { type: 'EC35', kind: 'heli' }), ['heli generic-type'])
  assert.deepEqual(steps(models, { kind: 'light' }), ['light generic-size'], 'no category and no type')
})

test('an emergency vehicle has its own shape, any other the service one, and one model for all still draws all', () => {
  const van = (category?: string): ModelNeed => ({ kind: 'vehicle', ...(category ? { category } : {}) }), first = (models: UsableModel[], category?: string) => steps(models, van(category))[0]
  const service = { ...shape('vehicle'), priority: -100 }, emergency = { ...shape('emergency'), priority: -100 }
  for (const bundled of [[service, emergency], [emergency, service]]) {
    assert.deepEqual(steps(bundled, van('C1')), ['emergency generic-size', 'vehicle generic-size'])
    for (const category of ['C2', 'C3', undefined]) assert.deepEqual(steps(bundled, van(category)), ['vehicle generic-size'], category)
  }
  assert.deepEqual(steps([...shapes, service], van('C1')), ['vehicle generic-size', 'vehicle generic-size'], 'without an emergency model')
  const mine = model('mine', [use('generic:vehicle', 'scaled')]), engine = model('my-engine', [use('generic:emergency', 'scaled')]), theirs = { ...mine, id: 'private', origin: 'private' as const, priority: -100 }
  for (const own of [mine, theirs]) for (const category of ['C1', 'C2']) assert.equal(first([own, emergency, service], category), `${own.id} generic-size`)
  assert.deepEqual([first([mine, engine, emergency, service], 'C1'), first([mine, engine, emergency, service], 'C2')], ['my-engine generic-size', 'mine generic-size'])
})

test('the drawn size is the type\'s, else the category\'s for a generic aeroplane, else the model\'s', () => {
  const size = (models: UsableModel[], need: ModelNeed) => { const { lengthM, spanM } = drawnSize(chooseModels(models, need, catalog)[0]!, need, catalog)!; return [lengthM, spanM] }
  assert.deepEqual(size(shapes, { type: 'E190', kind: 'jet', category: 'A3' }), [36.2, 28.7])
  assert.deepEqual(size(shapes, { type: 'ZZ01', kind: 'jet', category: 'A5' }), [65, 62])
  assert.deepEqual(size([model('own', [use('ZZ01', 'exact')])], { type: 'ZZ01', kind: 'jet', category: 'A5' }), [40, 36])
  assert.deepEqual(size(shapes, { type: 'B738', kind: 'heli', category: 'A7' }), [40, 36], 'not a helicopter as long as an airliner')
  const { sizeM: _, ...unsized } = shape('narrowbody')
  assert.equal(drawnSize({ model: unsized, step: 'generic-size' }, { kind: 'jet' }, catalog), undefined)
})

test('any nose axis and unit comes to left, up and nose in metres, without mirroring', () => {
  const nose = { '+z': [0, 0, 1], '-z': [0, 0, -1], '+x': [1, 0, 0], '-x': [-1, 0, 0] } as const
  for (const [noseAxis, way] of Object.entries(nose) as [keyof typeof nose, readonly [number, number, number]][]) {
    const turn = (v: [number, number, number]) => fromFile({ noseAxis, metresPerUnit: 0.01 }, v).map((n) => n * 100 + 0)
    assert.deepEqual([turn([...way]), turn([0, 1, 0])], [[0, 0, 1], [0, 1, 0]], noseAxis)
    const [x, y, z] = [turn([1, 0, 0]), turn([0, 1, 0]), turn([0, 0, 1])] as [number[], number[], number[]]
    const determinant = x[0]! * (y[1]! * z[2]! - y[2]! * z[1]!) - y[0]! * (x[1]! * z[2]! - x[2]! * z[1]!) + z[0]! * (x[1]! * y[2]! - x[2]! * y[1]!)
    assert.equal(determinant, 1, `${noseAxis}: turned, not mirrored`)
  }
})

test('what a model takes the place of is the next best one for the same type, not a shape', () => {
  const [bundled, better, delta, other] = [model('a321', [use('A321', 'exact')]), model('better', [use('A321', 'exact')]), model('delta', [use('A321', 'exact', 'DAL')]), model('new-type', [use('ZZ01', 'exact')])]
  const heli = model('nice-heli', [use('generic:heli', 'scaled')]), all = [heli, better!, delta!, other!, bundled!, ...shapes]
  assert.deepEqual([better!, delta!, bundled!, other!, heli].map((one) => replacedBy(one, all, catalog)?.id), ['a321', 'better', undefined, undefined, 'heli'])
})
