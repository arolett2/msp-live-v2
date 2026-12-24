import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { AirportPack, LayerSlot } from '@msp-live/model'
import { FRAME_STEPS, LAYER_ORDER, createFrameLoop, createLayers, plainLayer } from '@msp-live/viewer'
import type { FrameInfo, FrameSteps, LayerFrame, SceneLayer, SceneStore } from '@msp-live/viewer'

const steps = (each: (step: string, frame: FrameInfo) => void): FrameSteps =>
  Object.fromEntries(FRAME_STEPS.filter((step) => step !== 'clock').map((step) => [step, (frame: FrameInfo) => each(step, frame)])) as FrameSteps

test('a frame reads both clocks once and runs its steps in order', () => {
  let shown = 1000, server = 50, reads = 0
  const seen: string[] = [], frames: FrameInfo[] = []
  const loop = createFrameLoop({ shown: () => { reads++; return shown }, server: () => server }, steps((step, frame) => { seen.push(step); if (step === 'motion') frames.push(frame) }))
  loop.run()
  assert.deepEqual(['clock', ...seen], [...FRAME_STEPS])
  shown += 500; server += 17
  loop.run()
  shown -= 100_000; server += 60_000   // a seek back; a computer that slept
  loop.run()
  assert.equal(reads, 3)
  assert.equal(loop.count, 3)
  assert.deepEqual(frames.map(({ elapsedMs, realElapsedMs }) => [elapsedMs, realElapsedMs]), [[0, 0], [500, 17], [0, 2000]])
})

test('a step that fails is said once, and the later steps still run', () => {
  const error = mock.method(console, 'error', () => {}), seen: string[] = []
  const loop = createFrameLoop({ shown: () => 0, server: () => 0 }, steps((step) => { seen.push(step); if (step === 'camera') throw new Error('made to fail') }))
  loop.run(); loop.run()
  error.mock.restore()
  assert.equal(error.mock.callCount(), 1)
  assert.match(String(error.mock.calls[0]!.arguments[0]), /camera/)
  assert.equal(seen.filter((step) => step === 'sample').length, 2)
})

// ---------------------------------------------------------------- layers

class Collection {
  items: unknown[] = []
  gone = false
  add(item: unknown, index = this.items.length): void { this.items.splice(index, 0, item) }
  remove(item: Collection): void { this.items = this.items.filter((one) => one !== item); item.gone = true }
}
const newScene = () => ({ primitives: new Collection(), groundPrimitives: new Collection(), light: 'day', name() { return this.light } })
type Drawn = ReturnType<typeof newScene>
const layer = (slot: LayerSlot, id: string, log: string[], create: (scene: Drawn) => void = () => {}): SceneLayer => ({
  slot, id,
  create(scene) { create(scene as unknown as Drawn); return { update() { log.push(`${slot} ${id}`) }, dispose() { log.push(`${id} gone`) } } },
})
const open = (scene: Drawn, layers: SceneLayer[]) => createLayers(scene as unknown as Parameters<typeof createLayers>[0], {} as SceneStore, {} as AirportPack, layers)
const FRAME: LayerFrame = { now: 0, elapsedMs: 0, realNow: 0, realElapsedMs: 0, night: 0 }

test('layers are updated and drawn in their order, also after one is replaced', () => {
  const scene = newScene(), log: string[] = [], mine = (what: string) => (own: Drawn) => own.primitives.add(what)
  const set = open(scene, [layer('labels', 'l', log, mine('l')), layer('aircraft', 'a', log, mine('a'))])
  set.update(FRAME)
  assert.deepEqual(log, ['aircraft a', 'labels l'])
  const drawn = () => scene.primitives.items.flatMap((own) => (own as Collection).items)
  assert.deepEqual(drawn(), ['a', 'l'])
  const old = scene.primitives.items[LAYER_ORDER.indexOf('aircraft')] as Collection
  set.use(layer('aircraft', 'b', log, mine('b')))
  assert.deepEqual([drawn(), old.gone, set.current('aircraft').id, log.at(-1)], [['b', 'l'], true, 'b', 'a gone'])
  set.use(plainLayer('aircraft'))
  assert.deepEqual([drawn(), scene.primitives.items.length], [['l'], 6])
  set.dispose()
  assert.deepEqual([scene.primitives.items, scene.groundPrimitives.items], [[], []])
})

test('everything else of the scene is the real one, for reading and writing', () => {
  const scene = newScene()
  let name = ''
  open(scene, [layer('sky', 's', [], (own) => { own.light = 'evening'; name = own.name() })])
  assert.deepEqual([scene.light, name], ['evening', 'evening'])
})

test('a layer that fails to start leaves a plain one, and one that fails in a frame does not stop the others', () => {
  const scene = newScene(), log: string[] = [], set = open(scene, [layer('labels', 'l', log)])
  assert.throws(() => set.use(layer('sky', 'bad', log, () => { throw new Error('made to fail') })), /made to fail/)
  assert.deepEqual([set.current('sky').id, scene.primitives.items.length], ['plain', 6])
  set.use({ slot: 'ground', id: 'worse', create: () => ({ update() { throw new Error('in a frame') }, dispose() {} }) })
  assert.throws(() => set.update(FRAME), /in a frame/)
  assert.deepEqual(log, ['labels l'])
})
