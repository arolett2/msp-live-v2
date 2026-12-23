// SRC-4: "A sample plugin of each mode is added as a folder, then removed. Its data appears and goes with no change outside
// its folder and settings; each Kind is covered." And the refusals SPEC.md section 6 promises for a folder that is wrong.
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AirportInfoReply, Batch, ConfigValues, FlightDetail, FlightsReply, Kind, Source } from '@msp-live/model'
import { StartupError, configureSources, createVirtualClock, findSources, loadConfig, start } from '@msp-live/server'
import type { ConfiguredSource, FoundSource } from '@msp-live/server'
import { acceptance, createFakeFetch, repositoryRoot, temporaryFolder } from '../harness/index.ts'
import { START, runScheduler, webSource } from '../fixtures/scheduler.ts'

const KINDS: Kind[] = ['positions', 'schedule', 'route', 'weather', 'bulletins', 'links']

// Three plugins as an author would write them: one file in one folder, importing only the source kit. Between them they
// deliver every kind.
const common = `terms: { attribution: 'Invented', use: 'any', mayRecord: true, mayRedistribute: true }, limits: { minRequestGapMs: 100, maxConcurrent: 1, timeoutMs: 3000 }`
const SAMPLES: Record<string, string> = {
  'sample-poll': `
import { defineSource } from '@msp-live/source-kit'
import type { SourceContext } from '@msp-live/model'
import { departure } from './rows.ts'
export default defineSource({
  interfaceVersion: 1, id: 'sample-poll', name: 'Sample poll', provides: ['positions', 'schedule', 'links'], mode: 'poll', intervalMs: 2000, idleIntervalMs: 10000, ${common},
  config: { word: { type: 'string', default: 'plain' }, address: { type: 'url', required: true }, key: { type: 'secret', env: 'SAMPLE_KEY' } },
  async poll({ fetch, config, now, pack }: SourceContext) {
    const reply = await fetch(String(config.address), { headers: { key: String(config.key) } })
    if (!reply.ok) throw new Error('no')
    return {
      positions: [{ aircraftId: 'icao:4b1a01', observedAt: now(), lat: pack.center.lat + 0.05, lon: pack.center.lon, ground: 'air', altBaroFt: pack.elevationMslFt + 3000, groundSpeedKt: 180, trackDeg: 0, baroRateFpm: 1500, callsign: 'DAL101' }],
      schedule: [departure(now())],
      links: [{ id: 'sample', label: String(config.word), kind: 'page', url: 'https://sample.example/page', opensIn: 'tab' }],
    }
  },
})`,
  'sample-stream': `
import { defineSource } from '@msp-live/source-kit'
import type { Batch, SourceContext } from '@msp-live/model'
export default defineSource({
  interfaceVersion: 1, id: 'sample-stream', name: 'Sample stream', provides: ['weather', 'bulletins'], mode: 'stream', ${common},
  async stream({ now, signal }: SourceContext, emit: (batch: Batch) => void) {
    emit({ weather: { observedAt: now(), qnhHpa: 1003.4, rawText: 'SAMPLE REPORT' } })
    emit({ bulletins: [{ channel: 'combined', code: 'K', issuedAt: now(), updatedAt: now(), text: 'SAMPLE INFORMATION KILO' }] })
    await new Promise((done) => signal.addEventListener('abort', done))
  },
})`,
  'sample-lookup': `
import { defineSource } from '@msp-live/source-kit'
import type { SourceContext } from '@msp-live/model'
export default defineSource({
  interfaceVersion: 1, id: 'sample-lookup', name: 'Sample lookup', provides: ['route'], mode: 'lookup', ${common},
  cache: { foundMs: 3600000, unknownMs: 3600000, errorMs: 60000 },
  async lookup({ pack }: SourceContext, { callsign }: { callsign: string }) {
    return callsign === 'TST202' ? { found: { callsign, origin: { icao: pack.icao, ...(pack.iata ? { iata: pack.iata } : {}) }, destination: { iata: 'BBB' } } } : { unknown: true }
  },
})`,
}
// A second file of the first plugin: a plugin may have as many as it likes.
const ROWS = `import type { ScheduleRow } from '@msp-live/model'
export const departure = (now: number): ScheduleRow => ({ rowId: 'd1', direction: 'departure', airlineCode: 'DL', flightNumber: 101, place: { iata: 'BBB', city: 'Beta' }, scheduledAt: now - 600000, gate: 'G7', state: 'departed' })`

function addSamples(dir: string): void {
  for (const [id, code] of Object.entries(SAMPLES)) { mkdirSync(join(dir, id), { recursive: true }); writeFileSync(join(dir, id, 'index.ts'), code) }
  writeFileSync(join(dir, 'sample-poll', 'rows.ts'), ROWS)
}
const ADDRESS = 'https://sample.example/feed'
const settings = { sources: { 'sample-poll': { address: ADDRESS, word: 'chosen' } } }
const env = { SAMPLE_KEY: 's3cret' }
const configure = (found: FoundSource[], values: object = {}, variables: Record<string, string> = {}): ConfiguredSource[] => {
  const { config } = loadConfig(JSON.stringify(values), variables)
  return configureSources(found, config, variables)
}
const kindsIn = (batch: Batch): Kind[] => KINDS.filter((kind) => {
  const value = (batch as Partial<Record<Kind, unknown>>)[kind]
  return Array.isArray(value) ? value.length > 0 : value !== undefined
})

acceptance('SRC-4', 'a plugin of each mode works as soon as its folder is there, and is gone with it', { samples: 12 }, async (check) => {
  const dir = temporaryFolder('src-4'), sources = join(dir, 'sources'), plugins = join(dir, 'plugins')
  mkdirSync(sources)
  assert.deepEqual(await findSources([sources, plugins]), [], 'a missing plugins folder is normal'); check.sample()
  addSamples(plugins)
  mkdirSync(join(plugins, 'visuals', 'map'), { recursive: true }) // no plugin: passed over
  writeFileSync(join(plugins, 'owner.config.json'), '{}')

  const found = await findSources([sources, plugins])
  assert.deepEqual(found.map((f) => `${f.source.id} ${f.source.mode}`).sort(), ['sample-lookup lookup', 'sample-poll poll', 'sample-stream stream']); check.sample()
  const ready = configure(found, settings, env)
  assert.deepEqual(ready.map((s) => [s.source.id, s.secrets]).sort(), [['sample-lookup', []], ['sample-poll', ['s3cret']], ['sample-stream', []]], 'its secret is known, to be kept out of the log')
  const run = await runScheduler(ready, { web: (web) => { web.on(ADDRESS, { body: 'x' }) } })
  await run.clock.advance(6000)
  const arrived = new Map<Kind, string>()
  for (const { source, batch } of run.batches) for (const kind of kindsIn(batch)) arrived.set(kind, source)
  const route = await run.scheduler.lookup('sample-lookup', 'TST202')
  assert.ok('found' in route && route.found.destination?.iata === 'BBB')
  arrived.set('route', 'sample-lookup')
  for (const kind of KINDS) { assert.ok(arrived.has(kind), `${kind} arrived`); check.sample() }
  assert.deepEqual(await run.scheduler.lookup('sample-lookup', 'TST999'), { unknown: true }); check.sample()
  const polled = run.batches.filter((b) => b.source === 'sample-poll')
  assert.equal(polled.length, 4, 'every 2 s, as the plugin says')
  assert.equal(polled[0]!.batch.links![0]!.label, 'chosen', 'its own setting reached it')
  assert.ok(run.web.requests().every((r) => Object.entries(r.headers).some(([k, v]) => k.toLowerCase() === 'key' && v === 's3cret')), 'and its secret'); check.sample()
  run.scheduler.stop()

  // Taken away one at a time: the others stay.
  rmSync(join(plugins, 'sample-stream'), { recursive: true })
  const fewer = await runScheduler(configure(await findSources([sources, plugins]), { sources: { 'sample-poll': { address: ADDRESS } } }, env), { web: (web) => { web.on(ADDRESS, { body: 'x' }) } })
  await fewer.clock.advance(6000)
  assert.deepEqual([...new Set(fewer.batches.flatMap((b) => kindsIn(b.batch)))].sort(), ['links', 'positions', 'schedule']); check.sample()
  assert.equal(fewer.batches.find((b) => b.source === 'sample-poll')!.batch.links![0]!.label, 'plain', 'a setting left out has its default')
  assert.deepEqual(fewer.scheduler.health().map((h) => h.id).sort(), ['sample-lookup', 'sample-poll'])
  fewer.scheduler.stop()
  rmSync(plugins, { recursive: true })
  assert.deepEqual(await findSources([sources, plugins]), [])
  // Settings for a plugin that is gone are a mistake worth naming.
  assert.throws(() => configure([], settings), (e) => e instanceof StartupError && e.message.includes('sample-poll')); check.sample()
})

const refuses = (run: () => unknown, ...words: string[]): void => assert.throws(run, (error) => {
  assert.ok(error instanceof StartupError, `a StartupError, not ${String(error)}`)
  for (const word of words) assert.ok(error.message.includes(word), `"${error.message}" names ${word}`)
  return true
})
const foundAs = (source: Source, folder = source.id): FoundSource => ({ folder, source })

acceptance('SRC-4', 'a plugin that cannot be used stops the start, by name', { samples: 13 }, async (check) => {
  const dir = temporaryFolder('src-4-wrong')
  for (const [id, code] of [['no-syntax', 'export default {'], ['no-default', 'export const source = 1'], ['no-source', 'export default 7']] as const) {
    mkdirSync(join(dir, id, id), { recursive: true })
    writeFileSync(join(dir, id, id, 'index.ts'), code)
    await assert.rejects(findSources([join(dir, id)]), (error) => error instanceof StartupError && error.message.includes(id), id); check.sample()
  }
  const needy = webSource('needy', { config: { address: { type: 'url', required: true }, count: { type: 'number' }, key: { type: 'secret', env: 'NEEDY_KEY', required: true } } })
  refuses(() => configure([foundAs(webSource('twin'), 'one'), foundAs(webSource('twin'), 'two')]), 'twin'); check.sample()
  refuses(() => configure([foundAs({ ...webSource('old'), interfaceVersion: 2 as 1 })]), 'old'); check.sample()
  refuses(() => configure([foundAs(needy)], { sources: { needy: { enabled: true } } }, { NEEDY_KEY: 'k' }), 'needy', 'address'); check.sample()
  refuses(() => configure([foundAs(needy)], { sources: { needy: { enabled: true, address: 'http://192.0.2.1/' } } }), 'needy'); check.sample()
  refuses(() => configure([foundAs(needy)], { sources: { needy: { address: 'http://192.0.2.1/', count: 'many' } } }, { NEEDY_KEY: 'k' }), 'needy', 'count'); check.sample()
  refuses(() => configure([foundAs(needy)], { sources: { needy: { adress: 'http://192.0.2.1/' } } }), 'needy', 'adress'); check.sample()
  // A secret in the settings file is refused: it comes from the environment only.
  refuses(() => configure([foundAs(needy)], { sources: { needy: { key: 'k' } } }), 'needy', 'key'); check.sample()
  refuses(() => configure([foundAs(webSource('real'))], { sources: { ghost: { enabled: true } } }), 'ghost'); check.sample()
  refuses(() => configure([foundAs(webSource('real'))], { priority: { positions: ['real', 'phantom'] } }), 'phantom'); check.sample()
  refuses(() => configure([foundAs(webSource('real')), foundAs({ ...webSource('madeup'), simulated: true })], { sources: { madeup: { enabled: true } } }), 'madeup'); check.sample()
})

acceptance('SRC-4', 'what is on, off, standby and partial without settings, and with them', { samples: 9 }, (check) => {
  const of = (source: Source, values?: ConfigValues, variables: Record<string, string> = {}): ConfiguredSource =>
    configure([foundAs(source)], values ? { sources: { [source.id]: values } } : {}, variables)[0]!
  const flags = ({ enabled, standby, partial }: ConfiguredSource): boolean[] => [enabled, standby, partial]
  const plain = webSource('plain-one'), needy = webSource('needy', { config: { address: { type: 'url', required: true } } })
  const spare = webSource('spare', { config: { standby: { type: 'boolean', default: true }, partial: { type: 'boolean', default: true } } })
  const doubtful: Source = { ...plain, terms: { ...plain.terms, use: 'unconfirmed' } }
  const is = (source: ConfiguredSource, expected: boolean[]): void => { assert.deepEqual(flags(source), expected); check.sample() }
  is(of(plain), [true, false, false])
  is(of(plain, { enabled: false, standby: true, partial: true }), [false, true, true])
  is(of(spare), [true, true, true])
  is(of(spare, { standby: false, partial: false }), [true, false, false])
  is(of(needy), [false, false, false])
  is(of(needy, { address: 'http://192.0.2.1/' }), [true, false, false])
  is(of(doubtful), [false, false, false])
  is(of(doubtful, { enabled: true }), [true, false, false])
  is(of({ ...plain, simulated: true }), [false, false, false])
})

acceptance('SRC-4', 'seen from the page: every kind arrives through the API, and goes when the folder does', { samples: 12, step: 4, timeoutMs: 60_000 }, async (check) => {
  const root = temporaryFolder('src-4-root'), plugins = join(root, 'plugins')
  mkdirSync(join(root, 'sources'))
  for (const name of ['airports', 'visuals']) symlinkSync(join(repositoryRoot, name), join(root, name))
  const write = (sources: object): void => writeFileSync(join(root, 'config.json'), JSON.stringify({ airport: 'kmsp', server: { port: 0 }, map: 'plain', history: { enabled: false }, sources }))
  const untouched = readdirSync(root).sort()

  const open = async () => {
    const clock = createVirtualClock(START), web = createFakeFetch(clock)
    web.on(ADDRESS, { body: 'x' })
    const started = await start({ root, epoch: 'e1', args: [], env, clock, fetch: web.fetch, log: () => {} })
    check.after(() => started.close())
    const get = async <T>(target: string): Promise<T> => {
      const reply = await started.app.handle({ method: 'GET', target, headers: { host: 'localhost' } })
      assert.equal(reply.status, 200, target)
      return JSON.parse(typeof reply.body === 'string' ? reply.body : new TextDecoder().decode(reply.body)) as T
    }
    const flight = async () => (await get<FlightDetail>('/api/v1/flights/icao:4b1a01')).flight
    await clock.advance(6000)
    return { clock, started, flight, flights: (await get<FlightsReply>('/api/v1/flights')).flights, info: await get<AirportInfoReply>('/api/v1/airport/info') }
  }

  addSamples(plugins)
  write(settings.sources)
  const withThem = await open()
  assert.deepEqual(withThem.flights.map((f) => f.aircraftId), ['icao:4b1a01']); check.sample()
  const { schedule } = await withThem.flight()
  assert.ok(schedule.state === 'known' && schedule.source === 'sample-poll' && schedule.value.row.gate === 'G7', JSON.stringify(schedule)); check.sample()
  assert.ok(withThem.info.weather.state === 'known' && withThem.info.weather.value.qnhHpa === 1003.4 && withThem.info.weather.source === 'sample-stream'); check.sample()
  assert.deepEqual(withThem.info.bulletins.map((b) => [b.value.code, b.source]), [['K', 'sample-stream']]); check.sample()
  assert.ok(withThem.info.links.some((l) => l.label === 'chosen' && l.url === 'https://sample.example/page')); check.sample()
  await withThem.started.close()

  // Without the listing, the answer about the route comes from the lookup plugin.
  rmSync(plugins, { recursive: true })
  mkdirSync(join(plugins, 'sample-lookup'), { recursive: true })
  writeFileSync(join(plugins, 'sample-lookup', 'index.ts'), SAMPLES['sample-lookup']!)
  mkdirSync(join(plugins, 'sample-traffic'))
  writeFileSync(join(plugins, 'sample-traffic', 'index.ts'), SAMPLES['sample-poll']!.replaceAll('sample-poll', 'sample-traffic').replace("import { departure } from './rows.ts'\n", '')
    .replace("'positions', 'schedule', 'links'", "'positions'").replace(/ {6}schedule: .*\n {6}links: .*\n/, '').replace('DAL101', 'TST202'))
  write({ 'sample-traffic': { address: ADDRESS } })
  const looked = await open()
  await looked.flight() // selecting it asks for its route
  await looked.clock.advance(2000)
  const { route } = await looked.flight()
  assert.ok(route.state === 'known' && route.source === 'sample-lookup' && route.value.destination?.iata === 'BBB', JSON.stringify(route)); check.sample()
  await looked.started.close()

  rmSync(plugins, { recursive: true })
  write({})
  const without = await open()
  assert.deepEqual(without.flights, []); check.sample()
  assert.deepEqual([without.info.weather.state === 'unknown' && without.info.weather.reason, without.info.bulletinsState], ['source-off', 'source-off']); check.sample()
  assert.deepEqual(without.info.bulletins, []); check.sample()
  assert.ok(!without.info.links.some((l) => l.url.includes('sample.example'))); check.sample()
  assert.ok(!JSON.stringify([without.flights, without.info]).includes('sample-')); check.sample()
  assert.deepEqual(readdirSync(root).filter((name) => name !== 'config.json').sort(), untouched, 'nothing else was written'); check.sample()
})
