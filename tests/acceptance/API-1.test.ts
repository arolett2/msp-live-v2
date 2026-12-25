// API-1: "Every endpoint, normal, empty, disabled and error, against a schema generated from contracts.ts and hand-written
// examples. No mismatch." The schema allows no field the contract does not name, so an internal field that leaks out is
// a mismatch too. SPEC.md section 8 has the list of endpoints.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Ajv } from 'ajv'
import type { SchemaObject, ValidateFunction } from 'ajv'
import { createGenerator } from 'ts-json-schema-generator'
import type {
  AirportInfoReply, AirportReply, ApiError, DevClockReply, Envelope, Flight, FlightDetail, FlightsReply, HistoryFlights, HistoryIndex, HistoryRange, Ms, SourcesReply, VisualsReply,
} from '@msp-live/model'
import * as examples from '../../spec/contracts.examples.ts'
import { createScenario } from '../../sources/simulator/index.ts'
import simulator from '../../sources/simulator/index.ts'
import { acceptance, bulletinSource, controlledSource, createTestApp, repositoryRoot, routeSource, scenarioSource, temporaryFolder, testPack, weatherSource } from '../harness/index.ts'
import type { Check, TestApp, TestAppOptions } from '../harness/index.ts'
import { addModel, messagesIn, refusedWith } from '../fixtures/api.ts'
import { FEED, HOUR, LISTING, MIN, SEC, START, feed, listed, listing, parkedReport } from '../fixtures/resolving.ts'

// ---------------------------------------------------------------- the schema

type Reply = 'FlightsReply' | 'FlightDetail' | 'AirportReply' | 'AirportInfoReply' | 'HistoryIndex' | 'HistoryRange' | 'HistoryFlights' | 'VisualsReply' | 'SourcesReply'
  | 'Envelope' | 'DevClockReply' | 'ApiError' | 'StreamMessage'
type Named = Reply | 'Flight' | 'Movement' | 'MapSetup' | 'AircraftModel'
let generator: ReturnType<typeof createGenerator> | undefined
const ajv = new Ajv({ allowUnionTypes: true, strictTuples: false })
const compiled = new Map<Named, ValidateFunction>()
function validator(name: Named): ValidateFunction {
  let found = compiled.get(name)
  if (!found) {
    generator ??= createGenerator({ path: join(repositoryRoot, 'spec/contracts.ts'), tsconfig: join(repositoryRoot, 'spec/tsconfig.json'), additionalProperties: false, skipTypeCheck: true, expose: 'export', topRef: true })
    const schema = generator.createSchema(name)
    // The generator turns the pattern of an id into "any text". The contract's own words: 'icao:a1b2c3' or 'local:<sourceId>:<id>'.
    if (schema.definitions?.['AircraftId']) schema.definitions['AircraftId'] = { type: 'string', pattern: '^(icao:[0-9a-f]{6}|local:[^:]+:.+)$' }
    compiled.set(name, found = ajv.compile(schema as SchemaObject))
  }
  return found
}
const matches = (name: Named, value: unknown): boolean => validator(name)(value)

// What a schema cannot say. "A missing value is absent. It is never 0, '' or null." "Times are UTC epoch milliseconds."
const TIME = /^(serverNow|asOf|from|to|t|notBefore|notAfter|since|end)$|At$/
function plain(value: unknown, path: string): void {
  assert.notEqual(value, null, `${path} is null`)
  assert.notEqual(value, '', `${path} is an empty text`)
  if (Array.isArray(value)) value.forEach((item, i) => { plain(item, `${path}[${i}]`) })
  else if (typeof value === 'object') {
    for (const [key, inner] of Object.entries(value!)) {
      if (key === 'rows' || key === 'why') continue // a history row has null for "not given"; its order leaves no other way
      if (TIME.test(key) && typeof inner === 'number') assert.ok(Math.abs(inner - START) < 3 * 24 * HOUR, `${path}.${key} = ${inner} is not a time in ms`)
      if (path.endsWith('.pack')) continue
      plain(inner, `${path}.${key}`)
    }
  }
}
function conforms(name: Named, value: unknown, what: string): void {
  const valid = validator(name)
  assert.ok(valid(value), `${what} is not a ${name}: ${ajv.errorsText(valid.errors, { separator: '; ' }).slice(0, 800)}`)
  plain(value, what)
}

// ---------------------------------------------------------------- asking

const PACK = testPack('testfield')
interface Setting { mode?: Envelope['mode']; scenario?: string }
async function ask<T extends Envelope>(check: Check, app: TestApp, name: Reply, target: string, { mode = 'live', scenario }: Setting = {}): Promise<T> {
  const reply = await app.get<T>(target)
  assert.equal(reply.status, 200, `${target}: ${JSON.stringify(reply.body)?.slice(0, 300)}`)
  assert.match(reply.headers['content-type'] ?? '', /^application\/json\b/, target)
  assert.equal(reply.headers['cache-control'], 'no-store', target)
  conforms(name, reply.body, target)
  const { apiVersion, airport, serverNow, mode: said, scenario: played } = reply.body
  assert.deepEqual({ apiVersion, airport, serverNow, mode: said, scenario: played }, { apiVersion: 1, airport: PACK.id, serverNow: app.clock.now(), mode, scenario }, target)
  check.sample()
  return reply.body
}
const open = async (check: Check, options: TestAppOptions): Promise<TestApp> => {
  const app = await createTestApp(options)
  check.after(() => app.close())
  return app
}
// Every flight on its own address, with the id written as a page would write it.
async function askEachFlight(check: Check, app: TestApp, flights: Flight[], setting?: Setting): Promise<FlightDetail[]> {
  const details: FlightDetail[] = []
  for (const { aircraftId } of flights) {
    const detail = await ask<FlightDetail>(check, app, 'FlightDetail', `/api/v1/flights/${encodeURIComponent(aircraftId)}`, setting)
    assert.equal(detail.flight.aircraftId, aircraftId)
    details.push(detail)
  }
  return details
}
const range = (from: Ms, to: Ms, more = ''): string => `/api/v1/history?from=${from}&to=${to}${more}`

const ODD_ID = 'local:sample-feed:x/7%?#'
const LINKS = [{ id: 'sample-link', label: 'Sample page', kind: 'page' as const, url: 'https://sample.example/page', opensIn: 'tab' as const }]
const BULLETIN = { channel: 'combined' as const, code: 'K', issuedAt: START - 10 * MIN, updatedAt: START - 10 * MIN, text: 'SAMPLE INFORMATION KILO' }

// Everything on: traffic that lands, and a source of each other kind.
const fullApp = (check: Check, options: TestAppOptions = {}): Promise<TestApp> => open(check, {
  sources: [
    scenarioSource(createScenario('thin', 11, PACK, { startMs: START }), { id: 'thin' }),
    feed((now) => [parkedReport('icao:a00100', now, PACK, { callsign: 'DAL100', registration: 'N100XX', operator: 'Sample Air', squawk: '1200', description: 'SAMPLE JET' }), parkedReport(ODD_ID as Flight['aircraftId'], now, PACK, { callsign: 'TST7' })]).source,
    listing(() => ({ schedule: [listed({ direction: 'departure', flightNumber: 100, scheduledAt: START + 0.5 * HOUR, state: 'boarding' })] })).source,
    weatherSource(() => ({ observedAt: START, qnhHpa: 1003.4, rawText: 'SAMPLE REPORT' })).source,
    bulletinSource(() => [BULLETIN]).source,
    controlledSource(() => ({ links: LINKS }), { id: 'sample-links', provides: ['links'] }).source,
    routeSource({ TST7: { callsign: 'TST7', airline: 'Sample Air', origin: { iata: 'BBB', city: 'Beta' }, destination: { iata: PACK.iata!, icao: PACK.icao } } }).source,
  ],
  ...options,
})

acceptance('API-1', 'the schema takes the hand-written examples and refuses them with one thing wrong', { samples: 30 }, (check) => {
  const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
  const { airborneWhileBoarding: flight, ambiguousGate, rollWithFlagCleared, gateWithdrawn, modelSaved, roundTrip, publicMap, simplestModel, fullModel, quarterSecondDone } = examples
  const good: [Named, unknown][] = [['Flight', flight], ['Flight', ambiguousGate], ['Flight', rollWithFlagCleared], ['StreamMessage', gateWithdrawn], ['StreamMessage', modelSaved],
    ['Movement', roundTrip[0]], ['Movement', roundTrip[1]], ['MapSetup', publicMap], ['AircraftModel', simplestModel], ['AircraftModel', fullModel], ['DevClockReply', quarterSecondDone],
    ['ApiError', { error: { code: 'not-found', message: 'No.' } }]]
  for (const [name, value] of good) { assert.ok(matches(name, wire(value)), `${name}: ${ajv.errorsText(validator(name).errors)}`); check.sample() }
  const { position, ...unplaced } = flight, { callsign: _, ...unnamed } = flight
  assert.ok(matches('Flight', wire(unnamed)), 'a callsign may be missing'); check.sample()
  const bad: [Named, unknown, string][] = [
    ['Flight', { ...flight, note: 1 }, 'a field nobody agreed on'], ['Flight', unplaced, 'no position'], ['Flight', { ...flight, callsign: 'EDV5282' }, 'a value without its source'],
    ['Flight', { ...flight, callsign: null }, 'null'], ['Flight', { ...flight, position: { ...position, lat: '44.9' } }, 'a number as text'], ['Flight', { ...flight, position: { ...position, lat: null } }, 'what NaN becomes'],
    ['Flight', { ...flight, aircraftId: 'a38237' }, 'an id without its kind'], ['Flight', { ...flight, role: { ...flight.role, value: 'landing' } }, 'a role that does not exist'],
    ['Flight', { ...flight, gate: { state: 'unknown', reason: 'gone' } }, 'a reason that does not exist'], ['Flight', { ...flight, gate: { state: 'unknown', reason: 'stale', value: 'T1' } }, 'unknown, with a value'],
    ['Flight', { ...flight, gate: { state: 'known', value: 'T1', basis: 'reported', source: 'x' } }, 'known, without its age'],
    ['StreamMessage', { ...gateWithdrawn, seq: undefined }, 'no number'], ['StreamMessage', { ...gateWithdrawn, type: 'patch' }, 'a type that does not exist'],
    ['Movement', { ...roundTrip[0], direction: 'landed' }, 'a direction that does not exist'], ['MapSetup', { ...publicMap, origin: 'public' }, 'a field of VisualsReply only'],
    ['ApiError', { error: { code: 'teapot', message: 'No.' } }, 'a code that does not exist'], ['ApiError', { error: 'No.' }, 'an error of one text'],
  ]
  for (const [name, value, why] of bad) { assert.ok(!matches(name, wire(value)), `${name}: ${why}`); check.sample() }
})

acceptance('API-1', 'every endpoint with everything on', { samples: 30, timeoutMs: 120_000 }, async (check) => {
  const app = await fullApp(check), viewer = app.viewer()
  await ask(check, app, 'FlightDetail', `/api/v1/flights/${encodeURIComponent(ODD_ID)}`) // so that its route is looked up
  await app.advance(17 * MIN)          // longer than a track may be
  const { flights, ...rest } = await ask<FlightsReply>(check, app, 'FlightsReply', '/api/v1/flights')
  assert.ok(flights.length >= 20, `${flights.length} flights`)
  assert.equal(rest.epoch, 'e1')
  assert.ok(!('visualsVersion' in rest) && !('clockHeld' in rest), 'outside development mode neither is sent')
  // The optional parts must have been there, or the schema proved nothing about them.
  const parked = flights.find((f) => f.aircraftId === 'icao:a00100')!, odd = flights.find((f) => f.aircraftId === ODD_ID)!
  assert.deepEqual([parked.gate.state, parked.schedule.state, parked.route.state, odd.route.state], ['known', 'known', 'known', 'known'])
  assert.ok(flights.some((f) => f.runway.state === 'known') && flights.some((f) => f.takeoff) && flights.some((f) => f.position.altCorrectedFt !== undefined), 'runways, take-offs and corrected heights')
  const details = await askEachFlight(check, app, flights)
  assert.ok(details.some((d) => d.track.length > 100 && d.track[0]!.t < app.clock.now() - 14 * MIN), 'and tracks, as long as they get')
  for (const { flight, track } of details) {
    // But for the route: asking for a flight is what makes the server look its route up.
    const { route: _, ...listedAs } = flights.find((f) => f.aircraftId === flight.aircraftId)!, { route: _r, ...alone } = flight
    assert.deepEqual(alone, listedAs, 'one flight, the same on both addresses')
    assert.ok(track.every((p, i) => i === 0 || p.t > track[i - 1]!.t), 'the track is in order')
    assert.ok(track.every((p) => p.t >= app.clock.now() - 15 * MIN - SEC), 'and at most 15 min long')
  }

  const airport = await ask<AirportReply>(check, app, 'AirportReply', '/api/v1/airport')
  assert.deepEqual(airport.pack, PACK)
  assert.equal(airport.map.id, 'plain')
  const info = await ask<AirportInfoReply>(check, app, 'AirportInfoReply', '/api/v1/airport/info')
  assert.equal(info.weather.state, 'known'); assert.equal(info.bulletins.length, 1); assert.ok(info.links.length >= 1)

  const index = await ask<HistoryIndex>(check, app, 'HistoryIndex', '/api/v1/history/index')
  assert.ok(index.enabled && index.frames > 50 && index.simulatedFrames === 0 && index.movements3h >= 3 && index.lastPlayableArrival && index.buckets.length >= 1, JSON.stringify(index).slice(0, 400))
  const recorded = await ask<HistoryRange>(check, app, 'HistoryRange', range(index.from!, index.to!))
  assert.equal(recorded.frames.length, index.frames)
  assert.ok(recorded.frames.every((f) => f.rows.length > 0 && f.rows.every(([who, status, source]) => recorded.identities[who] && recorded.statuses[status] && recorded.sources[source])), 'a row points at nothing')
  const book = await ask<HistoryFlights>(check, app, 'HistoryFlights', '/api/v1/history/flights')
  assert.ok(book.enabled && book.flights.length >= 3)
  assert.ok(book.flights.every((m, i) => i === 0 || m.t <= book.flights[i - 1]!.t), 'newest first')

  const visuals = await ask<VisualsReply>(check, app, 'VisualsReply', '/api/v1/visuals')
  assert.deepEqual(visuals.maps.map((m) => [m.id, m.inUse]).sort(), [['minnesota-2025', false], ['plain', true], ['usgs', false]])
  const { sources } = await ask<SourcesReply>(check, app, 'SourcesReply', '/api/v1/sources')
  assert.deepEqual(sources.map((s) => s.id).sort(), ['bulletins', 'routes', FEED, 'sample-links', LISTING, 'thin', 'weather'])
  await app.advance(SEC)
  const again = await ask<SourcesReply>(check, app, 'SourcesReply', '/api/v1/sources')
  assert.deepEqual(again.sources, (await app.get<FlightsReply>('/api/v1/flights')).body.sources, 'one health, the same on both addresses')
  viewer.close()
})

acceptance('API-1', 'the stream: a snapshot, deltas and heartbeats as the contract has them', { samples: 35 }, async (check) => {
  // Two moving minutes, then nothing new for a while: the source is asked every 20 s.
  const { source } = feed((now) => [parkedReport('icao:a00100', now, PACK, { callsign: 'DAL100' })], { intervalMs: 20 * SEC, idleIntervalMs: 20 * SEC })
  for (const sources of [[scenarioSource(createScenario('thin', 11, PACK, { startMs: START }))], [source]]) {
    const app = await open(check, { sources })
    const reply = await app.handle({ method: 'GET', target: '/api/v1/stream', headers: { host: 'localhost' } })
    assert.equal(reply.status, 200)
    assert.match(reply.headers['content-type'] ?? '', /^text\/event-stream\b/)
    assert.match(reply.headers['cache-control'] ?? '', /no-store|no-cache/)
    assert.ok(reply.stream, 'a stream, not a body')
    let text = ''
    const stop = reply.stream({ send: (event) => { text += event }, behindBytes: () => 0, close: () => {} })
    assert.equal(messagesIn(text).length, 1, 'the snapshot comes at once')
    for (let i = 0; i < 60; i++) {
      const before = messagesIn(text).length
      await app.advance(SEC)
      for (const message of messagesIn(text).slice(before)) assert.equal(message.serverNow, app.clock.now())
    }
    stop()
    const messages = messagesIn(text), types = messages.map((m) => m.type)
    for (const message of messages) {
      conforms('StreamMessage', message, `a ${message.type}`)
      assert.deepEqual([message.apiVersion, message.airport, message.mode, message.epoch], [1, PACK.id, 'live', 'e1']); check.sample()
    }
    assert.deepEqual([types[0], types.lastIndexOf('snapshot')], ['snapshot', 0])
    assert.ok(types.includes('delta'))
    if (sources[0] === source) assert.ok(types.includes('heartbeat'))
  }
})

acceptance('API-1', 'nothing in the sky, and nothing switched on', { samples: 14 }, async (check) => {
  const none = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
  const envelope = (app: TestApp) => ({ apiVersion: 1, airport: 'testfield', mode: 'live', serverNow: app.clock.now() })
  const nothingYet = { frames: 0, simulatedFrames: 0, buckets: [], movements3h: 0 }
  const twoReplies = async (app: TestApp, enabled: boolean): Promise<void> => {
    assert.deepEqual(await ask(check, app, 'HistoryIndex', '/api/v1/history/index'), { ...envelope(app), enabled, ...nothingYet })
    assert.deepEqual(await ask(check, app, 'HistoryFlights', '/api/v1/history/flights'), { ...envelope(app), enabled, flights: [] })
    const { identities, statuses, frames } = await ask<HistoryRange>(check, app, 'HistoryRange', range(START - HOUR, START - 30 * MIN))
    assert.deepEqual([identities, statuses, frames], [[], [], []])
  }

  const quiet = await open(check, { sources: [feed(() => []).source] })
  await quiet.advance(3 * SEC)
  const flights = await ask<FlightsReply>(check, quiet, 'FlightsReply', '/api/v1/flights')
  assert.deepEqual([flights.flights, flights.counts, flights.runwaysInUse, flights.positions.ok], [[], none, [], true])

  const off = await open(check, { settings: { history: { enabled: false } } })
  const empty = await ask<FlightsReply>(check, off, 'FlightsReply', '/api/v1/flights')
  assert.deepEqual([empty.flights, empty.counts, empty.runwaysInUse, empty.positions.ok, empty.sources], [[], none, [], false, []])
  assert.deepEqual(await ask(check, off, 'AirportInfoReply', '/api/v1/airport/info'),
    { ...envelope(off), weather: { state: 'unknown', reason: 'source-off' }, bulletins: [], bulletinsState: 'source-off', links: PACK.links })
  assert.deepEqual(await ask(check, off, 'SourcesReply', '/api/v1/sources'), { ...envelope(off), sources: [] })
  await twoReplies(off, false)
  const bare = await open(check, {})   // history on, nothing recorded
  await twoReplies(bare, true)

  const nowhere = await open(check, { visuals: [{ dir: join(temporaryFolder('api-1-none'), 'missing'), origin: 'private' }, { dir: join(repositoryRoot, 'visuals'), origin: 'public' }] })
  const { problems, maps } = await ask<VisualsReply>(check, nowhere, 'VisualsReply', '/api/v1/visuals')
  assert.deepEqual([problems, maps.length], [[], 3], 'a folder that is not there is no problem')

  // Sources that are off, and sources that fail from the start, are there and say so.
  const broken = weatherSource(() => ({ observedAt: START, qnhHpa: 1000 }))
  broken.fail = new Error('made to fail')
  const down = await open(check, { sources: [broken.source, feed(() => []).source], settings: { sources: { [FEED]: { enabled: false } } } })
  await down.advance(3 * SEC)
  // Nobody is looking, so it waits for the idle interval, which is longer than the 5 s after a first failure
  // (docs/ARCHITECTURE.md, "Scheduler", Idle). With a page open only those 5 s count (SPEC.md section 6).
  const idle = await ask<SourcesReply>(check, down, 'SourcesReply', '/api/v1/sources')
  assert.equal(idle.sources.find((s) => s.id === 'weather')!.retryAt, START + 10 * SEC)
  down.viewer()
  await down.advance(SEC)              // the replies are worked out once a second
  const { sources } = await ask<SourcesReply>(check, down, 'SourcesReply', '/api/v1/sources')
  assert.deepEqual(sources.map((s) => [s.id, s.state]).sort(), [['sample-feed', 'off'], ['weather', 'failing']])
  const failing = sources.find((s) => s.id === 'weather')!
  assert.deepEqual([failing.lastError, failing.lastOkAt, failing.retryAt], ['plugin-error', undefined, START + 5 * SEC])
  const { weather } = await ask<AirportInfoReply>(check, down, 'AirportInfoReply', '/api/v1/airport/info')
  assert.deepEqual([weather.state, weather.state === 'unknown' && weather.reason], ['unknown', 'source-down'])
})

// Written by hand from SPEC.md and the agreements in docs/ARCHITECTURE.md: one jet, very high, level, one report.
acceptance('API-1', 'one aircraft and one source, compared with a reply written by hand', { samples: 4 }, async (check) => {
  const altitude = PACK.elevationMslFt + 33_000
  const { source } = feed((now) => [{ aircraftId: 'icao:a00300', observedAt: now - 1500, lat: PACK.center.lat + 0.25, lon: PACK.center.lon, ground: 'air', method: 'adsb',
    altBaroFt: altitude, baroRateFpm: 0, groundSpeedKt: 450, trackDeg: 90, callsign: 'TST300', typeCode: 'A320', category: 'A3' }], { intervalMs: MIN, idleIntervalMs: MIN })
  const app = await open(check, { sources: [source] })
  const reported = <T>(value: T) => ({ value, basis: 'reported', source: FEED, asOf: START - 1500 })
  const { flights: [flight, ...others], ...state } = await ask<FlightsReply>(check, app, 'FlightsReply', '/api/v1/flights')
  assert.equal(others.length, 0)
  const { runway, role, phase, callsign, typeCode, category, ...known } = flight!
  assert.deepEqual(known, {
    aircraftId: 'icao:a00300', kind: 'jet', held: false, goAround: false, liftedOffHere: false, landedHere: false, conflicts: [],
    position: { observedAt: START - 1500, receivedAt: START, movedAt: START - 1500, source: FEED, method: 'adsb', lat: PACK.center.lat + 0.25, lon: PACK.center.lon, ground: 'air',
      altBaroFt: altitude, groundSpeedKt: 450, trackDeg: 90, verticalRateFpm: 0 }, // zero is a real value
    route: { state: 'unknown', reason: 'source-off' }, schedule: { state: 'unknown', reason: 'source-off' }, gate: { state: 'unknown', reason: 'source-off' },
  }); check.sample()
  // When a name was established may be the report's time or its arrival; the rest is certain.
  for (const [fact, value] of [[callsign, 'TST300'], [typeCode, 'A320'], [category, 'A3']] as const) {
    assert.ok(fact && fact.asOf >= START - 1500 && fact.asOf <= START, `the age of ${value}`)
    assert.deepEqual({ ...fact, asOf: START - 1500 }, reported(value))
  }
  assert.equal(runway.state, 'unknown')
  assert.deepEqual([role.value, role.basis, role.source, phase.value, phase.basis, phase.source], ['passing', 'inferred', 'engine', 'level', 'observed', 'engine'])
  assert.deepEqual(state.counts, { arriving: 0, departing: 0, ground: 0, passing: 1, vehicle: 0 })
  assert.deepEqual(state.positions, { ok: true, lastOkAt: START }); check.sample()
  const { dataAt: _, ...health } = state.sources[0]!
  assert.deepEqual([health], [{ id: FEED, name: source.name, provides: ['positions'], state: 'ok', lastOkAt: START, consecutiveFailures: 0, requestsToday: 0, clockSuspect: false, attribution: source.terms.attribution }]); check.sample()
})

acceptance('API-1', 'models, maps and what is wrong with them', { samples: 2 }, async (check) => {
  const dir = temporaryFolder('api-1-visuals')
  addModel(dir)
  const app = await open(check, { visuals: [{ dir, origin: 'private' }, { dir: join(repositoryRoot, 'visuals'), origin: 'public' }] })
  const { aircraft } = await ask<VisualsReply>(check, app, 'VisualsReply', '/api/v1/visuals')
  const mine = aircraft[0]!
  assert.deepEqual([mine.id, mine.origin, mine.triangles, mine.credit], ['sample-a321', 'private', 240, 'Invented for a test'])
  assert.match(mine.baseUrl, /^\/visuals\/private\/aircraft\/sample-a321\/[^/]+\/$/); check.sample()
})

acceptance('API-1', 'a made-up run, and its development addresses', { samples: 15, timeoutMs: 60_000 }, async (check) => {
  const app = await open(check, { sources: [simulator], devMode: true, settings: { sources: { simulator: { enabled: true, scenario: 'thin', seed: 11 } } } })
  await app.advance(20 * SEC)
  const thin = { mode: 'simulated', scenario: 'thin' } as const
  const post = async (name: 'Envelope' | 'DevClockReply', target: string, body: unknown, scenario: string): Promise<unknown> => {
    const reply = await app.post<Envelope>(`/api/v1/dev/${target}`, body)
    assert.equal(reply.status, 200, `${target}: ${JSON.stringify(reply.body)}`)
    conforms(name, reply.body, `POST ${target}`)
    assert.deepEqual([reply.body.mode, reply.body.scenario, reply.body.serverNow], ['simulated', scenario, app.clock.now()]); check.sample()
    return reply.body
  }
  const { flights, visualsVersion } = await ask<FlightsReply>(check, app, 'FlightsReply', '/api/v1/flights', thin)
  assert.ok(flights.length >= 10)
  assert.ok(visualsVersion, 'development mode says which visuals these are')
  await askEachFlight(check, app, flights.slice(0, 3), thin)
  for (const [name, path] of [['AirportReply', 'airport'], ['AirportInfoReply', 'airport/info'], ['HistoryIndex', 'history/index'], ['HistoryFlights', 'history/flights'], ['VisualsReply', 'visuals'], ['SourcesReply', 'sources']] as const) {
    await ask(check, app, name, `/api/v1/${path}`, thin)
  }
  const viewer = app.viewer(), before = app.clock.now()
  const clock = await post('DevClockReply', 'clock', { advanceMs: 2500 }, 'thin') as DevClockReply
  assert.equal(app.clock.now() - before, 2500, 'it answers after the time has passed')
  assert.deepEqual([clock.epoch, clock.seq], [viewer.messages.at(-1)!.epoch, viewer.messages.at(-1)!.seq], 'and names the last message sent')
  await post('Envelope', 'outage', { failing: true, retryInMs: 1000 }, 'thin')
  await post('Envelope', 'outage', { source: 'simulator', failing: false }, 'thin')
  await post('Envelope', 'scenario', { scenario: 'arrival' }, 'arrival')
  assert.equal((await ask<FlightsReply>(check, app, 'FlightsReply', '/api/v1/flights', { mode: 'simulated', scenario: 'arrival' })).scenario, 'arrival')
})

acceptance('API-1', 'recorded traffic made up on request', { samples: 9, timeoutMs: 120_000 }, async (check) => {
  const app = await open(check, {})
  for (const name of ['arrival', 'departure', 'rush']) {
    const made = { mode: 'simulated', scenario: name } as const, more = `simulation=${name}`
    const { from, to, enabled } = await ask<HistoryIndex>(check, app, 'HistoryIndex', `/api/v1/history/index?${more}`, made)
    assert.ok(enabled && from !== undefined && to !== undefined)
    const reply = await ask<HistoryRange>(check, app, 'HistoryRange', range(Math.max(from, to - 5 * MIN), to, `&${more}`), made)
    assert.ok(reply.frames.length > 50 && reply.frames.every((f) => f.simulated), `${name}: ${reply.frames.length} frames, all marked`)
    const { flights } = await ask<HistoryFlights>(check, app, 'HistoryFlights', `/api/v1/history/flights?${more}`, made)
    assert.ok(flights.length >= 1 && flights.every((m) => m.simulated && m.id.includes('.s')), 'so are the movements')
  }
})

acceptance('API-1', 'every refusal is an ApiError whose code fits its status', { samples: 57 }, async (check) => {
  const app = await fullApp(check)
  await app.advance(10 * SEC)
  const refused = async (target: string, ...codes: ApiError['error']['code'][]): Promise<void> => {
    const reply = await app.get(target)
    const code = refusedWith(reply.status, reply.body, target)
    assert.ok(codes.includes(code), `${target}: ${code}, not ${codes.join(' or ')}`)
    conforms('ApiError', reply.body, target)
    assert.equal(reply.headers['cache-control'], 'no-store', target)
    check.sample()
  }
  for (const target of ['/api/v1', '/api/v1/', '/api/v1/nothing', '/api/v2/flights', '/api/flights', '/api/v1/flights/icao:ffffff', '/api/v1/flights/icao:a00100/track',
    '/api/v1/dev/scenario', '/api/v1/dev/outage', '/api/v1/dev/clock', '/api/v1/constructor', '/api/v1/__proto__']) await refused(target, 'not-found')
  for (const id of ['nonsense', 'icao:', 'icao:%00', '%7B%7D']) await refused(`/api/v1/flights/${id}`, 'not-found', 'bad-request')
  await refused('/api/v1/flights/%E0%A4%A', 'bad-request')
  const now = app.clock.now()
  // The old app read an empty `from` as the year 1970.
  for (const query of ['', '?', `?from=${now}`, `?to=${now}`, `?from=&to=${now}`, `?from=${now}&to=`, `?from=x&to=${now}`, `?from=NaN&to=${now}`, `?from=${now}&to=Infinity`, `?from=${now}&to=${now - 1}`,
    `?from=${now - 30 * MIN - 1}&to=${now}`, `?from=0&to=${now}`]) await refused(`/api/v1/history${query}`, 'bad-request')
  await ask(check, app, 'HistoryRange', range(now - 30 * MIN, now)) // exactly 30 minutes is allowed
  await ask(check, app, 'HistoryRange', range(now, now))
  // Only three scenarios can be asked for as history, though the simulator knows more.
  for (const name of ['storm', 'thin', 'toString']) {
    for (const path of ['history/index?', 'history/flights?', `history?from=${now - MIN}&to=${now}&`]) await refused(`/api/v1/${path}simulation=${name}`, 'bad-request')
  }

  const dev = await open(check, { sources: [simulator], devMode: true, settings: { sources: { simulator: { enabled: true, scenario: 'empty' } } } })
  const bodies: [string, unknown][] = [['scenario', 'not json'], ['scenario', ''], ['scenario', {}], ['scenario', []], ['scenario', 'null'], ['scenario', { scenario: 'storm' }], ['scenario', { scenario: 7 }],
    ['outage', {}], ['outage', { failing: 'yes' }], ['outage', { failing: true, retryInMs: -1 }], ['outage', { failing: true, retryInMs: 'soon' }],
    ['clock', {}], ['clock', { advanceMs: -1 }], ['clock', { advanceMs: '5' }], ['clock', '{"advanceMs":1e999}'], ['clock', { advanceMs: 5, hold: 'yes' }]]
  for (const [path, body] of bodies) {
    const before = [dev.clock.now(), dev.state().sources[0]!.state]
    const reply = await dev.post(`/api/v1/dev/${path}`, body), what = `${path} ${JSON.stringify(body)}`
    assert.equal(refusedWith(reply.status, reply.body, what), 'bad-request', what)
    conforms('ApiError', reply.body, what)
    assert.deepEqual([dev.clock.now(), dev.state().sources[0]!.state], before, `${what} changed something`); check.sample()
  }
  const unknown = await dev.post('/api/v1/dev/outage', { source: 'nobody', failing: true })
  assert.ok(['bad-request', 'not-found'].includes(refusedWith(unknown.status, unknown.body, 'an outage of nobody'))); check.sample()
})
