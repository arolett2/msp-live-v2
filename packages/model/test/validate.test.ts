import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadPayload, checkBatch, checkMap, checkModel, checkRoute, checkVisualItem, isAircraftId, isLookupCallsign, isSafeLink } from '@msp-live/model'
import type { Kind } from '@msp-live/model'
import { clearNight, fullModel, gustyFront, ownerMap, pressureOnly, publicMap, simplestModel, twoLayerMap } from '../../../spec/contracts.examples.ts'

const T = 1_800_000_000_000
const good = { aircraftId: 'icao:a1b2c3', observedAt: T, lat: 0, lon: 0, ground: 'air' }
const positions = (...rows: unknown[]) => checkBatch({ positions: rows }, ['positions'])
const errors = (checked: { problems: { severity: string; path: string }[] }) => checked.problems.filter((p) => p.severity === 'error').map((p) => p.path)

test('ids, callsigns and links', () => {
  for (const id of ['icao:a1b2c3', 'local:my-rx:~2b3c4d', 'local:rx:7']) assert.ok(isAircraftId(id), id)
  for (const id of ['icao:A1B2C3', 'icao:a1b2c', 'icao:a1b2c3d', 'a1b2c3', 'local:rx:', 'local::7', 'local:rx:a b', '', null, 7]) assert.ok(!isAircraftId(id), String(id))
  for (const callsign of ['DL', 'DAL1234A', 'n123ab']) assert.ok(isLookupCallsign(callsign), callsign)
  for (const callsign of ['D', 'DAL12345A', 'DAL 12', 'DAL/12', '', undefined]) assert.ok(!isLookupCallsign(callsign), callsign)
  for (const url of ['https://example.test/a?b=c#d', 'http://127.0.0.1:80/']) assert.ok(isSafeLink(url), url)
  for (const url of ['javascript:alert(1)', 'JaVaScRiPt://example.test/%0aalert(1)', 'data:text/html,x', '//example.test/', '/a', '', 'https:example.test', 'https://user:pw@example.test/',
    'https://user@example.test/', 'ftp://example.test/', ' https://example.test/', 'https://exam\nple.test/', 'https:\\\\example.test/', 'https://example.test\\@other.test/', 'https://']) assert.ok(!isSafeLink(url), url)
})

test('a bad row goes, is counted, and the rest stay', () => {
  const bad = [null, 'x', [], { ...good, aircraftId: 'a1b2c3' }, { ...good, observedAt: NaN }, { ...good, lat: '' }, { ...good, lat: '44' }, { ...good, lat: 90.1 }, { ...good, lon: null }, { ...good, lon: -181 }]
  const batch = positions(good, ...bad, { ...good, lat: -90, lon: 180 })
  assert.equal(batch.positions?.length, 2)
  assert.equal(batch.rejected?.count, bad.length)
  assert.equal(batch.rejected?.sample, 'positions[1]: not an object')
  assert.equal(positions(good, { ...good, lat: 91 }).rejected?.sample, 'positions[1]: lat is missing or not usable')
})

test('a gap in a list is a bad row, not a silent one', () => {
  const rows: unknown[] = [good]
  rows[2] = good
  assert.equal(positions(...rows).rejected?.count, 1)
  assert.equal(checkBatch({ positions: rows }, ['positions']).rejected?.count, 1)
})

test('a bad optional field goes and the row stays; zero stays; empty is missing', () => {
  assert.deepEqual(positions({ ...good, altBaroFt: 0, groundSpeedKt: 0, trackDeg: 0, callsign: ' DAL1 ', registration: '', typeCode: null, squawk: 1200, altGeomHaeFt: '4000', baroRateFpm: Infinity,
    trueHeadingDeg: 400, method: 'guess', surprise: 1 }).positions,
  [{ ...good, altBaroFt: 0, groundSpeedKt: 0, trackDeg: 0, callsign: 'DAL1' }])
  assert.equal(positions({ ...good, groundSpeedKt: -1 }).positions?.[0]?.groundSpeedKt, undefined)
  assert.equal(positions({ ...good, ground: 'maybe' }).positions?.[0]?.ground, 'unknown')
  assert.equal(positions({ ...good, ground: undefined }).positions?.[0]?.ground, 'unknown')
  assert.equal(positions(good).rejected, undefined)
})

test('the wrong shape is a bad payload', () => {
  for (const batch of [null, undefined, 'x', 3, []]) assert.throws(() => checkBatch(batch, ['positions']), BadPayload)
  for (const list of [{}, 'x', 0, false]) assert.throws(() => checkBatch({ positions: list }, ['positions']), BadPayload)
  assert.deepEqual(checkBatch({ positions: null, schedule: '', weather: null }, ['positions', 'schedule', 'weather']), {})
  assert.deepEqual(positions(), { positions: [] })
})

test('kinds the source does not provide are dropped and counted, on top of the plugin\'s own count', () => {
  const batch = checkBatch({ providerNow: T, readAt: 'soon', positions: [good, good], weather: { observedAt: T }, rejected: { count: 3, sample: 'its own' } }, ['links'])
  assert.deepEqual(batch, { providerNow: T, rejected: { count: 6, sample: 'its own' } })
  assert.deepEqual(checkBatch({ rejected: { count: 'many' } }, ['links']), {})
})

test('a route keeps its known fields, and nothing that is empty, unusable or a stranger', () => {
  assert.deepEqual(checkRoute({ callsign: 'TST100', airline: null, origin: { iata: 'ORD', name: null, city: ' ', note: 'http://10.0.0.5/x?key=SECRET' }, destination: 5, raw: 'x' }), { callsign: 'TST100', origin: { iata: 'ORD' } })
  const whole = { callsign: 'TST100', airline: 'Test Air', origin: { iata: 'ORD', icao: 'KORD', name: 'O', city: 'C' }, destination: { icao: 'KDEN' } }
  assert.deepEqual(checkRoute(whole), whole)
  for (const bad of [{}, { callsign: '' }, 'TST100', []]) assert.throws(() => checkRoute(bad), BadPayload)
})

test('schedule, weather, bulletins and links', () => {
  const kinds: Kind[] = ['schedule', 'weather', 'bulletins', 'links']
  const row = { rowId: 'd1', direction: 'departure', airlineCode: 'DL', flightNumber: 12, place: { iata: 'ORD' }, scheduledAt: T, state: 'boarding' }
  const bulletin = { channel: 'combined', code: 'K', issuedAt: T, updatedAt: T, text: 'INFO K' }
  const link = { id: 'a', label: 'Tower', kind: 'audio', url: 'https://example.test/', opensIn: 'popup' }
  const whole = { schedule: [row], weather: { observedAt: T, qnhHpa: 1013.2 }, bulletins: [bulletin], links: [link] }
  assert.deepEqual(checkBatch(whole, kinds), whole)
  const batch = checkBatch({
    schedule: [{ ...row, state: 'lost', gate: '', place: null }, { ...row, flightNumber: 1.5 }, { ...row, direction: 'both' }, { ...row, scheduledAt: undefined }],
    weather: { observedAt: T, qnhHpa: 29.92, rawText: 'X' }, bulletins: [{ ...bulletin, channel: 'tower' }], links: [{ ...link, url: 'javascript:alert(1)' }],
  }, kinds)
  assert.deepEqual(batch.schedule, [{ ...row, state: 'unknown', place: {} }])
  assert.deepEqual(batch.weather, { observedAt: T, rawText: 'X' }) // inches of mercury are not hPa
  assert.deepEqual([batch.bulletins, batch.links, batch.rejected?.count], [[], [], 5])
  assert.equal(checkBatch({ weather: {} }, kinds).weather, undefined)
})

test('a part of a weather report that cannot be used is left out whole, and the rest stays', () => {
  const weather = (of: object) => checkBatch({ weather: { observedAt: T, ...of } }, ['weather'])
  for (const whole of [gustyFront, clearNight, pressureOnly]) assert.deepEqual(checkBatch({ weather: whole }, ['weather']), { weather: whole })
  assert.deepEqual(weather({ wind: { fromDeg: 400, speedKt: 9 }, visibility: { statuteMi: -1 }, clouds: [{ cover: 'few', baseFt: 900 }, { cover: 'thick' }] }), { weather: { observedAt: T } })
  assert.deepEqual(weather({ wind: { fromDeg: 'VRB', speedKt: 9 }, visibility: 'far', clouds: 'none' }), { weather: { observedAt: T } })
  assert.deepEqual(weather({ wind: { fromDeg: 'variable', speedKt: 3, gustKt: 'x' }, visibility: { statuteMi: 6, orMore: 'yes' }, clouds: [{ cover: 'obscured', baseFt: null }] }).weather,
    { observedAt: T, wind: { fromDeg: 'variable', speedKt: 3 }, visibility: { statuteMi: 6 }, clouds: [{ cover: 'obscured' }] })
})

test('maps: the example files, and what each fault is called', () => {
  assert.deepEqual(checkMap(publicMap, 'public'), { value: publicMap, problems: [] })
  const owner = checkMap(ownerMap, 'private')
  assert.equal(owner.value, ownerMap)
  assert.deepEqual(owner.problems.map((p) => [p.severity, p.path]), [['warning', 'licence']])
  assert.deepEqual(errors(checkMap(ownerMap, 'public')), ['licence', 'use'])
  const tile = (url: unknown, maxZoom: unknown = 16) => errors(checkMap({ ...publicMap, tiles: [{ url, maxZoom }] }, 'public'))
  assert.deepEqual(tile('http://127.0.0.1:81/{z}/{x}/{y}.png'), [])
  for (const url of ['https://example.test/{z}/{x}.png', 'javascript:{z}{x}{y}', 'https://a.test;script-src/{z}/{x}/{y}', undefined]) assert.deepEqual(tile(url), ['tiles[0].url'], url)
  assert.deepEqual(tile('https://example.test/{z}/{x}/{y}', 16.5), ['tiles[0].maxZoom'])
  assert.deepEqual(errors(checkMap(twoLayerMap, 'public')), [])
  assert.deepEqual(tile('https://wms.example/?BBOX={westProjected},{southProjected}'), ['tiles[0].url'])
  const within = (bounds: unknown) => errors(checkMap({ ...publicMap, tiles: [{ ...publicMap.tiles[0]!, bounds }] }, 'public'))
  assert.deepEqual(within([-93, 44, -92, 45]), ['tiles[0].bounds'], 'the first one covers the world')
  for (const wrong of [[-92, 44, -93, 45], [-93, 45, -92, 44], [-93, 44, -92], [-193, 44, -92, 45], ['-93', 44, -92, 45], 'all']) assert.deepEqual(within(wrong), ['tiles[0].bounds'], JSON.stringify(wrong))
  assert.deepEqual(errors(checkMap({ ...publicMap, drawnSurface: { belowM: 0 } }, 'public')), ['drawnSurface.belowM'])
  assert.deepEqual(errors(checkMap({ ...publicMap, drawnSurface: 'sometimes' }, 'public')), ['drawnSurface'])
  assert.deepEqual(errors(checkMap(null, 'public')), [''])
})

test('models: the example files, and what each fault is called', () => {
  assert.deepEqual(checkModel(simplestModel, 'public'), { value: simplestModel, problems: [] })
  assert.deepEqual(checkModel(fullModel, 'private'), { value: fullModel, problems: [] })
  const { licence: _, ...unlicensed } = simplestModel
  assert.deepEqual(errors(checkModel(unlicensed, 'public')), ['licence'])
  const own = checkModel(unlicensed, 'private')
  assert.ok(own.value); assert.equal(own.problems[0]?.severity, 'warning')
  const faults: [object, string][] = [
    [{ file: '../model.glb' }, 'file'], [{ file: 'model.obj' }, 'file'], [{ draws: [] }, 'draws'], [{ draws: [{ type: 'a321', fit: 'exact' }] }, 'draws[0].type'],
    [{ draws: [{ type: 'generic:', fit: 'exact' }] }, 'draws[0].type'], [{ draws: [{ type: 'A321', fit: 'exact', airline: 'DL' }] }, 'draws[0].airline'], [{ noseAxis: 'z' }, 'noseAxis'],
    [{ metresPerUnit: 0 }, 'metresPerUnit'], [{ wheels: [{ at: [0, 0], main: true }] }, 'wheels[0].at'], [{ spinParts: [{ node: 'fan', axis: [0, 0, 0], turnsPerSecond: 1 }] }, 'spinParts[0].axis'],
    [{ kind: 'map' }, 'kind'], [{ modelVersion: 2 }, 'modelVersion'], [{ id: '../x' }, 'id'], [{ credit: ' ' }, 'credit'], [{ sourceUrl: 'javascript:alert(1)' }, 'sourceUrl'],
  ]
  for (const [change, path] of faults) assert.deepEqual(errors(checkModel({ ...simplestModel, ...change }, 'public')), [path])
  const typo = checkModel({ ...simplestModel, noseaxis: '-z' }, 'public')
  assert.ok(typo.value); assert.deepEqual(typo.problems.map((p) => [p.severity, p.path]), [['warning', 'noseaxis']])
  const nested = checkModel({ ...simplestModel, draws: [{ type: 'A321', fit: 'exact', airlines: 'DAL' }] }, 'public')
  assert.ok(nested.value); assert.deepEqual(nested.problems.map((p) => [p.severity, p.path]), [['warning', 'draws[0].airlines']])
})

test('any visual item: the shared part alone, and a kind this version does not know', () => {
  assert.deepEqual(checkVisualItem(publicMap, 'public'), { value: publicMap, problems: [] })
  const lamp = checkVisualItem({ ...publicMap, kind: 'lamp' }, 'public')
  assert.equal(lamp.value, undefined)
  assert.match(lamp.problems[0]!.message, /aircraft or map/)
})
