// All state the pages share. Drawing objects are never kept here; they can be rebuilt from it at any time.
//
// Live and replayed traffic have the same shape. Both are kept; `shown` is one of them. Nothing outside the replay
// controller and the badges needs to know which.
import type {
  AircraftId, AirportPack, AirportInfoReply, Counts, Flight, FlightDetail, HistoryIndex, LivePicture, MapSetup, Movement, Ms,
  RunwayInUse, StreamMessage, VisualsReply,
} from '@msp-live/model'
import type { Catalog } from '@msp-live/engine/shared'
import type { DrawnPose } from '@msp-live/motion'
import type { Simulation } from '../api.ts'
import { notBuilt } from '@msp-live/model'
import type { Filters } from './filters.ts'
import type { TrailPoint } from './trails.ts'

export interface Traffic {
  readonly kind: 'live' | 'replay'
  readonly simulated: boolean
  readonly at: Ms                      // serverNow of the last message, or the replayed frame's time
  readonly flights: ReadonlyMap<AircraftId, Flight>
  readonly counts: Counts              // the server's own; a replay counts its recorded roles
  readonly runwaysInUse: readonly RunwayInUse[]
}

/** The live picture as the stream left it, with `at` = its serverNow. */
export interface LiveTraffic extends Traffic, Pick<LivePicture, 'epoch' | 'seq' | 'scenario' | 'positions' | 'sources'> { readonly kind: 'live' }

export interface Connection {
  readonly state: 'connecting' | 'open' | 'lost' | 'paused' // 'paused': the tab is hidden
  readonly lastMessageAt?: Ms
  readonly retryAt?: Ms
}

export type LightingMode = 'auto' | 'day' | 'night'
export interface LayerSwitches { readonly labels: boolean; readonly trails: boolean; readonly stems: boolean; readonly surface: boolean }
export type SortOrder = 'group' | 'largest' | 'smallest'

export interface UiState {
  readonly selected?: AircraftId
  readonly hovered?: AircraftId
  readonly following: false | 'normal' | 'close'
  readonly filters: Filters
  readonly layers: LayerSwitches
  readonly lighting: LightingMode
  readonly search: string
  readonly sort: SortOrder
  readonly groundOnly: boolean
  readonly panelSmall: boolean         // the details panel is a one-line chip
  readonly hudHidden: boolean
  readonly popover?: string            // the open block: 'filters', 'credits', 'offer', ...
  readonly openGroups: readonly string[] // the rail's opened groups when wide
  readonly activeView?: string
}

export interface ReplayState {
  readonly simulation?: Simulation    // absent: recorded traffic
  readonly from: Ms; readonly to: Ms
  readonly at: Ms
  readonly rate: number
  readonly playing: boolean
  readonly atEnd: boolean
  readonly loading: boolean
  readonly flight?: Movement           // a clip of one recorded flight
  readonly index: HistoryIndex
}

/** What a camera has on screen. Layers use it to clear the frame; tests read it. */
export interface FilmState {
  readonly camera: 'arrival' | 'takeoff' | 'tour'
  readonly subject?: AircraftId
  readonly shot: string                // the current shot or tour beat
  readonly close: boolean              // hide other icons, rings, centrelines and runway glow
}

export interface StoreState {
  readonly pack: AirportPack
  readonly map: MapSetup
  readonly visuals?: VisualsReply
  readonly catalog: Catalog            // built in, plus the types that models introduce
  readonly info?: AirportInfoReply
  readonly history?: HistoryIndex      // live recording's index, for offers
  readonly connection: Connection
  readonly live?: LiveTraffic          // absent until the first snapshot
  readonly replayed?: Traffic
  readonly replay?: ReplayState        // present exactly while a replay is open
  readonly detail?: FlightDetail       // of the selected aircraft
  readonly film?: FilmState
  readonly ui: UiState
}

export type Topic = 'traffic' | 'connection' | 'ui' | 'replay' | 'film' | 'visuals' | 'info'

export interface Store {
  readonly state: StoreState
  /** The traffic on screen: replayed while a replay is open, else live. */
  readonly shown: Traffic | undefined
  /** Through applyStreamMessage. False: reconnect for a new snapshot; what is shown stays. */
  applyStream(message: StreamMessage): boolean
  setUi(change: { [K in keyof UiState]?: UiState[K] | undefined }): void
  set(change: { [K in Exclude<keyof StoreState, 'pack' | 'map' | 'ui' | 'live'>]?: StoreState[K] | undefined }): void
  /** Called once per topic after the change that caused it, before the next frame. */
  on(topic: Topic, fn: () => void): () => void
}
export function createStore(pack: AirportPack, map: MapSetup, catalog: Catalog): Store { return notBuilt('createStore') }

/** Where the aircraft layer drew something, for the labels layer. */
export interface Footprint { halfWidthPx: number; topPx: number }

/** What scene layers may read. Everything here was computed earlier in the same frame. */
export interface SceneStore {
  readonly state: StoreState
  readonly shown: Traffic | undefined
  readonly drawn: ReadonlyMap<AircraftId, DrawnPose>
  readonly trails: ReadonlyMap<AircraftId, readonly TrailPoint[]>
  isShown(id: AircraftId): boolean     // filters and selection
  readonly footprints: Map<AircraftId, Footprint> // the aircraft layer writes, the labels layer reads
  readonly coveredByPanels: readonly { x: number; y: number; width: number; height: number }[] // CSS px
  readonly reducedMotion: boolean
}
