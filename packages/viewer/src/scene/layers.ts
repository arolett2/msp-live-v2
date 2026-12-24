// The six replaceable parts of the scene.
import type { AircraftId, AirportPack, LayerSlot, LonLat, Ms, VisualLayer } from '@msp-live/model'
import type { PrimitiveCollection, Scene } from 'cesium'
import type { SceneStore } from '../state/store.ts'

export type SceneLayer = VisualLayer<Scene, SceneStore>

/** Update order. Labels come last because they need what the aircraft layer drew. */
export const LAYER_ORDER: readonly LayerSlot[] = ['ground', 'sky', 'airport-lights', 'aircraft', 'trails', 'labels']

/** `now` and `elapsedMs` from the shown clock, `realNow` and `realElapsedMs` from the live one. See FrameInfo. */
export interface LayerFrame { now: Ms; elapsedMs: number; realNow: Ms; realElapsedMs: number; night: number }

/** Anything pickable carries this as its Cesium `id`. */
export interface PickId { aircraftId: AircraftId }

/** Something a layer has put at a place, for tests: read back from the objects drawn, not from the plan. */
export interface Placed { kind: string; name: string; at: LonLat[]; heightM: number; shown: boolean }

/** The built-in layers can also report on themselves. A replacement need not. `report` gives the parts of a DrawnAircraft
 * (testing/surface.ts) that this layer draws, read back from what is drawn, with places on the canvas in CSS px. */
export interface Reporting { placed?(): Placed[]; report?(id: AircraftId): unknown }

export interface LayerSet {
  /** Dispose of the layer in this slot and create the new one. */
  use(layer: SceneLayer): void
  current(slot: LayerSlot): SceneLayer
  instance(slot: LayerSlot): ReturnType<SceneLayer['create']> & Reporting
  update(frame: LayerFrame): void
  dispose(): void
}

interface Slot { layer: SceneLayer; instance: ReturnType<SceneLayer['create']> & Reporting; remove(): void }

/** A layer sees the real scene, except that `primitives` and `groundPrimitives` are its own: always at its place in the
 * drawing order, and taken away with all that is in them when the layer goes. A slot without a layer gets a plain one. */
export function createLayers(scene: Scene, store: SceneStore, pack: AirportPack, layers: readonly SceneLayer[]): LayerSet {
  const slots = new Map<LayerSlot, Slot>()

  function make(layer: SceneLayer): void {
    const index = LAYER_ORDER.indexOf(layer.slot)
    const own = { primitives: collectionAt(scene.primitives, index), groundPrimitives: collectionAt(scene.groundPrimitives, index) }
    const remove = (): void => { scene.primitives.remove(own.primitives); scene.groundPrimitives.remove(own.groundPrimitives) }
    try { slots.set(layer.slot, { layer, instance: layer.create(withOwn(scene, own), store, pack), remove }) } catch (error) { remove(); throw error }
  }
  function drop(slot: LayerSlot): void {
    const old = slots.get(slot)
    slots.delete(slot)
    try { old?.instance.dispose() } finally { old?.remove() }
  }
  function use(layer: SceneLayer): void {
    drop(layer.slot)
    try { make(layer) } catch (error) { make(plainLayer(layer.slot)); throw error }
  }
  for (const slot of LAYER_ORDER) make(layers.find((layer) => layer.slot === slot) ?? plainLayer(slot))
  return {
    use,
    current: (slot) => slots.get(slot)!.layer,
    instance: (slot) => slots.get(slot)!.instance,
    update(frame) {
      const errors: unknown[] = []     // one bad layer does not stop the others
      for (const slot of LAYER_ORDER) try { slots.get(slot)!.instance.update(frame) } catch (error) { errors.push(error) }
      if (errors.length > 0) throw errors[0]
    },
    dispose() { for (const slot of [...LAYER_ORDER].reverse()) drop(slot) },
  }
}

// The class is taken from the scene's own collection: this file must load in Node, without Cesium.
function collectionAt(all: PrimitiveCollection, index: number): PrimitiveCollection {
  const own = new (all.constructor as typeof PrimitiveCollection)()
  all.add(own, index)
  return own
}

function withOwn(scene: Scene, own: Pick<Scene, 'primitives' | 'groundPrimitives'>): Scene {
  return new Proxy(scene, {
    get: (target, key) => (key in own ? own[key as keyof typeof own] : Reflect.get(target, key, target) as unknown),
  })
}

/** A layer that draws nothing, for any slot. */
export function plainLayer(slot: LayerSlot): SceneLayer {
  return { slot, id: 'plain', create: () => ({ update() {}, dispose() {} }) }
}
