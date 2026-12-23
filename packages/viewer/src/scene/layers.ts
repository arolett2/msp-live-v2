// The six replaceable parts of the scene.
import type { AircraftId, AirportPack, LayerSlot, LonLat, Ms, VisualLayer } from '@msp-live/model'
import type { Scene } from 'cesium'
import { notBuilt } from '@msp-live/model'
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

/** The built-in layers can also report on themselves. A replacement need not. */
export interface Reporting { placed?(): Placed[]; report?(id: AircraftId): unknown }

export interface LayerSet {
  /** Dispose of the layer in this slot and create the new one. */
  use(layer: SceneLayer): void
  current(slot: LayerSlot): SceneLayer
  instance(slot: LayerSlot): ReturnType<SceneLayer['create']> & Reporting
  update(frame: LayerFrame): void
  dispose(): void
}
export function createLayers(scene: Scene, store: SceneStore, pack: AirportPack, layers: readonly SceneLayer[]): LayerSet { return notBuilt('createLayers') }

/** A layer that draws nothing, for any slot. */
export function plainLayer(slot: LayerSlot): SceneLayer {
  return { slot, id: 'plain', create: () => ({ update() {}, dispose() {} }) }
}
