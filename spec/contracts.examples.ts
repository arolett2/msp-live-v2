// Real cases from the old app, written in the new types. If one cannot be expressed, the types are wrong.
import { defineSource } from './contracts.ts'
import type { Flight, ScheduleRow, LookupSource, PollSource, StreamSource, StreamMessage, Movement, Batch, AircraftModel, MapSetup, CreateEngine, AirportPack, ConfigField, DevClockReply, DevClockRequest, Engine, FlightsReply, HistoryIndex, VisualLayer, VisualsReply, WeatherReport } from './contracts.ts'

const T = Date.parse('2026-12-12T16:13:13.503Z')
const obs = <V>(value: V, source = 'adsb-fi', asOf = T) => ({ value, basis: 'observed' as const, source, asOf })
const rep = <V>(value: V, source = 'adsb-fi', asOf = T) => ({ value, basis: 'reported' as const, source, asOf })
const boardReadAt = Date.parse('2026-12-12T16:11:25.812Z')

const ordRow: ScheduleRow = {
  rowId: 'd-DL5282', direction: 'departure', airlineCode: 'DL', flightNumber: 5282,
  place: { iata: 'ORD', city: 'Chicago' }, scheduledAt: Date.parse('2026-12-12T16:00:00Z'),
  gate: 'T1A14', statusText: 'Boarding', state: 'boarding',
}

// EDV5282: climbing away while the listing still says Boarding.
export const airborneWhileBoarding: Flight = {
  aircraftId: 'icao:a38237', kind: 'jet', held: false,
  position: { observedAt: T, receivedAt: T + 1500, movedAt: T, source: 'adsb-fi', method: 'adsb', lat: 44.95, lon: -93.4,
    ground: 'air', altBaroFt: 9400, groundSpeedKt: 259, trackDeg: 300, verticalRateFpm: 3421 },
  callsign: rep('EDV5282'),
  role: rep('departing', 'msp-board', boardReadAt),
  phase: obs('climbing'),
  goAround: false, liftedOffHere: false, landedHere: false,
  runway: { state: 'unknown', reason: 'not-applicable' },
  route: { state: 'known', ...rep({ shows: 'route' as const, origin: { iata: 'MSP' }, destination: { iata: 'ORD' }, note: 'scheduled' as const }, 'msp-board', boardReadAt) },
  schedule: { state: 'known', ...rep({ row: ordRow, matchedBy: 'only' as const, behind: true }, 'msp-board', boardReadAt) },
  gate: { state: 'known', ...rep('T1A14', 'msp-board', boardReadAt) },
  conflicts: [],
}

// DAL100 on the ground with two believable rows: no gate is claimed, and both are visible to a reader.
const row = (rowId: string, direction: ScheduleRow['direction'], gate: string, state: ScheduleRow['state']): ScheduleRow =>
  ({ rowId, direction, airlineCode: 'DL', flightNumber: 100, place: { iata: 'SEA' }, scheduledAt: T, gate, state })
export const ambiguousGate: Flight = {
  ...airborneWhileBoarding, aircraftId: 'icao:a00100', callsign: rep('DAL100'),
  position: { ...airborneWhileBoarding.position, ground: 'ground', groundSpeedKt: 0 },
  role: obs('ground'), phase: obs('stopped'),
  route: { state: 'unknown', reason: 'ambiguous' },
  schedule: { state: 'unknown', reason: 'ambiguous', candidates: [
    rep({ row: row('a1', 'arrival', 'A1', 'landed'), matchedBy: 'only' as const, behind: false }, 'msp-board'),
    rep({ row: row('b2', 'departure', 'B2', 'boarding'), matchedBy: 'only' as const, behind: false }, 'msp-board') ] },
  gate: { state: 'unknown', reason: 'ambiguous', candidates: [rep('A1', 'msp-board'), rep('B2', 'msp-board')] },
}

// SCX251: the ground flag cleared at 119 kt, but it has not climbed. Still a take-off roll.
export const rollWithFlagCleared: Flight = {
  ...airborneWhileBoarding, aircraftId: 'icao:a7c251', callsign: rep('SCX251'),
  position: { ...airborneWhileBoarding.position, ground: 'air', altBaroFt: 975, groundSpeedKt: 119, verticalRateFpm: 0 },
  role: obs('departing'), phase: obs('takeoff-roll'),
  runway: { state: 'known', ...obs({ name: '17', relation: 'rolling' as const }) },
  takeoff: { phase: 'roll', runway: '17', why: 'aligned and accelerating', rollStartedAt: T - 20000 },
  route: { state: 'unknown', reason: 'pending' },
  schedule: { state: 'unknown', reason: 'source-off' }, gate: { state: 'unknown', reason: 'source-off' },
}

// SKW3686: one airframe and one callsign, two separate flights.
export const roundTrip: Movement[] = [
  { id: 'icao:a36ff7.1000.departure', aircraftId: 'icao:a36ff7', direction: 'departure', partial: false, t: 1000, notBefore: 900,
    since: 0, end: 5000, callsign: 'SKW3686', aliases: ['SKW3686'], registration: 'N320SY', typeCode: 'E75L', runway: '30L', simulated: false },
  { id: 'icao:a36ff7.9000.arrival', aircraftId: 'icao:a36ff7', direction: 'arrival', partial: false, t: 9000, notBefore: 8900,
    since: 7000, end: 9500, callsign: 'SKW3686', aliases: ['SKW3686'], registration: 'N320SY', typeCode: 'E75L', runway: '30R', simulated: false },
]

// One plugin of each mode.
const terms = { attribution: 'Example', use: 'any', mayRecord: true, mayRedistribute: true } as const
const limits = { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 3000 }
export const receiver: PollSource = defineSource({
  interfaceVersion: 1, id: 'readsb-local', name: 'My receiver', provides: ['positions'], mode: 'poll',
  limits, terms, intervalMs: 1000, idleIntervalMs: 10000, config: { url: { type: 'url', required: true } },
  async poll({ config, fetch }): Promise<Batch> {
    const d = await (await fetch(String(config.url))).json() as { now: number; aircraft: { hex: string; lat: number; lon: number; seen_pos: number }[] }
    return { providerNow: d.now * 1000, positions: d.aircraft.map((a) => ({
      aircraftId: `icao:${a.hex}` as const, observedAt: (d.now - a.seen_pos) * 1000, lat: a.lat, lon: a.lon, ground: 'unknown' as const })) }
  },
})
export const routes: LookupSource = defineSource({
  interfaceVersion: 1, id: 'adsbdb', name: 'adsbdb', provides: ['route'], mode: 'lookup',
  limits: { ...limits, maxConcurrent: 2, timeoutMs: 6000 }, terms: { ...terms, use: 'unconfirmed' },
  cache: { foundMs: 6 * 3600e3, unknownMs: 6 * 3600e3, errorMs: 60e3 },
  async lookup({ fetch }, { callsign }) {
    const r = await fetch(`https://example.test/${encodeURIComponent(callsign)}`)
    if (r.status === 404) return { unknown: true }
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return { found: { callsign, origin: { iata: 'MSP' }, destination: { iata: 'ORD' } } }
  },
})
export const pushed: StreamSource = defineSource({
  interfaceVersion: 1, id: 'pushed', name: 'Pushed', provides: ['positions', 'weather'], mode: 'stream', limits, terms,
  async stream({ signal, now }, emit) { while (!signal.aborted) { emit({ providerNow: now(), positions: [] }); await new Promise((r) => setTimeout(r, 1000)) } },
})

// The listing expires: everything that came from it is replaced in one message, including role and route.
export const gateWithdrawn: StreamMessage = {
  type: 'delta', apiVersion: 1, airport: 'kmsp', mode: 'live', serverNow: T, epoch: 'e1', seq: 8, remove: [],
  upsert: [{ ...airborneWhileBoarding, role: { value: 'departing', source: 'engine', basis: 'inferred', asOf: T },
    route: { state: 'unknown', reason: 'stale' }, gate: { state: 'unknown', reason: 'stale' }, schedule: { state: 'unknown', reason: 'stale' } }],
}

// A front goes through: a north-west wind with gusts, rain in sight, and two layers of cloud. Then a still, clear night,
// whose report says that there are no clouds. The last report has only the pressure and says nothing of the rest.
export const gustyFront: WeatherReport = {
  observedAt: T, qnhHpa: 1004.7, wind: { fromDeg: 310, speedKt: 18, gustKt: 29 }, visibility: { statuteMi: 2.5 },
  clouds: [{ cover: 'broken', baseFt: 1200 }, { cover: 'overcast', baseFt: 3500 }],
}
export const clearNight: WeatherReport = { observedAt: T, wind: { fromDeg: 0, speedKt: 0 }, visibility: { statuteMi: 10, orMore: true }, clouds: [] }
export const pressureOnly: WeatherReport = { observedAt: T, qnhHpa: 1018.3 }

// The least a new model needs, and one with everything.
export const simplestModel: AircraftModel = {
  modelVersion: 1, kind: 'aircraft', id: 'better-a321', name: 'Detailed A321', file: 'model.glb',
  draws: [{ type: 'A321', fit: 'exact' }], credit: 'Made at home', licence: 'MIT',
}
export const fullModel: AircraftModel = {
  ...simplestModel, id: 'delta-a321', farFile: 'far.glb', noseAxis: '-z', metresPerUnit: 0.01,
  draws: [{ type: 'A321', fit: 'exact', airline: 'DAL' }, { type: 'A21N', fit: 'scaled', airline: 'DAL' }],
  wheels: [{ at: [3.8, 0, -0.6], main: true }, { at: [-3.8, 0, -0.6], main: true }, { at: [0, 0, 16.3], main: false }],
  lights: { leftWing: [17.7, 4, -3], rightWing: [-17.7, 4, -3], tail: [0, 5, -22] },
  spinParts: [{ node: 'fan', axis: [0, 0, 1], turnsPerSecond: 8 }],
}

// Two maps: visuals/map/usgs/map.json and plugins/visuals/map/esri/map.json. `"map": "esri"` in the settings switches.
export const publicMap: MapSetup = {
  mapVersion: 1, kind: 'map', id: 'usgs', name: 'USGS aerial',
  tiles: [{ url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', maxZoom: 16 }],
  drawnSurface: { belowM: 3000 }, credit: 'USGS The National Map', licence: 'public domain', use: 'open',
}
export const ownerMap: MapSetup = {
  mapVersion: 1, kind: 'map', id: 'esri', name: 'Esri World Imagery',
  tiles: [{ url: 'https://example.invalid/{z}/{y}/{x}', maxZoom: 19 }], // the real address is in the old app's js/scene.js
  drawnSurface: 'never', credit: 'Esri and its suppliers', use: 'unconfirmed',
}
// Sharp photos of one area over those of the whole country, from a server that is asked for an area and not for a tile.
export const twoLayerMap: MapSetup = {
  mapVersion: 1, kind: 'map', id: 'minnesota-2025', name: 'Minnesota aerial, April 2025',
  tiles: [...publicMap.tiles, {
    url: 'https://wms.example/?LAYERS=met25&SRS=EPSG:3857&BBOX={westProjected},{southProjected},{eastProjected},{northProjected}',
    maxZoom: 19, bounds: [-93.67, 44.52, -92.77, 45.23],
  }],
  drawnSurface: 'never', credit: 'Metropolitan Council and MnGeo', licence: 'public domain', use: 'open',
}

// In development mode a saved model file reaches the page as a change of version, with no flight in the message.
export const modelSaved: StreamMessage = {
  type: 'delta', apiVersion: 1, airport: 'kmsp', mode: 'simulated', scenario: 'rush', serverNow: T, epoch: 'e1', seq: 9,
  upsert: [], remove: [], visualsVersion: '2',
}

// Made-up traffic: the engine writes 'icao:f00001.1000.arrival.s', so a simulated flight can never pass for a real one.
export const simulatedEngine = (create: CreateEngine, pack: AirportPack) => create(pack, undefined, { simulated: true })

// A browser test holds the server's clock, then moves it in step with the page.
export const holdClock: DevClockRequest = { advanceMs: 0, hold: true }
export const quarterSecond: DevClockRequest = { advanceMs: 250 }
// The page waits for message 41 before it draws, or it would sometimes draw a report one frame late.
export const quarterSecondDone: DevClockReply = { apiVersion: 1, airport: 'kmsp', mode: 'live', serverNow: T + 250, epoch: 'e1', seq: 41 }
// A page opened on a held server must not run on by itself: it learns that from its first message.
export const heldSnapshot: Pick<FlightsReply, 'serverNow' | 'visualsVersion' | 'clockHeld'> = { serverNow: T, visualsVersion: '1', clockHeld: true }

// adsb.lol is a standby source for everyone who has no settings file, without its id in core.
export const standbyByDefault: Record<string, ConfigField> = { standby: { type: 'boolean', default: true } }

// In a replay paused at 06:42 a beacon still blinks and a label still finishes its fade, but no trail grows.
export const blinkInPausedReplay: VisualLayer<unknown, unknown>['create'] = () => ({
  update({ elapsedMs, realNow }) { const beaconOn = realNow % 1000 < 110, trailGrows = elapsedMs > 0; void [beaconOn, trailGrows] },
  dispose() {},
})

// The same folder before and after its .glb was saved again.
export const modelAddresses: Pick<VisualsReply['aircraft'][number], 'baseUrl'>[] = [
  { baseUrl: '/visuals/private/aircraft/delta-a321/5f1c09aa/' }, { baseUrl: '/visuals/private/aircraft/delta-a321/c3d2771e/' },
]

// A quiet ten minutes on the timeline: nobody landed, but 14 aircraft were about.
export const quietBucket: HistoryIndex['buckets'][number] = { t: T, arrivals: 0, departures: 1, aircraft: 14 }

// Level at 13,000 ft beside the extended runway: to the engine it passes, and its status has no runway. The listing says
// that it lands here, so the resolver takes the runway it points at: "likely Rwy 30R".
export const pointsAtRunway: ReturnType<Engine['runwayToward']> = { value: { name: '30R', relation: 'likely' }, basis: 'inferred', source: 'engine', asOf: T }
