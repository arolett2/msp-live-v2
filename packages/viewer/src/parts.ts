// What main.ts has made and hands to the parts of the page. A `start<Name>(parts)` asks for the ones it needs with Pick.
import type { CesiumWidget } from 'cesium'
import type { Ms } from '@msp-live/model'
import type { Motion } from '@msp-live/motion'
import type { Api } from './api.ts'
import type { Rect } from './scene/declutter.ts'
import type { FrameInfo, FrameLoop } from './scene/frame.ts'
import type { LayerSet } from './scene/layers.ts'
import type { CesiumPrivate } from './scene/private.ts'
import type { ReplayClock, ServerClock } from './state/clock.ts'
import type { SceneStore, Store } from './state/store.ts'

export interface Parts {
  api: Api
  store: Store
  clock: ServerClock                   // for every timer, and for what goes on during a replay
  replayClock: ReplayClock
  shown: { now(): Ms }                 // the clock of what is on screen: the replay's while one is open. For ages
  widget: CesiumWidget
  cesium: CesiumPrivate
  motion: Motion
  sceneStore: SceneStore
  layers: LayerSet
  frames: FrameLoop
  freeArea(): Rect                     // of the canvas, between the controls
  /** Things that may be on their way: each says what it still waits for, or undefined. `settled()` in tests asks them all. */
  waits: (() => string | undefined)[]
  /** Called at the end of each frame, after everything is in its place. */
  afterFrame: ((frame: FrameInfo) => void)[]
}
