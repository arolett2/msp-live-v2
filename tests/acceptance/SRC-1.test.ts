// SRC-1: "Every plugin against good, bad-row, wrong-format, slow, oversized, 429 and 500 replies. Good rows survive; bad
// ones are counted; errors are typed; a paged reply is all or nothing."
// All replies are invented, in the public formats of the providers. No provider is contacted.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { BadPayload } from '@msp-live/model'
import type { AirportPack, Batch, ConfigValues, LookupSource, PollSource, PositionReport, Source, SourceContext } from '@msp-live/model'
import { aircraftIdFrom, checkSource, readNumber, readReadsb, readText } from '@msp-live/source-kit'
import type { ConformanceCase, SavedReply } from '@msp-live/source-kit'
import { acceptance, repositoryRoot, testPack } from '../harness/index.ts'
import { START, ask, webSource } from '../fixtures/scheduler.ts'

const MB = 1024 * 1024, HOUR = 3_600_000
const load = async (id: string): Promise<Source> => ((await import(join(repositoryRoot, 'sources', id, 'index.ts'))) as { default: Source }).default
const json = (value: unknown, more: Omit<SavedReply, 'body'> = {}): (() => SavedReply) => () => ({ body: JSON.stringify(value), ...more })
const html = '<!doctype html><html><title>Down for maintenance</title></html>'

// ---------------------------------------------------------------- invented replies

const row = (hex: string, more: object = {}): object => ({ hex, flight: 'TST101  ', lat: 45.1, lon: 7.2, alt_baro: 5000, gs: 210, track: 90, seen_pos: 0.4, type: 'adsb_icao', ...more })
const GOOD = [row('4b1a01'), row('4b1a02', { alt_baro: 'ground', gs: 0 }), row('4b1a03', { flight: undefined, gs: undefined, track: undefined })]
// Eight that cannot be used: not a row, no id, or no believable place.
const BAD = [null, 7, 'x', { lat: 45.1, lon: 7.2 }, row('4b1a11', { lat: 'north' }), row('4b1a12', { lat: 91 }), row('4b1a13', { lon: -181 }), row('4b1a14', { lat: null })]
const mixed = [BAD[0], GOOD[0], ...BAD.slice(1, 5), GOOD[1], ...BAD.slice(5), GOOD[2]]

const metarOf = (pack: AirportPack, more: object = {}): object => ({
  icaoId: pack.icao, obsTime: (START - 7 * 60_000) / 1000, reportTime: '2026-01-15T18:00:00.000Z', temp: 4, dewp: -1, wdir: 250, wspd: 9, visib: '10+',
  altim: 1003.4, metarType: 'METAR', rawOb: `METAR ${pack.icao} 151753Z 25009KT 10SM CLR 04/M01 A2963`, ...more,
})
const routeReply = { response: { flightroute: { callsign: 'TST101', airline: { name: 'Test Air', icao: 'TST', iata: 'T9' },
  origin: { iata_code: 'AAA', icao_code: 'XAAA', name: 'Alpha Field', municipality: 'Alpha' }, destination: { iata_code: 'BBB', icao_code: 'XBBB', name: 'Beta Field', municipality: 'Beta' } } } }
// As data/generate-jsons.py of adsblol/vrs-standing-data writes it.
const airport = (icao: string, iata: string, name: string, location: string): object => ({ name, icao, iata, location, countryiso2: 'XX', lat: 45, lon: 7, alt_feet: 1000, alt_meters: 304.8 })
const routeFile = { callsign: 'TST101', number: '101', airline_code: 'TST', airport_codes: 'XAAA-XBBB', _airport_codes_iata: 'AAA-BBB', _airports: [airport('XAAA', 'AAA', 'Alpha Field', 'Alpha'), airport('XBBB', 'BBB', 'Beta Field', 'Beta')] }

// What goes wrong in the same way for everyone. `body`: a good reply, which must not be used when the status says no.
const failures = (body: string, padded: (bytes: number) => string): ConformanceCase[] => [
  { name: 'HTTP 500 with a good body', replies: () => ({ status: 500, body }), expect: { fails: 'http-error' } },
  { name: 'HTTP 503 with a page', replies: () => ({ status: 503, body: html }), expect: { fails: 'http-error' } },
  { name: 'HTTP 429 with a good body', replies: () => ({ status: 429, headers: { 'Retry-After': '30' }, body }), expect: { fails: 'rate-limited' } },
  { name: 'a page in place of JSON', replies: () => ({ body: html }), expect: { fails: 'bad-payload' } },
  { name: 'JSON cut short', replies: () => ({ body: body.slice(0, -3) }), expect: { fails: 'bad-payload' } },
  { name: 'nothing', replies: () => ({ body: '' }), expect: { fails: 'bad-payload' } },
  { name: 'no answer', replies: () => ({ body: '', never: true }), expect: { fails: 'timeout' } },
  { name: '21 MB', replies: () => ({ body: padded(21 * MB) }), expect: { fails: 'bad-payload' } },
]
const slow = (body: string, timeoutMs: number, right: ConformanceCase['expect']): ConformanceCase[] => [
  { name: 'just in time', replies: () => ({ body, afterMs: timeoutMs - 200 }), expect: right },
  { name: 'just too late', replies: () => ({ body, afterMs: timeoutMs + 200 }), expect: { fails: 'timeout' } },
]
const pad = (body: string) => (bytes: number): string => body + ' '.repeat(bytes - body.length) // still good JSON

function positionCases(list: 'ac' | 'aircraft', now: number): ConformanceCase[] {
  const body = JSON.stringify({ now, [list]: GOOD }), right = { rows: 3, rejected: 0 }
  return [
    { name: 'good', replies: () => ({ body }), expect: right },
    { name: 'an empty sky', replies: json({ now, [list]: [] }), expect: { rows: 0, rejected: 0 } },
    { name: 'bad rows among good ones', replies: json({ now, [list]: mixed }), expect: { rows: 3, rejected: BAD.length } },
    { name: 'only bad rows', replies: json({ now, [list]: BAD }), expect: { rows: 0, rejected: BAD.length } },
    ...[{ now }, { now, [list]: {} }, { now, [list]: null }, { now, planes: GOOD }, [], null, 'busy', 7].map((wrong, i): ConformanceCase =>
      ({ name: `wrong format ${i + 1}: ${JSON.stringify(wrong).slice(0, 30)}`, replies: json(wrong), expect: { fails: 'bad-payload' } })),
    { name: '19 MB', replies: () => ({ body: pad(body)(19 * MB) }), expect: right },
    ...slow(body, 3000, right), ...failures(body, pad(body)),
  ]
}

interface Plan { config?: ConfigValues; cases: ConformanceCase[] }
const plans = (pack: AirportPack): Record<string, Plan> => {
  const metar = JSON.stringify([metarOf(pack)]), route = JSON.stringify(routeReply), file = JSON.stringify(routeFile)
  return {
    // The provider's clock is in seconds at adsb.fi and in a receiver's own file, in milliseconds at adsb.lol (old feeds.mjs:83).
    'adsb-fi': { cases: positionCases('aircraft', START / 1000) },
    'adsb-lol': { cases: positionCases('ac', START) },
    'readsb-local': { config: { url: 'http://192.0.2.10/data/aircraft.json' }, cases: positionCases('aircraft', START / 1000 + 0.3) },
    metar: { cases: [
      { name: 'good', replies: () => ({ body: metar }), expect: { rows: 1, rejected: 0 } },
      { name: 'a bad row before a good one', replies: json([7, metarOf(pack)]), expect: { rows: 1, rejected: 1 } },
      { name: 'no report', replies: json([]), expect: { rows: 0, rejected: 0 } },
      { name: 'wrong format', replies: json({ error: 'busy' }), expect: { fails: 'bad-payload' } },
      ...failures(metar, pad(metar)),
    ] },
    adsbdb: { cases: [
      { name: 'good', replies: () => ({ body: route }), expect: { found: true } },
      { name: 'a route without an airline', replies: json({ response: { flightroute: { ...routeReply.response.flightroute, airline: null } } }), expect: { found: true } },
      { name: 'unknown, as 404', replies: json({ response: 'unknown callsign' }, { status: 404 }), expect: { found: false } },
      { name: 'unknown, as 200', replies: json({ response: 'unknown callsign' }), expect: { found: false } },
      // "Could not answer" is not "unknown", which would be kept for 6 hours.
      { name: 'wrong format', replies: json([]), expect: { fails: 'bad-payload' } },
      ...slow(route, 6000, { found: true }), ...failures(route, pad(route)),
    ] },
    'vrs-routes': { cases: [
      { name: 'good', replies: () => ({ body: file }), expect: { found: true } },
      { name: 'airports of which it knows no more', replies: json({ ...routeFile, _airports: [] }), expect: { found: true } },
      { name: 'unknown, as 404 with a page', replies: () => ({ status: 404, body: html }), expect: { found: false } },
      { name: 'there and back under one callsign', replies: json({ ...routeFile, airport_codes: 'XAAA-XBBB-XAAA' }), expect: { found: false } },
      { name: 'wrong format', replies: json([]), expect: { fails: 'bad-payload' } },
      ...slow(file, 6000, { found: true }), ...failures(file, pad(file)),
    ] },
    // It asks nobody. The arrival scenario is one aircraft; the empty one is none.
    simulator: { config: { scenario: 'arrival', seed: 7 }, cases: [{ name: 'one aircraft', replies: () => assert.fail('the simulator made a request'), expect: { rows: 1, rejected: 0 } }] },
  }
}

acceptance('SRC-1', 'every public plugin passes the conformance test', { samples: 90, timeoutMs: 120_000 }, async (check) => {
  const pack = testPack('testfield'), all = plans(pack)
  const folders = readdirSync(join(repositoryRoot, 'sources'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  assert.deepEqual(folders.sort(), Object.keys(all).sort(), 'every folder in sources/ has its cases here')
  for (const id of folders) {
    const source = await load(id), { config, cases } = all[id]!
    assert.equal(source.id, id)
    const results = await checkSource(source, { pack, now: START, cases, ...(config ? { config } : {}) })
    assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${id}, ${r.name}: ${r.message}`), [])
    for (const { name } of cases) { assert.ok(results.some((r) => r.name === name), `${id}: ${name} was run`); check.sample() }
  }
})

// ---------------------------------------------------------------- plugins that are wrong on purpose

const REPLY = { rows: [{ id: '4b1a01' }, { id: '4b1a02' }, { id: 7 }, { id: '4b1a03' }], next: true }, LAST = { rows: [{ id: '4b1a04' }] }
const places = (rows: { id: unknown }[]): PositionReport[] => rows.map(({ id }) => ({ aircraftId: `icao:${id as string}`, observedAt: START, lat: 45, lon: 7, ground: 'air' }))
const usable = (rows: { id: unknown }[]) => rows.filter((r) => typeof r.id === 'string')
const batchOf = (rows: { id: unknown }[]): Batch => {
  const good = usable(rows), bad = rows.length - good.length
  return { positions: places(good), ...(bad ? { rejected: { count: bad, sample: 'no id' } } : {}) }
}
type Reply = { rows: { id: unknown }[]; next?: boolean }
const page = async (ctx: SourceContext, n: number): Promise<Reply> => await ask(ctx, `https://sample.example/list?page=${n}`) as unknown as Reply
const both = async (ctx: SourceContext) => { const first = await page(ctx, 1); return [...first.rows, ...(first.next ? (await page(ctx, 2)).rows : [])] }

const sample = (poll: PollSource['poll'], more: Partial<PollSource> = {}): PollSource => ({ ...webSource('sample', { poll, limits: { minRequestGapMs: 500 } }), ...more })
const pages = (url: string): SavedReply => ({ body: JSON.stringify(url.endsWith('page=1') ? REPLY : LAST) })
const CASES: ConformanceCase[] = [
  { name: 'both pages', replies: pages, expect: { rows: 4, rejected: 1 } },
  { name: 'the second page fails', replies: (url) => url.endsWith('page=1') ? pages(url) : { status: 500, body: 'no' }, expect: { fails: 'http-error' } },
  { name: 'the second page never comes', replies: (url) => url.endsWith('page=1') ? pages(url) : { body: '', never: true }, expect: { fails: 'timeout' } },
  { name: 'refused', replies: () => ({ status: 429, body: 'no' }), expect: { fails: 'rate-limited' } },
  { name: 'both pages again', replies: pages, expect: { rows: 4, rejected: 1 } },
]

acceptance('SRC-1', 'the conformance test reports plugins that are wrong on purpose, and only those', { samples: 12 }, async (check) => {
  const problems = async (source: Source): Promise<string[]> => (await checkSource(source, { pack: testPack('testfield'), now: START, cases: CASES })).filter((r) => !r.ok).map((r) => `${r.name}: ${r.message}`)
  // Remembers the first answer. Keyed on `config`, each app has its own; in a plain variable, two apps share it.
  const kept = new WeakMap<ConfigValues, Batch>()
  let shared: Batch | undefined
  const right: Record<string, PollSource> = {
    plain: sample(async (ctx) => batchOf(await both(ctx))),
    'memory for each config object': sample(async (ctx) => { const batch = kept.get(ctx.config) ?? batchOf(await both(ctx)); kept.set(ctx.config, batch); return batch }),
  }
  const wrong: Record<string, PollSource> = {
    'drops good rows with the bad': sample(async (ctx) => { const rows = await both(ctx); return usable(rows).length === rows.length ? batchOf(rows) : { positions: [], rejected: { count: rows.length, sample: 'no id' } } }),
    'does not count what it drops': sample(async (ctx) => ({ positions: places(usable(await both(ctx))) })),
    'gives half of a paged reply': sample(async (ctx) => { const first = await page(ctx, 1); return batchOf([...first.rows, ...await page(ctx, 2).then((p) => p.rows, () => [])]) }),
    'calls a failure an empty sky': sample(async (ctx) => { try { return batchOf(await both(ctx)) } catch { return { positions: [] } } }),
    'ignores its signal': sample(async (ctx) => { try { return batchOf(await both(ctx)) } catch (error) { if (ctx.signal.aborted) await new Promise(() => {}); throw error } }),
    'shares state between two config objects': sample(async (ctx) => shared ??= batchOf(await both(ctx))),
    'has another interface version': sample(async (ctx) => batchOf(await both(ctx)), { interfaceVersion: 2 as 1 }),
    'has no time-out': sample(async (ctx) => batchOf(await both(ctx)), { limits: { minRequestGapMs: 500, maxConcurrent: 1 } as PollSource['limits'] }),
    'provides something unknown': sample(async (ctx) => batchOf(await both(ctx)), { provides: ['positions', 'rumours' as 'links'] }),
  }
  for (const [name, source] of Object.entries(right)) { assert.deepEqual(await problems(source), [], name); check.sample() }
  for (const [name, source] of Object.entries(wrong)) { assert.ok((await problems(source)).length > 0, `not reported: ${name}`); check.sample() }
  // Shared state shows also when every reply is good, so that no failing case gives it away.
  shared = undefined
  const alone = await checkSource(wrong['shares state between two config objects']!, { pack: testPack('testfield'), now: START, cases: CASES.slice(0, 1) })
  assert.ok(alone.some((r) => !r.ok), 'not reported: shared state, with good replies only'); check.sample()
})

// ---------------------------------------------------------------- what the plugins read

const context = (source: Source, pack: AirportPack, reply: unknown, config: ConfigValues = {}): { ctx: SourceContext; asked: string[] } => {
  const asked: string[] = []
  return { asked, ctx: { config, pack, signal: new AbortController().signal, now: () => START + 800, log: () => {}, fetch: async (url) => { asked.push(url); return new Response(JSON.stringify(reply)) } } }
}

acceptance('SRC-1', 'rows are cleaned as the old server did', { samples: 27 }, async (check) => {
  const read = (rows: unknown[], now: number = START / 1000): Batch => readReadsb({ now, aircraft: rows }, { sourceId: 'feed', list: 'aircraft' })
  const one = (values: object): PositionReport => { const { positions, rejected } = read([{ hex: '4b1a01', lat: 45.1, lon: 7.2, ...values }]); assert.equal(rejected?.count ?? 0, 0); assert.equal(positions?.length, 1); return positions![0]! }
  await check.row('P-A02', () => {
    // Everything as text, as some feeds send it.
    assert.deepEqual(one({ hex: ' 4B1A01 ', flight: ' TST101 ', lat: '45.1', lon: ' 7.2', alt_baro: '3000', alt_geom: '3150', gs: '210.5', track: '91', true_heading: '89.5', baro_rate: '-640', geom_rate: '-600',
      seen_pos: '1.5', squawk: 1200, category: 'A3', r: 'T-EST1', t: 'A320', desc: 'AIRBUS A-320', ownOp: 'TEST AIR', type: 'adsb_icao' }), {
      aircraftId: 'icao:4b1a01', observedAt: START - 1500, lat: 45.1, lon: 7.2, ground: 'air', altBaroFt: 3000, altGeomHaeFt: 3150, baroRateFpm: -640, geomRateFpm: -600,
      groundSpeedKt: 210.5, trackDeg: 91, trueHeadingDeg: 89.5, method: 'adsb', callsign: 'TST101', registration: 'T-EST1', typeCode: 'A320', category: 'A3', squawk: '1200', description: 'AIRBUS A-320', operator: 'TEST AIR',
    })
    check.sample()
    // Missing and unreadable values are absent, never 0, '' or null; the row stays.
    const bare = one({ alt_baro: 'high', gs: 'NaN', track: '', true_heading: null, baro_rate: {}, flight: '   ', r: '', t: null, squawk: undefined, alt_geom: '1e999' })
    for (const field of ['altBaroFt', 'altGeomHaeFt', 'groundSpeedKt', 'trackDeg', 'trueHeadingDeg', 'baroRateFpm', 'callsign', 'registration', 'typeCode', 'squawk']) { assert.ok(!(field in bare), field); check.sample() }
    assert.deepEqual([bare.ground, bare.observedAt], ['unknown', START], 'no height proves nothing; no age is the age of the reply')
    // Zero is a value.
    const zero = one({ alt_baro: 0, gs: 0, track: 0, baro_rate: '0', seen_pos: 0 })
    assert.deepEqual([zero.altBaroFt, zero.groundSpeedKt, zero.trackDeg, zero.baroRateFpm, zero.ground], [0, 0, 0, 0, 'air']); check.sample()
    const down = one({ alt_baro: 'ground', gs: 12 })
    assert.deepEqual([down.ground, 'altBaroFt' in down], ['ground', false]); check.sample()

    // Bad positions go, one by one; the edges of the world stay.
    const batch = read(mixed)
    assert.deepEqual(batch.positions!.map((p) => p.aircraftId), ['icao:4b1a01', 'icao:4b1a02', 'icao:4b1a03'])
    assert.equal(batch.rejected!.count, BAD.length)
    assert.ok(batch.rejected!.sample.length > 0 && batch.rejected!.sample.length <= 200, 'one short sample'); check.sample()
    for (const [lat, lon, kept] of [[90, 180, true], [-90, -180, true], [90.01, 0, false], [0, 180.01, false], [0, 0, true], [Infinity, 0, false], ['', 7, false], [true, 7, false]] as const) {
      assert.equal(read([{ hex: '4b1a01', lat, lon }]).positions!.length, kept ? 1 : 0, `${lat}, ${lon}`); check.sample()
    }
    // Ids in any case are one aircraft; ids that are not ICAO's stay apart from those that are.
    assert.equal(aircraftIdFrom('A1B2C3', 'feed'), 'icao:a1b2c3')
    assert.equal(aircraftIdFrom(' a1B2c3 ', 'feed'), 'icao:a1b2c3')
    assert.match(aircraftIdFrom('~2B3C4D', 'feed')!, /^local:feed:~?2b3c4d$/)
    for (const nothing of ['', '  ', undefined, null, 7, {}]) assert.equal(aircraftIdFrom(nothing, 'feed'), undefined)
    check.sample()
  })

  for (const [type, method] of [['adsb_icao', 'adsb'], ['adsr_icao', 'adsr'], ['mode_s', 'mode-s'], ['mlat', 'mlat'], ['tisb_icao', 'tisb'], ['tisb_other', 'tisb'], ['adsc', 'other']] as const) assert.equal(one({ type }).method, method, type)
  check.sample()
  assert.deepEqual([read([]).providerNow, read([], START).providerNow], [START, START], 'seconds or milliseconds'); check.sample()
  for (const wrong of [undefined, null, [], {}, { now: 1, ac: [] }, { now: 1, aircraft: 'none' }]) assert.throws(() => readReadsb(wrong, { sourceId: 'feed', list: 'aircraft' }), BadPayload)
  // Without the reply's clock the age of a row is unknown. That is a reply we cannot use, or rows of unknown age; never an empty sky.
  const noClock = (): number => { try { return readReadsb({ aircraft: GOOD }, { sourceId: 'feed', list: 'aircraft' }).positions?.length ?? 0 } catch (error) { if (error instanceof BadPayload) return GOOD.length; throw error } }
  assert.equal(noClock(), GOOD.length, 'an unusable reply is not an empty sky')
  check.sample()
  assert.deepEqual([readNumber('12.5'), readNumber(' 7 '), readNumber(0), readNumber(''), readNumber(' '), readNumber('7 ft'), readNumber(NaN), readNumber(null), readNumber(true)], [12.5, 7, 0, undefined, undefined, undefined, undefined, undefined, undefined])
  assert.deepEqual([readText(' a '), readText(''), readText('  '), readText(null), readText(undefined)], ['a', undefined, undefined, undefined, undefined]); check.sample()
})

acceptance('SRC-1', 'each plugin asks the right address and passes on what the reply says', { samples: 6 }, async (check) => {
  const pack = testPack('testfield')
  for (const [id, list, now, config] of [['adsb-fi', 'aircraft', START / 1000, {}], ['adsb-lol', 'ac', START, {}], ['readsb-local', 'aircraft', START / 1000, { url: 'http://192.0.2.10/data/aircraft.json' }]] as const) {
    const source = await load(id) as PollSource, { ctx, asked } = context(source, pack, { now, [list]: [row('4B1A01', { seen_pos: 2 }), 7] }, { ...config })
    const batch = await source.poll(ctx)
    assert.deepEqual([batch.providerNow, batch.positions!.length, batch.positions![0]!.aircraftId, batch.positions![0]!.observedAt, batch.rejected!.count], [START, 1, 'icao:4b1a01', START - 2000, 1], id)
    assert.equal(asked.length, 1)
    if (id === 'readsb-local') assert.equal(asked[0], config.url)
    if (id === 'adsb-lol') { // old server/feeds.mjs:12
      const [, lat, lon, dist] = /^https:\/\/api\.adsb\.lol\/v2\/point\/(-?[\d.]+)\/(-?[\d.]+)\/(\d+)$/.exec(asked[0]!) ?? assert.fail(asked[0])
      assert.ok(Math.abs(Number(lat) - pack.center.lat) < 0.001 && Math.abs(Number(lon) - pack.center.lon) < 0.001 && Number(dist) === pack.range.feedNm)
    }
    check.sample()
  }

  const metar = await load('metar') as PollSource, weather = context(metar, pack, [metarOf(pack)]), said = (await metar.poll(weather.ctx)).weather!
  assert.deepEqual([said.observedAt, said.qnhHpa, said.rawText], [START - 7 * 60_000, 1003.4, `METAR ${pack.icao} 151753Z 25009KT 10SM CLR 04/M01 A2963`])
  assert.equal(new URL(weather.asked[0]!).hostname, 'aviationweather.gov')
  assert.ok(weather.asked[0]!.includes(pack.icao), 'the pack says whose weather'); check.sample()
  // Another airport's air pressure would make every height wrong, and so would yesterday's.
  const of = async (...rows: object[]) => (await metar.poll(context(metar, pack, rows).ctx)).weather
  const other = metarOf(pack, { icaoId: 'XXXX', altim: 980 }), older = metarOf(pack, { obsTime: (START - 67 * 60_000) / 1000, altim: 990 })
  assert.equal(await of(other), undefined, 'the report of another airport is not used')
  for (const rows of [[other, metarOf(pack)], [older, metarOf(pack)], [metarOf(pack), older]]) assert.equal((await of(...rows))?.qnhHpa, 1003.4, 'our own, and the newest')
  check.sample()

  const adsbdb = await load('adsbdb') as LookupSource, route = context(adsbdb, pack, routeReply)
  assert.deepEqual(await adsbdb.lookup(route.ctx, { callsign: 'TST101' }), { found: { callsign: 'TST101', airline: 'Test Air',
    origin: { iata: 'AAA', icao: 'XAAA', name: 'Alpha Field', city: 'Alpha' }, destination: { iata: 'BBB', icao: 'XBBB', name: 'Beta Field', city: 'Beta' } } })
  assert.deepEqual(route.asked, ['https://api.adsbdb.com/v0/callsign/TST101']); check.sample()

  const vrs = await load('vrs-routes') as LookupSource, list = context(vrs, pack, routeFile)
  assert.deepEqual(await vrs.lookup(list.ctx, { callsign: 'TST101' }), { found: { callsign: 'TST101',
    origin: { iata: 'AAA', icao: 'XAAA', name: 'Alpha Field', city: 'Alpha' }, destination: { iata: 'BBB', icao: 'XBBB', name: 'Beta Field', city: 'Beta' } } })
  assert.deepEqual(list.asked, ['https://vrs-standing-data.adsb.lol/routes/TS/TST101.json']); check.sample()
})

acceptance('SRC-1', 'each plugin declares what the table of sources says', { samples: 7 }, async (check) => {
  // SPEC.md, "Sources to build".
  const of = async (id: string) => { const source = await load(id); check.sample(); return source }
  const fi = await of('adsb-fi') as PollSource, lol = await of('adsb-lol') as PollSource, local = await of('readsb-local') as PollSource
  const metar = await of('metar') as PollSource, adsbdb = await of('adsbdb') as LookupSource, vrs = await of('vrs-routes') as LookupSource, simulator = await of('simulator')
  for (const source of [fi, lol]) {
    assert.deepEqual([source.intervalMs, source.idleIntervalMs, source.limits.minRequestGapMs, source.limits.timeoutMs], [2000, 10_000, 1000, 3000], source.id)
    assert.deepEqual(source.provides, ['positions'])
  }
  assert.ok(fi.terms.mayRecord && !fi.terms.mayRedistribute && ['personal', 'non-commercial'].includes(fi.terms.use) && fi.terms.attribution && fi.terms.attributionUrl, 'credit and link')
  const on = (source: Source, field: 'standby' | 'partial'): unknown => { const f = source.config?.[field]; return f?.type === 'boolean' ? f.default ?? false : false }
  assert.deepEqual([on(fi, 'standby'), on(lol, 'standby'), on(local, 'standby')], [false, true, false])
  assert.deepEqual([on(fi, 'partial'), on(lol, 'partial'), on(local, 'partial')], [false, false, true])
  assert.equal(local.intervalMs, 1000)
  const address = local.config?.url
  assert.ok(address?.type === 'url' && address.required === true && address.default === undefined, 'off until given an address')
  assert.deepEqual([metar.provides, metar.intervalMs], [['weather'], 10 * 60_000])
  assert.deepEqual([adsbdb.mode, adsbdb.limits.maxConcurrent, adsbdb.limits.timeoutMs, adsbdb.cache, adsbdb.terms.use], ['lookup', 2, 6000, { foundMs: 6 * HOUR, unknownMs: 6 * HOUR, errorMs: 60_000 }, 'unconfirmed'])
  assert.deepEqual([vrs.mode, vrs.limits.maxConcurrent, vrs.limits.minRequestGapMs, vrs.limits.timeoutMs, vrs.cache, vrs.terms.use], ['lookup', 1, 250, 6000, { foundMs: 6 * HOUR, unknownMs: 6 * HOUR, errorMs: 60_000 }, 'any'])
  assert.equal(simulator.simulated, true)
  assert.ok([fi, lol, local, metar, adsbdb, vrs].every((s) => s.simulated === undefined))
})
