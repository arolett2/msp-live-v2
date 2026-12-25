// The fixed interfaces of the build. SPEC.md explains them; this file is what the code must match.
// Rules for every type here:
//   - Times are UTC epoch milliseconds. Units are in the field name.
//   - A missing value is absent. It is never 0, '' or null. Zero is a real value.
//   - `aircraftId` is 'icao:a1b2c3', or 'local:<sourceId>:<id>' when there is no ICAO address.

export type Ms = number
export type AircraftId = `icao:${string}` | `local:${string}:${string}`
export type Direction = 'arrival' | 'departure'

export interface Place { iata?: string; icao?: string; name?: string; city?: string }

// ---------------------------------------------------------------- what sources deliver

export type Kind = 'positions' | 'schedule' | 'route' | 'weather' | 'bulletins' | 'links'

export type Method = 'adsb' | 'adsr' | 'mode-s' | 'mlat' | 'tisb' | 'other'

export interface PositionReport {
  aircraftId: AircraftId
  observedAt: Ms                       // when the aircraft was there, on the provider's clock
  lat: number; lon: number
  ground: 'ground' | 'air' | 'unknown' // 'unknown' never proves a landing or a lift-off
  altBaroFt?: number                   // pressure altitude, uncorrected
  altGeomHaeFt?: number                // above the WGS84 ellipsoid, not above sea level
  baroRateFpm?: number; geomRateFpm?: number
  groundSpeedKt?: number; trackDeg?: number; trueHeadingDeg?: number
  method?: Method
  callsign?: string; registration?: string; typeCode?: string; category?: string
  squawk?: string; description?: string; operator?: string
}

// One line of an airport's own flight listing.
export interface ScheduleRow {
  rowId: string
  direction: Direction
  airlineCode: string                  // the ticket code, 'DL'
  flightNumber: number
  airline?: string
  place: Place                         // the other airport
  scheduledAt: Ms; estimatedAt?: Ms
  gate?: string
  statusText?: string                  // the provider's words, shown as they are
  state: 'scheduled' | 'boarding' | 'departed' | 'landed' | 'at-gate' | 'cancelled' | 'diverted' | 'unknown'
}

export interface RouteInfo { callsign: string; airline?: string; origin?: Place; destination?: Place }

export interface WeatherReport {
  observedAt: Ms; qnhHpa?: number; rawText?: string
  wind?: Wind
  visibility?: { statuteMi: number; orMore?: boolean }
  clouds?: CloudLayer[]                // []: the report says there are none; absent: it says nothing about them
}
export interface Wind {
  fromDeg: number | 'variable'         // where it blows from, against true north; means nothing at 0 kt
  speedKt: number; gustKt?: number
}
export interface CloudLayer {
  cover: 'few' | 'scattered' | 'broken' | 'overcast' | 'obscured'
  baseFt?: number                      // above the airport's ground; for 'obscured' how far up one can see
}

export interface Bulletin {            // a recorded airport broadcast (D-ATIS)
  channel: 'arrival' | 'departure' | 'combined'
  code: string                         // the information letter
  issuedAt: Ms; updatedAt: Ms
  text: string
}

export interface ExternalLink {        // opened by the user; never fetched by the app
  id: string; label: string; detail?: string
  kind: 'audio' | 'page'
  url: string
  opensIn: 'popup' | 'tab'
}

export interface Batch {
  providerNow?: Ms                     // the provider's own clock when it made this reply
  readAt?: Ms                          // when the content was read, if it came from the plugin's cache
  positions?: PositionReport[]
  schedule?: ScheduleRow[]
  weather?: WeatherReport
  bulletins?: Bulletin[]
  links?: ExternalLink[]
  rejected?: { count: number; sample: string }
}

// ---------------------------------------------------------------- the source plugin contract

export interface Limits {
  minRequestGapMs: number              // between any two HTTP requests, retries and pages included
  maxConcurrent: number
  timeoutMs: number                    // per request
  perDay?: number                      // counted on disk, so a restart does not reset it
}

export interface Terms {
  attribution: string
  attributionUrl?: string
  use: 'any' | 'non-commercial' | 'personal' | 'unconfirmed'
  mayRecord: boolean
  mayRedistribute: boolean
}

// A boolean field named `partial` or `standby` sets what the source is unless the settings say otherwise (its `default`).
export type ConfigField =
  | { type: 'string' | 'url' | 'number' | 'boolean'; required?: boolean; default?: string | number | boolean }
  | { type: 'secret'; env: string; required?: boolean }

export type ConfigValues = Record<string, string | number | boolean | undefined>

export interface SourceContext {
  config: ConfigValues
  pack: AirportPack
  fetch: (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>
  signal: AbortSignal
  now: () => Ms
  log: (message: string) => void       // secrets and URLs are removed by the core
}

export interface SourceBase {
  interfaceVersion: 1
  id: string
  name: string
  provides: Kind[]
  simulated?: true
  limits: Limits
  terms: Terms
  config?: Record<string, ConfigField>
}

export interface PollSource extends SourceBase {
  mode: 'poll'
  intervalMs: number                   // while at least one viewer is open
  idleIntervalMs?: number              // while none is; absent means do not poll when idle
  staleAfterMs?: number                // the last good batch is not used after this
  poll(ctx: SourceContext): Promise<Batch>
}

// One question about one callsign. Throwing means "could not answer"; it is not the same as 'unknown'.
export interface LookupSource extends SourceBase {
  mode: 'lookup'
  provides: ['route']
  cache: { foundMs: number; unknownMs: number; errorMs: number }
  lookup(ctx: SourceContext, query: { callsign: string }): Promise<{ found: RouteInfo } | { unknown: true }>
}

export interface StreamSource extends SourceBase {
  mode: 'stream'
  stream(ctx: SourceContext, emit: (batch: Batch) => void): Promise<void>
}

export type Source = PollSource | LookupSource | StreamSource
export const defineSource = <S extends Source>(source: S): S => source

// ---------------------------------------------------------------- resolved facts

export type Basis = 'observed' | 'reported' | 'inferred'

export interface Fact<T> { value: T; basis: Basis; source: string; asOf: Ms }

export type UnknownReason =
  | 'pending' | 'not-found' | 'no-callsign' | 'not-applicable' | 'ambiguous'
  | 'stale' | 'source-down' | 'source-off' | 'historical' | 'simulated'

export type Resolved<T> =
  | ({ state: 'known' } & Fact<T>)
  | { state: 'unknown'; reason: UnknownReason; asOf?: Ms; candidates?: Fact<T>[] }

export type AircraftKind = 'jet' | 'light' | 'heli' | 'vehicle'
export type Role = 'arriving' | 'departing' | 'ground' | 'passing' | 'vehicle'
export type Phase =
  | 'vehicle' | 'takeoff-roll' | 'uncertain' | 'climbing' | 'descending' | 'level'
  | 'on-runway' | 'taxiing' | 'stopped'

export interface AcceptedPosition {
  observedAt: Ms                       // on the server's clock
  receivedAt: Ms                       // receivedAt - observedAt is the lag the motion code needs
  movedAt: Ms                          // last time the position itself changed
  source: string; method: Method; methodDetail?: string
  lat: number; lon: number
  ground: 'ground' | 'air' | 'unknown'
  altBaroFt?: number; altGeomHaeFt?: number
  altCorrectedFt?: number              // altBaroFt corrected for the day's pressure, for display only
  groundSpeedKt?: number; trackDeg?: number; trueHeadingDeg?: number
  verticalRateFpm?: number
}

export interface RunwayFact {
  name: string
  relation: 'landed' | 'on' | 'rolling' | 'aligned' | 'likely' // only 'likely' is a guess
}

export interface TakeoffState {
  phase: 'none' | 'lineup' | 'roll' | 'airborne' | 'climb' | 'rejected'
  runway?: string
  why: string
  rollStartedAt?: Ms
  liftoff?: { notBefore: Ms; notAfter: Ms; groundSpeedKt: number } // between two reports, never exact
}

export interface RouteFact {
  shows: 'route' | 'to-here' | 'from-here' // the last two replace a database route the aircraft disproves
  origin?: Place; destination?: Place
  airline?: string
  note?: 'scheduled' | 'best-effort' | 'likely-outdated' | 'overflight' | 'overruled'
}

export interface ScheduleFact {
  row: ScheduleRow
  matchedBy: 'track' | 'only' | 'class'
  behind: boolean                      // the aircraft is plainly past what the listing says
}

export interface Conflict {
  field: 'role' | 'route' | 'schedule' | 'identity' | 'position'
  code: 'path-against-schedule' | 'listed-both-ways' | 'route-disproved' | 'sources-disagree'
  sources: string[]
}

export interface Flight {
  aircraftId: AircraftId               // the key: stable across restarts, links, live and replay
  kind: AircraftKind
  position: AcceptedPosition
  held: boolean                        // its source is failing; last known position
  callsign?: Fact<string>; registration?: Fact<string>; typeCode?: Fact<string>; category?: Fact<string>
  squawk?: Fact<string>; description?: Fact<string>; operator?: Fact<string>
  role: Fact<Role>
  phase: Fact<Phase>
  goAround: boolean
  liftedOffHere: boolean; landedHere: boolean
  runway: Resolved<RunwayFact>
  takeoff?: TakeoffState               // absent beyond 6 nm
  route: Resolved<RouteFact>
  schedule: Resolved<ScheduleFact>
  gate: Resolved<string>
  conflicts: Conflict[]
}

// ---------------------------------------------------------------- API v1

export interface Envelope {
  apiVersion: 1
  airport: string
  mode: 'live' | 'simulated'
  scenario?: string
  serverNow: Ms
}

export interface SourceHealth {
  id: string; name: string; provides: Kind[]
  state: 'ok' | 'failing' | 'resting' | 'standby' | 'off' | 'starting'
  lastOkAt?: Ms; retryAt?: Ms
  dataAt?: Ms                          // age of the content, which can be older than lastOkAt
  consecutiveFailures: number
  lastError?: 'timeout' | 'rate-limited' | 'http-error' | 'bad-payload' | 'network' | 'plugin-error'
  requestsToday: number; dailyLimit?: number
  clockSuspect: boolean
  rejectedRows?: { count: number; at: Ms; sample: string }
  attribution: string; attributionUrl?: string
}

export interface RunwayInUse { name: string; lastEvidenceAt: Ms; basis: 'inferred' }
export type Counts = Record<Role, number>

export interface LiveState {
  counts: Counts                       // before any viewer filter
  runwaysInUse: RunwayInUse[]
  positions: { ok: boolean; lastOkAt?: Ms; retryAt?: Ms } // all position sources taken together
  sources: SourceHealth[]
  visualsVersion?: string              // in every snapshot in development mode, else never; changes when a file in visuals/ does
  clockHeld?: true                     // in a snapshot only: the server's clock stands still (POST /dev/clock), so the page's must
}

export interface FlightsReply extends Envelope, LiveState { epoch: string; seq: number; flights: Flight[] }

export type StreamMessage =
  | ({ type: 'snapshot' } & FlightsReply)
  // An upserted flight replaces the whole previous object, so a withdrawn field disappears.
  | ({ type: 'delta'; epoch: string; seq: number; upsert: Flight[]; remove: AircraftId[] } & Envelope & Partial<LiveState>)
  | ({ type: 'heartbeat'; epoch: string; seq: number } & Envelope & Pick<LiveState, 'positions' | 'sources'>)

export interface FlightDetail extends Envelope { flight: Flight; track: { t: Ms; lat: number; lon: number; altFt?: number }[] }

export interface AirportReply extends Envelope { pack: AirportPack; map: MapSetup }

export interface AirportInfoReply extends Envelope {
  weather: Resolved<WeatherReport>
  bulletins: Fact<Bulletin>[]          // only those that are still current
  bulletinsState: 'ok' | 'none-current' | 'source-down' | 'source-off'
  links: ExternalLink[]
}

export interface Movement {
  id: string                           // '<aircraftId>.<t>.<direction>[.s][.partial]'; survives a restart
  aircraftId: AircraftId
  direction: Direction
  partial: boolean                     // one side of a recording gap; never counted, never offered to a camera
  t: Ms                                // the confirming report
  notBefore: Ms                        // the report before it
  since: Ms; end: Ms                   // the continuous recording around it
  gapMs?: number
  callsign?: string; aliases: string[]; registration?: string; typeCode?: string
  runway?: string
  simulated: boolean
}

export interface HistoryIndex extends Envelope {
  enabled: boolean
  from?: Ms; to?: Ms
  frames: number; simulatedFrames: number
  // 10 minutes each; `aircraft`: the most in any one frame, vehicles included
  buckets: { t: Ms; arrivals: number; departures: number; aircraft?: number }[]
  lastPlayableArrival?: Movement; lastPlayableDeparture?: Movement
  movements3h: number
}

export interface HistoryFlights extends Envelope { enabled: boolean; flights: Movement[] }

export type RecordedStatus = Pick<Flight, 'role' | 'phase' | 'goAround' | 'liftedOffHere' | 'landedHere' | 'runway' | 'takeoff'>

// Compact on the wire. packages/model/history.ts turns a frame back into Flight[], so the viewer sees one shape.
export interface HistoryRange extends Envelope {
  from: Ms; to: Ms
  identities: { aircraftId: AircraftId; kind: AircraftKind; identity: Partial<Record<'callsign' | 'registration' | 'typeCode' | 'category' | 'squawk' | 'description' | 'operator', Fact<string>>> }[]
  statuses: RecordedStatus[]           // from the engine alone, never from a schedule
  sources: string[]
  frames: { t: Ms; simulated: boolean; runwaysInUse: string[]; rows: HistoryRow[] }[]
}
export type HistoryRow = [
  identityIndex: number, statusIndex: number, sourceIndex: number, observedAgoMs: number,
  latE5: number, lonE5: number, ground: 0 | 1 | 2 /* air, ground, unknown */,
  altBaroFt: number | null, altGeomHaeFt: number | null, groundSpeedKt: number | null, trackDeg: number | null,
  trueHeadingDeg: number | null, verticalRateFpm: number | null, method: Method, lagMs: number, movedAgoMs: number,
]

export interface SourcesReply extends Envelope { sources: SourceHealth[] }

// Bodies of the development-mode POSTs. The reply is an Envelope; that of /dev/clock is a DevClockReply.
export interface DevScenarioRequest { scenario: string }
export interface DevOutageRequest { source?: string /* absent: all */; failing: boolean; retryInMs?: number }
// Only on a server whose clock can be moved, whatever its traffic; else 404. `hold: true` stops the server's clock except
// for `advanceMs`; false lets it run on; absent: as it was.
export interface DevClockRequest { advanceMs: number; hold?: boolean }
// Sent after the time has passed: `seq` is the last message sent to the streams by then, so a client knows what to wait for.
export interface DevClockReply extends Envelope { epoch: string; seq: number }

export interface ApiError { error: { code: 'bad-request' | 'forbidden' | 'not-found' | 'too-large' | 'method' | 'internal'; message: string } }

// ---------------------------------------------------------------- the airport pack

export type LonLat = [lon: number, lat: number]

export interface RunwayEnd {
  name: string                         // '30L'
  runway: string                       // '12R/30L'
  threshold: LonLat
  trueBearingDeg: number
  lengthM: number                      // to the opposite threshold
}

export interface AirportPack {
  packVersion: 1
  id: string                           // 'kmsp'
  appName: string                      // 'MSP Live v2'
  icao: string; iata?: string; name: string; shortName: string
  center: { lat: number; lon: number }
  elevationMslFt: number               // for barometric altitude and the classifier
  ellipsoidHeightM: number             // for geometric altitude
  timeZone: string                     // IANA
  range: { feedNm: number; historyNm: number; historyMaxAltFt: number }
  quietHours: { from: string; to: string } // local 'HH:MM'
  runwayEnds: RunwayEnd[]
  geometry: {
    runways: { ref: string; widthM: number; coords: LonLat[] }[]
    taxiways: { ref?: string; coords: LonLat[] }[]
    gates: { ref: string; at: LonLat }[]
    terminals: { name: string; coords: LonLat[] }[]
  }
  surfaceBounds: { west: number; south: number; east: number; north: number }
  groundChart: { frameM: [x: number, y: number, width: number, height: number]; runwayLabels: { name: string; xM: number; yM: number }[] }
  nearbyFields: { id: string; lat: number; lon: number; elevationFt: number; scored: boolean }[]
  classifier: ClassifierProfile
  views: { name: string; target: LonLat; headingDeg: number; pitchDeg: number; rangeM: number }[]
  tour: { terminal: { name: string; at: LonLat }; defaultRunway: string }
  simulator: { arrivalRunways: string[]; departureRunways: string[]; defaultRunway: string; taxiPaths: LonLat[][] }
  links: ExternalLink[]                // only ones whose terms are confirmed
  defaultMap: string                   // id of a folder in visuals/map/
  licences: { file: string; origin: string; licence: string; url?: string }[]
}

// The numbers in classify.js that were tuned on one airport. Names follow the old constants.
export interface ClassifierProfile {
  rangeNm: number; farNm: number; behindNm: number; fitLow: number; fitHigh: number
  climbTable: [nm: number, slowestFt: number, typicalFt: number, fastestFt: number][]
  bands: Record<'arrMin' | 'arrMax' | 'lvlMax' | 'lvlAny' | 'depMax', Line> & { depMin: Line & { fromNm: number; capFt: number } }
}
export interface Line { baseFt: number; ftPerNm: number } // height above the field = baseFt + ftPerNm * distance

// ---------------------------------------------------------------- visuals: visuals/<kind>/<id>/, or plugins/visuals/<kind>/<id>/

// Shared by every kind. This build has two; others can be added to VisualKind later.
export type VisualKind = 'aircraft' | 'map'
export interface VisualItem { kind: VisualKind; id: string; name: string; credit: string; licence?: string /* required unless private */; sourceUrl?: string
  priority?: number                    // default 0; bundled items use -100, so a new one replaces them
}

// visuals/map/<id>/map.json. Everything that differs between, say, the public map and the owner's. Data only, no code.
export interface MapSetup extends VisualItem {
  kind: 'map'
  mapVersion: 1
  // Drawn in order, the last on top; empty: plain ground. The address has {z}, {x} and {y} in it, or for a server that is
  // asked for an area {westProjected}, {southProjected}, {eastProjected} and {northProjected} (web Mercator, metres).
  // `bounds` is west, south, east, north in degrees: outside it nothing is asked for. Absent: the whole world, as
  // the first entry must.
  tiles: { url: string; maxZoom: number; bounds?: [number, number, number, number] }[]
  drawnSurface: 'always' | 'never' | { belowM: number } // runways, taxiways, terminals drawn from the pack
  creditUrl?: string                   // `credit` (from VisualItem) is shown on the page and links here
  use: 'open' | 'personal-noncommercial' | 'unconfirmed' // only 'open' may be in the public visuals/ folder
}

// One replaceable part of the 3D scene. Internal to the viewer; `Scene` is Cesium's.
export type LayerSlot = 'ground' | 'sky' | 'airport-lights' | 'aircraft' | 'trails' | 'labels'
export interface VisualLayer<Scene, Store> {
  slot: LayerSlot
  id: string
  create(scene: Scene, store: Store, pack: AirportPack): {
    // `now` and `elapsedMs` follow the shown clock, which stands still in a paused replay and runs at 60x in a fast one:
    // for trails and ages. The `real` pair always runs at normal speed: for fades, pulses, blinking and turning parts.
    update(frame: { now: Ms; elapsedMs: number; realNow: Ms; realElapsedMs: number; night: number }): void
    dispose(): void                    // leaves nothing behind in the scene
  }
}

// visuals/aircraft/<id>/model.json beside a .glb
//
// Two coordinate frames. `noseAxis` and `metresPerUnit` turn the file's own coordinates into the aircraft frame:
// metres, +x left wing, +y up, +z nose. `wheels` and `lights` are always written in the aircraft frame, whatever the
// file uses. The app then moves the model up or down so that its lowest wheel point is at ground level.
// `spinParts.axis` is in the named node's own space.

export type Vec3 = [x: number, y: number, z: number]

// Only the first block is needed. `npm run model:add` measures the file and writes a first version of the rest.
export interface AircraftModel extends VisualItem {
  kind: 'aircraft'
  modelVersion: 1
  file: string                         // 'model.glb'
  draws: ModelUse[]                    // what it is used for

  noseAxis?: '+z' | '-z' | '+x' | '-x' // default '+z', with +y up, as the glTF standard says
  metresPerUnit?: number               // default 1
  sizeM?: { length: number; span: number } // default: the catalog's size for the type
  farFile?: string                     // a simpler version for when it is not close
  wheels?: { at: Vec3; main: boolean }[] // points that touch the ground
  lights?: Partial<Record<'leftWing' | 'rightWing' | 'tail' | 'beacon' | 'landing', Vec3>>
  statusPart?: string                  // material shown in the status colour; default 'status', else outline only
  gearPart?: string                    // node hidden in cruise; default 'gear', else always shown
  spinParts?: { node: string; axis: Vec3; turnsPerSecond: number }[]
  catalog?: CatalogType                // only for a type the app does not know yet
}
export interface ModelUse {
  type: string                         // ICAO type, 'A321'; or a generic shape, 'generic:narrowbody'
  fit: 'exact' | 'scaled'              // 'scaled': a similar aircraft stretched to this type's size
  airline?: string                     // ICAO airline prefix, 'DAL', for a model in that airline's colours
}
export interface CatalogType {
  type: string; name: string; family: string
  generic: string                      // the shape to use when nothing better loads: 'narrowbody', 'heli', ...
  engines: number; layout: 'wing' | 'rear' | 'tail3' | 'prop' | 'nose' | 'rotor'
  lengthM: number; spanM: number
}
export interface VisualsReply extends Envelope {
  // `baseUrl` holds a hash of the folder's files, so a changed model has a new address and no cache can hide it.
  aircraft: (AircraftModel & { baseUrl: string; origin: 'public' | 'private'; triangles: number })[] // best match first
  maps: (MapSetup & { origin: 'public' | 'private'; inUse: boolean })[]
  problems: { kind: string; id: string; severity: 'error' | 'warning'; message: string }[] // 'error': skipped; never fatal
}

// ---------------------------------------------------------------- the flight engine (no network, disk, clock or screen)

export interface EngineInput { report: AcceptedPosition; aircraftId: AircraftId; identity: Omit<PositionReport, 'aircraftId' | 'observedAt' | 'lat' | 'lon' | 'ground'> }

export interface Engine {
  accept(input: EngineInput): void     // reports for one aircraft arrive in observedAt order
  tick(now: Ms): void                  // expiry of evidence; never creates a new fact about an aircraft
  remove(id: AircraftId): void
  status(id: AircraftId): RecordedStatus | undefined
  // The runway it points at in the air within 25 nm, whatever its role; undefined on the ground. No part of its status,
  // so it is not recorded: it is for an aircraft that only a flight listing calls arriving.
  runwayToward(id: AircraftId): Fact<RunwayFact> | undefined
  runwaysInUse(now: Ms): RunwayInUse[]
  takeMovements(): Movement[]          // new or extended since the last call
  save(): EngineCheckpoint
}
export interface EngineCheckpoint { engineVersion: string; packId: string; at: Ms; state: unknown /* plain JSON */ }
// `simulated` marks the movements, whose ids then end in '.s'.
export type CreateEngine = (pack: AirportPack, from?: EngineCheckpoint, options?: { simulated?: boolean }) => Engine

export interface Clock { now(): Ms; setTimer(fn: () => void, delayMs: number): () => void }

// ---------------------------------------------------------------- configuration (config.json; environment variables override)

export interface Config {
  airport: string                      // 'kmsp'
  server: { port: number; bind: string; allowedHosts: string[] }
  sources: Record<string, { enabled?: boolean; standby?: boolean; partial?: boolean } & ConfigValues>
  priority: Partial<Record<Kind, string[]>>
  history: { enabled: boolean; dir: string; maxMb: number; recordWhenIdle: boolean }
  map?: string                         // id of a map folder; default: the pack's defaultMap
  merge?: { switchAfterMs?: number; preferAfterMs?: number; jumpExcessM?: number; removeAfterMs?: number; holdMaxMs?: number }
}
