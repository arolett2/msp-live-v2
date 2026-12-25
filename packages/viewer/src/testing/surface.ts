// What browser tests may see and do beyond the page's own controls: `window.viewerTest`.
//
// It exists only when the server says it runs in development mode: its first snapshot then carries `visualsVersion`. A
// normal server never sends that, whatever the address bar contains. It is safe even then: it can only read what this page already shows and
// move this page's own clock and camera. It holds no secret and calls no address except this server's /dev/clock.
//
// Values are plain JSON, so Playwright can return them. "Drawn" values are read back from Cesium's objects or from the
// matrix a model is drawn with, never from the plan that led to them. Screen positions are CSS px from the page's top
// left. A thing that is not there is absent; a list of things that are not there is empty.
import type { AircraftId, LayerSlot, LonLat, Ms, Vec3 } from '@msp-live/model'
import type { CameraPose, EndReason } from '../camera/pose.ts'
import type { ViewerSnapshot } from '../camera/session.ts'
import type { Placed } from '../scene/layers.ts'
import type { Rect } from '../scene/declutter.ts'
import type { Connection, LightingMode, ReplayState, UiState } from '../state/store.ts'

export interface Point { x: number; y: number }

// ---------------------------------------------------------------- time

export interface AdvanceOptions {
  frameMs?: number                     // default 1000/60; the step between frames on the held clock
  /** Also move the server's clock, through POST /dev/clock, in steps of `serverStepMs` (default 250, at most the shortest
   * poll interval), and wait after each step until the stream has reached the reply's `epoch` and `seq`. Default: true
   * when the server's clock can be moved. No wait while the stream is closed or the tab is hidden. */
  server?: boolean
  serverStepMs?: number
  /** Draw only every Nth frame, and always the last. The others do everything except the drawing itself, so positions,
   * the camera and samples are still exact. Default 1. */
  drawEvery?: number
}
export interface TestClock {
  readonly now: Ms                     // the shown clock: the replay's while one is open
  readonly serverNow: Ms
  readonly held: boolean
  /** Stop time and the browser's own frame loop, and the server's clock too when it can be moved: a 404 from /dev/clock
   * says it cannot. The page's time becomes the reply's `serverNow`. Frames then happen only in `advance`. A page whose
   * first snapshot has `clockHeld` starts like this. */
  hold(): Promise<void>
  release(): Promise<void>
  /** Only while held. Resolves after the last frame, with page timers up to then run. */
  advance(ms: number, options?: AdvanceOptions): Promise<void>
  /** The time used for the sun only; undefined goes back to the real one. */
  setSky(at: Ms | undefined): void
}

// ---------------------------------------------------------------- one aircraft as drawn

export interface DrawnIcon {
  glyph: 'jet' | 'light' | 'heli' | 'vehicle'
  sizePx: number                       // length of the drawn shape, nose to tail
  opacity: number
  colour: string                       // '#rrggbb'
  noseDeg: number                      // where the nose points on screen: 0 up, 90 right
}
export interface DrawnModel {
  id: string                           // the model's folder
  file: 'near' | 'far'                 // 'far': its farFile
  lengthPx: number                     // nose to tail across the screen
  lengthM: number; spanM: number       // as scaled, without the 26 px minimum
  minimumScale: number                 // 1 unless enlarged to stay visible
  noseDeg: number                      // on screen, from its own matrix
  headingDeg: number; pitchDeg: number // in the world, from its own matrix
  originHeightM: number
  wheels: { at: Vec3; main: boolean; heightM: number }[] // above the field, from its own matrix
  outline?: { colour: string; widthPx: number }
  statusColour?: string                // absent when the model has no such material
  gearShown?: boolean                  // absent when it has no such part
  spin: { node: string; angleDeg: number }[]
}
export interface DrawnLabel { text: string; opacity: number; rect: Rect; colour: string }

export interface DrawnAircraft {
  aircraftId: AircraftId
  lat: number; lon: number
  wheelHeightM: number                 // lowest wheel, as motion has it; also for icons
  trackingHeightM: number              // what icons, labels and Follow use
  headingDeg: number
  groundSpeedKt: number
  onSurface: boolean
  ageS: number; fade: number
  distanceM: number                    // from the camera
  screen?: Point                       // absent behind the camera
  projectedNoseDeg?: number            // heading projected at this place, worked out apart from icon and model
  trueSizePx: number                   // what the real aircraft would cover
  icon?: DrawnIcon                     // absent when not drawn at all (opacity 0 counts as not drawn)
  model?: DrawnModel
  modelLoading?: string                // folder of a model on its way; `model` is then the old one, or absent
  label?: DrawnLabel
  trail?: { points: number; oldestMs: number; colour: string; faded: boolean } // oldestMs: age of its first point
  streak: boolean                      // the short surface trail
  stem: boolean
  ring?: { widthM: number; opacity: number }
  lights: ('left' | 'right' | 'tail' | 'beacon' | 'strobe' | 'landing')[] // lit in this frame
  touchdownDrawnAt?: Ms; rotationDrawnAt?: Ms
  estimated: boolean
}

// ---------------------------------------------------------------- camera

export interface CameraReport extends CameraPose {
  worldPosition: Vec3                  // Earth-fixed metres
  /** The moving point Follow or a shot is tied to. `offM` is its distance from that aircraft's drawn place. */
  origin?: { aircraftId: AircraftId; offM: number }
  pictureCentre: Point                 // the middle of the free area, where the view is aimed
  following?: AircraftId
  moving: boolean                      // an eased move between views is running
}
export interface FilmReport {
  camera: 'arrival' | 'takeoff' | 'tour'
  subject?: AircraftId
  shot: string                         // the active shot or beat
  cutting: boolean                     // in the 250 ms dip
  byHand?: true                        // the viewer looks around: the shots go on, and are not on screen
  startedAt: Ms
  shots: { name: string; branch?: string; at: Ms; distanceM?: number }[] // distance to the threshold at the cut
  ended?: { reason: EndReason; at: Ms; card?: string } // kept after the camera is gone, until the next one starts
}

// ---------------------------------------------------------------- every frame

export interface FrameSample {
  frame: number
  now: Ms; elapsedMs: number
  camera: CameraReport
  film?: { shot: string; cutting: boolean }
  aircraft: DrawnAircraft[]            // the ones asked for that are drawn or tracked in this frame
}
export interface TestFrames {
  /** Keep a sample of every frame from the next one on. Undefined `ids`: every aircraft. */
  record(ids?: AircraftId[]): void
  stop(): FrameSample[]
  /** For checks written inside page.evaluate, without keeping samples. Returns the way to stop. */
  each(fn: (sample: FrameSample) => void, ids?: AircraftId[]): () => void
}

// ---------------------------------------------------------------- the scene

export interface SceneReport {
  sunElevationDeg: number; night: number; lighting: LightingMode
  sunlight: { azimuthDeg: number; elevationDeg: number; warm: boolean; colour: string; intensity: number } // warm: the Tour's evening light. At night it is moonlight
  shadows: boolean; haze: boolean; grading: boolean
  smoothing: 'fxaa' | 'none'; renderScale: number // drawn px per CSS px over the screen's own ratio
  imagery?: { brightness: number; saturation: number; contrast: number; gamma: number } // of the photo; absent for a map without tiles
  glowOpacity?: number                 // of the runways in use; absent when there is no glow
  imageDetail: number                  // Cesium's screen-space error; larger is coarser
  depthPicking: boolean
  map: { id: string; tiles: { url: string; maxZoom: number; bounds?: number[] }[]; tilesPending: number; drawnSurface: boolean }
  airportLights: Record<'edge' | 'centre' | 'threshold' | 'approach' | 'running' | 'taxiway', { count: number; lit: number }>
}
/** Everything in the scene by kind, and who put it there. A layer that is gone must own nothing. A collection of lines,
 * icons or labels is one thing; collections that only hold others are not counted. */
export interface SceneInventory {
  bySlot: Record<LayerSlot, number>
  primitives: number; imageryLayers: number; postStages: number; entities: number
  eventListeners: number; pageElements: number
}
export interface Counters {
  frames: number
  fps: number                          // over the last second of real time; meaningless while held
  readBacks: number                    // reads from the graphics card since the page opened
  picks: number
  labelChanges: number                 // labels shown or hidden since the page opened
  atlasImages: number
  modelsInFull: number                 // drawn from a file of over 10,000 triangles in the last frame
  streamOpens: number; streamMessages: number
  errors: string[]                     // errors in a frame, which would otherwise only reach the console
}

// ---------------------------------------------------------------- the object

/** A ViewerSnapshot with its sets written as sorted lists. */
export type PlainSnapshot = Omit<ViewerSnapshot, 'ui'> & {
  ui: Omit<UiState, 'filters'> & { filters: { groups: UiState['filters']['groups']; types: string[]; families: string[]; unknown: boolean } }
}

export interface TestSurface {
  readonly page: 'viewer'
  /** Resolves when the first traffic, the map settings and the models list have been handled and one frame drawn. */
  readonly ready: Promise<void>
  /** Resolves when no tile, model, camera flight, seek or message is on its way. Rejects after 30 real seconds, naming
   * what is. Works while held. */
  settled(): Promise<void>

  readonly clock: TestClock
  readonly frames: TestFrames

  /** Everything tracked, shown or not. `drawn()` is the set with an icon or a model on. */
  ids(): AircraftId[]
  drawn(): AircraftId[]
  aircraft(id: AircraftId): DrawnAircraft | undefined

  camera(): CameraReport
  /** Straight there, no flight. Ends Follow. Missing fields stay. */
  setCamera(pose: Partial<CameraPose>): void
  /** Look at a point or an aircraft from a distance. */
  lookAt(target: { lon: number; lat: number; heightM?: number } | AircraftId, from: { headingDeg: number; pitchDeg: number; rangeM: number }): void

  film(): FilmReport | undefined
  /** The same record a camera session keeps. Two of these are equal when everything was put back. */
  snapshot(): PlainSnapshot
  connection(): Connection & { epoch?: string; seq?: number }
  replay(): Omit<ReplayState, 'index'> | undefined

  scene(): SceneReport
  counters(): Counters
  inventory(): SceneInventory
  /** What a layer has put on the ground or in the sky. Kinds are listed in docs/ARCHITECTURE-viewer.md. */
  placed(kind?: string): Placed[]
  labels(): (DrawnLabel & { key: string; kind: 'aircraft' | 'gate' | 'taxiway' | 'runway' | 'ring' | 'badge' })[]
  /** Replace a layer with one that draws nothing, or put the built-in one back. */
  setLayer(slot: LayerSlot, use: 'plain' | 'built-in'): void

  project(at: LonLat, heightM?: number): Point | undefined
  groundAt(point: Point): LonLat | undefined
  /** What a click here would select. Counts as a pick. */
  pick(point: Point): AircraftId | undefined
  freeArea(): Rect

  /** Make the page believe its tab is hidden or visible. Headless pages are never hidden by themselves. */
  setHidden(hidden: boolean): void
}

/** `/ground.html` and `/models.html` have only this much; the rest of what they do is in the page itself. */
export interface SmallTestSurface {
  readonly page: 'ground' | 'models'
  readonly ready: Promise<void>
  readonly clock: Pick<TestClock, 'serverNow' | 'held' | 'hold' | 'release' | 'advance'>
  setHidden(hidden: boolean): void
}

declare global {
  // `var` is how TypeScript declares a property of window.
  var viewerTest: TestSurface | SmallTestSurface | undefined
}
