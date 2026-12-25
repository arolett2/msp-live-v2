// All state the pages share. Drawing objects are never kept here; they can be rebuilt from it at any time.
//
// Live and replayed traffic have the same shape. Both are kept; `shown` is one of them. Nothing outside the replay
// controller and the badges needs to know which.
import type {
  AircraftId, AirportPack, AirportInfoReply, Counts, Flight, FlightDetail, HistoryIndex, LivePicture, MapSetup, Movement, Ms,
  RunwayInUse, StreamMessage, VisualsReply,
} from '@msp-live/model'
import { applyStreamMessage } from '@msp-live/model'
import type { Catalog } from '@msp-live/engine/shared'
import type { DrawnPose } from '@msp-live/motion'
import type { Simulation } from '../api.ts'
import { START_FILTERS } from './filters.ts'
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
export type SortOrder = 'group' | 'landing' | 'largest' | 'smallest'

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

const START_UI: UiState = {
  following: false, filters: START_FILTERS, layers: { labels: true, trails: true, stems: true, surface: true }, lighting: 'auto',
  search: '', sort: 'group', groundOnly: true, panelSmall: false, hudHidden: false, openGroups: [],
}
/** What `on` calls a change of each part. 'info' is all that is asked for apart from the stream. */
const TOPIC: Record<Exclude<keyof StoreState, 'pack' | 'map'>, Topic> = {
  live: 'traffic', replayed: 'traffic', connection: 'connection', ui: 'ui', replay: 'replay', film: 'film',
  visuals: 'visuals', catalog: 'visuals', info: 'info', history: 'info', detail: 'info',
}

// The same object when nothing differs, so that nobody is told. Undefined takes away what may be absent; what is in
// `always` may not.
function changed<T extends object>(from: T, change: { [K in keyof T]?: T[K] | undefined }, always: object): T {
  const next = { ...from }
  let differs = false
  for (const key of Object.keys(change) as (keyof T)[]) {
    const value = change[key]
    if (Object.is(value, from[key])) continue
    if (value !== undefined) next[key] = value as T[keyof T]
    else if (key in always) throw new Error(`${String(key)} cannot be taken away`)
    else delete next[key]
    differs = true
  }
  return differs ? next : from
}

export function createStore(pack: AirportPack, map: MapSetup, catalog: Catalog): Store {
  const start: StoreState = { pack, map, catalog, connection: { state: 'connecting' }, ui: START_UI }
  let state = start, picture: LivePicture | undefined, telling = false
  const listeners = new Map<Topic, Set<() => void>>(), due = new Set<Topic>()

  // A listener may change the store. What that causes is told after the others have heard of the first change. One that
  // throws does not keep the others from hearing of it.
  function change(parts: Parameters<Store['set']>[0] & Partial<Pick<StoreState, 'ui' | 'live'>>): void {
    const before = state
    state = changed(state, parts, start)
    for (const key of Object.keys(TOPIC) as (keyof typeof TOPIC)[]) if (state[key] !== before[key]) due.add(TOPIC[key])
    if (telling) return
    telling = true
    const errors: unknown[] = []
    for (const topic of due) {         // a Set goes on to what is added while it is walked through
      due.delete(topic)
      for (const fn of [...listeners.get(topic) ?? []]) try { fn() } catch (error) { errors.push(error) }
    }
    telling = false
    if (errors.length > 0) throw errors.length === 1 ? errors[0] : new AggregateError(errors, `${errors.length} listeners failed`)
  }
  return {
    get state() { return state },
    get shown() { return state.replay ? state.replayed : state.live },
    applyStream(message) {
      const { picture: next, needSnapshot } = applyStreamMessage(picture, message)
      if (next && next !== picture) {
        picture = next
        const { epoch, seq, scenario, positions, sources, flights, counts, runwaysInUse } = next
        change({ live: {
          kind: 'live', simulated: next.mode === 'simulated', at: next.serverNow, flights, counts, runwaysInUse, epoch, seq, positions, sources,
          ...(scenario === undefined ? {} : { scenario }),
        } })
      }
      return !needSnapshot
    },
    setUi(part) { change({ ui: changed(state.ui, part, START_UI) }) },
    set: change,
    on(topic, fn) {
      const known = listeners.get(topic) ?? new Set()
      listeners.set(topic, known.add(fn))
      return () => { known.delete(fn) }
    },
  }
}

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
