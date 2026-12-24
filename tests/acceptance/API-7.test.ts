// API-7: "Settings file, each variable, unknown and missing settings. Precedence as written; clear messages." SPEC.md
// section 6, "Settings": a variable wins over the file, the file over the defaults; secrets come only from variables; an
// unknown setting stops the server with a message. Each is judged by what the started server does, not by what was read.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AirportReply, FlightsReply, HistoryIndex, PollSource, Source } from '@msp-live/model'
import { DEFAULT_CONFIG, StartupError, createVirtualClock, loadConfig, start } from '@msp-live/server'
import type { StartOptions, Started, VirtualClock } from '@msp-live/server'
import { acceptance, createFakeFetch, repositoryRoot, temporaryFolder, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { askHttp } from '../fixtures/api.ts'
import { MIN, SEC, START, feed, parkedReport } from '../fixtures/resolving.ts'

const PACK = testPack('testfield')

// A project folder as a user has it, with the settings file or without.
function project(settings?: unknown, file = 'config.json'): string {
  const root = temporaryFolder('api-7')
  for (const name of ['airports', 'visuals']) symlinkSync(join(repositoryRoot, name), join(root, name))
  mkdirSync(join(root, 'sources')); mkdirSync(join(root, 'dist'))
  if (settings !== undefined) writeFileSync(join(root, file), typeof settings === 'string' ? settings : JSON.stringify(settings))
  return root
}
interface Running extends Started { clock: VirtualClock; port: number; log: string[]; polls: number[]; root: string; get<T>(path: string, headers?: Record<string, string>): Promise<{ status: number; body: T }>; post(path: string, body: unknown): Promise<number> }
async function run(check: Check, root: string, env: Record<string, string> = {}, options: Partial<StartOptions> = {}): Promise<Running> {
  const clock = createVirtualClock(START), log: string[] = [], { source, polls } = feed((now) => [parkedReport('icao:a00100', now, PACK, { callsign: 'TST100' })], { intervalMs: 2 * SEC, idleIntervalMs: 10 * SEC })
  const started = await start({ root, sources: [source], epoch: 'e1', args: [], env: { HISTORY_DIR: join(root, 'kept'), PORT: '0', ...env }, clock, fetch: createFakeFetch(clock).fetch, log: (line) => { log.push(line) }, ...options })
  check.after(started.close)
  await clock.settle()
  const port = Number(new URL(started.url).port)
  return {
    ...started, clock, port, log, polls, root,
    async get<T>(path: string, headers: Record<string, string> = {}) {
      const { status, body } = await askHttp(port, path, { headers }), text = body.toString()
      return { status, body: (text.startsWith('{') ? JSON.parse(text) : text) as T }
    },
    async post(path, body) {
      return (await askHttp(port, path, { method: 'POST', headers: { origin: `http://localhost:${port}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status
    },
  }
}
const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)) })
})

acceptance('API-7', 'what is not set has the values the spec names', { samples: 3 }, (check) => {
  const { config, devMode } = loadConfig(undefined, {})
  assert.deepEqual(config, { airport: 'kmsp', server: { port: 5500, bind: '127.0.0.1', allowedHosts: [] }, sources: {}, priority: {}, history: { enabled: true, dir: 'data/history', maxMb: 150, recordWhenIdle: true } })
  assert.deepEqual(DEFAULT_CONFIG, config)
  assert.equal(devMode, false); check.sample()
  assert.deepEqual(loadConfig('{}', {}), { config, devMode }); check.sample()
  // A section that names one thing leaves the rest as it was.
  assert.deepEqual(loadConfig('{"history":{"maxMb":20},"server":{"port":1}}', {}).config, { ...config, server: { ...config.server, port: 1 }, history: { ...config.history, maxMb: 20 } }); check.sample()
})

acceptance('API-7', 'the settings file is obeyed', { samples: 8, timeoutMs: 60_000 }, async (check) => {
  const kept = join(temporaryFolder('api-7-kept'), 'here'), port = await freePort()
  const root = project({ airport: 'testfield', map: 'usgs', server: { port, allowedHosts: ['tower.example'] }, history: { dir: kept, recordWhenIdle: false }, sources: { 'sample-feed': { enabled: true } } })
  const app = await run(check, root, { PORT: '', HISTORY_DIR: '' }) // an empty variable is not set
  assert.equal(app.port, port, 'server.port'); check.sample()
  assert.match(app.log.join('\n'), new RegExp(`http://localhost:${port}\\b`), 'and the address is printed'); check.sample()
  const { body: airport } = await app.get<AirportReply>('/api/v1/airport')
  assert.deepEqual([airport.pack.id, airport.map.id], ['testfield', 'usgs'], 'airport and map'); check.sample()
  assert.deepEqual([(await app.get('/api/v1/airport', { host: 'tower.example' })).status, (await app.get('/api/v1/airport', { host: 'evil.example' })).status], [200, 403], 'server.allowedHosts'); check.sample()
  // recordWhenIdle: one poll at the start, none while nobody looks.
  await app.clock.advance(5 * MIN)
  assert.equal(app.polls.length, 1, 'history.recordWhenIdle'); check.sample()
  app.app.openStream({ send: () => {}, behindBytes: () => 0, close: () => {} })
  await app.clock.advance(3 * MIN)
  assert.ok(app.polls.length > 60)
  assert.ok(existsSync(kept) && readdirSync(kept).some((name) => name.endsWith('.gz')), 'history.dir'); check.sample()
  assert.equal(await app.post('/api/v1/dev/clock', { advanceMs: 1 }), 404, 'development mode is not on by itself'); check.sample()

  const off = await run(check, project({ airport: 'testfield', history: { enabled: false }, sources: { 'sample-feed': { enabled: false } } }))
  await off.clock.advance(MIN)
  assert.deepEqual([off.polls.length, (await off.get<HistoryIndex>('/api/v1/history/index')).body.enabled, (await off.get<FlightsReply>('/api/v1/flights')).body.sources[0]!.state], [0, false, 'off'], 'history.enabled and sources.<id>.enabled'); check.sample()
})

acceptance('API-7', 'each variable wins over the file', { samples: 11, timeoutMs: 60_000 }, async (check) => {
  const wrong = join(temporaryFolder('api-7-wrong'), 'folder'), kept = join(temporaryFolder('api-7-right'), 'folder'), port = await freePort()
  // The file says the opposite of every variable.
  const file = { airport: 'testfield', server: { port: 1, bind: '192.0.2.1', allowedHosts: ['file.example'] }, history: { enabled: true, dir: wrong, maxMb: 1, recordWhenIdle: true } }
  const app = await run(check, project(file), { PORT: String(port), BIND: '127.0.0.1', ALLOWED_HOSTS: 'one.example, two.example', HISTORY_DIR: kept, RECORD: '0', DEV_MODE: '1' })
  assert.equal(app.port, port, 'PORT, and BIND: 192.0.2.1 is no address of this computer'); check.sample()
  const hosts = await Promise.all(['one.example', 'two.example', 'file.example', 'localhost'].map(async (host) => (await app.get('/api/v1/airport', { host })).status))
  assert.deepEqual(hosts, [200, 200, 403, 200], 'ALLOWED_HOSTS takes the place of the list'); check.sample()
  await app.clock.advance(5 * MIN)
  assert.equal(app.polls.length, 1, 'RECORD=0'); check.sample()
  assert.ok(existsSync(kept) && readdirSync(kept).length > 0, 'HISTORY_DIR')
  assert.throws(() => readdirSync(wrong), 'the folder of the file is not made'); check.sample()
  assert.equal(await app.post('/api/v1/dev/outage', { failing: false }), 200, 'DEV_MODE=1'); check.sample()

  const none = await run(check, project(file), { BIND: '127.0.0.1', HISTORY: '0', DEV_MODE: '0' })
  assert.equal((await none.get<HistoryIndex>('/api/v1/history/index')).body.enabled, false, 'HISTORY=0')
  assert.equal(await none.post('/api/v1/dev/outage', { failing: false }), 404, 'DEV_MODE=0'); check.sample()
  // The other way round: a variable can also switch on what the file switches off.
  const on = await run(check, project({ ...file, history: { ...file.history, enabled: false, recordWhenIdle: false } }), { BIND: '127.0.0.1', HISTORY: '1', RECORD: '1' })
  await on.clock.advance(MIN)
  assert.equal((await on.get<HistoryIndex>('/api/v1/history/index')).body.enabled, true, 'HISTORY=1')
  assert.ok(on.polls.length >= 6, 'RECORD=1'); check.sample()
  // HISTORY_MAX_MB is proved in use by HIS-3; here, that it arrives.
  assert.deepEqual([loadConfig(JSON.stringify(file), { HISTORY_MAX_MB: '80' }).config.history.maxMb, loadConfig(JSON.stringify(file), {}).config.history.maxMb], [80, 1]); check.sample()

  // CONFIG_PATH: another file, in place of config.json and not on top of it.
  const root = project({ airport: 'kmsp', map: 'usgs' })
  writeFileSync(join(root, 'other.json'), '{"airport":"testfield"}')
  const elsewhere = join(temporaryFolder('api-7-elsewhere'), 'mine.json')
  writeFileSync(elsewhere, '{"airport":"testfield","map":"plain"}')
  for (const path of ['other.json', elsewhere]) {
    const other = (await (await run(check, root, { CONFIG_PATH: path })).get<AirportReply>('/api/v1/airport')).body
    assert.deepEqual([other.pack.id, other.map.id], ['testfield', 'plain'], path); check.sample()
  }
  // The old variables that source settings replaced do nothing.
  const old = await run(check, project({ airport: 'testfield' }), { FEED_URLS: 'https://feed.example/', BOARD: '1' })
  assert.deepEqual((await old.get<FlightsReply>('/api/v1/flights')).body.sources.map((s) => s.id), ['sample-feed']); check.sample()
})

const needy = (seen: unknown[] = []): PollSource => ({
  ...feed(() => []).source, id: 'needy', name: 'Needy',
  config: { address: { type: 'url', required: true }, every: { type: 'number', default: 5 }, key: { type: 'secret', env: 'NEEDY_KEY' } },
  poll: async ({ config }) => { seen.push({ ...config }); return { positions: [] } },
})

acceptance('API-7', 'a source gets its settings, and its secret from the environment alone', { samples: 4 }, async (check) => {
  const seen: unknown[] = [], settings = (values: object) => ({ airport: 'testfield', sources: { needy: values } })
  await run(check, project(settings({ address: 'https://one.example/' })), { NEEDY_KEY: 'k-1' }, { sources: [needy(seen)] })
  const [{ address, every, key }] = seen as [{ address: string; every: number; key?: string }]
  assert.deepEqual([seen.length, address, every, key], [1, 'https://one.example/', 5, 'k-1']); check.sample()
  seen.length = 0
  await run(check, project(settings({ address: 'https://one.example/', every: 9 })), {}, { sources: [needy(seen)] })
  const [got] = seen as { every: number; key?: string }[]
  assert.deepEqual([got!.every, got!.key], [9, undefined]); check.sample()
  await assert.rejects(run(check, project(settings({ address: 'https://one.example/', key: 'k-2' })), {}, { sources: [needy()] }),
    (error) => error instanceof StartupError && error.message.includes('needy') && error.message.includes('key') && !error.message.includes('k-2'), 'a secret in the file is refused, and not repeated'); check.sample()
  // Without its address it is off, not a reason to stop: nobody asked for it.
  const app = await run(check, project({ airport: 'testfield' }), {}, { sources: [needy()] })
  assert.equal((await app.get<FlightsReply>('/api/v1/flights')).body.sources[0]!.state, 'off')
  assert.ok(app.log.some((line) => line.includes('needy') && line.includes('address')), `the terminal says why: ${app.log.join(' | ')}`); check.sample()
})

acceptance('API-7', 'what cannot be used stops the start, in a sentence that names it', { samples: 32, timeoutMs: 60_000 }, async (check) => {
  const refuses = async (settings: unknown, env: Record<string, string>, names: string[], options: Partial<StartOptions> = {}): Promise<void> => {
    const root = project(settings), what = JSON.stringify([settings, env])
    let started: Started | undefined
    try { started = await run(check, root, env, options) } catch (error) {
      assert.ok(error instanceof StartupError, `${what}: ${String(error)}`)
      for (const name of names) assert.ok(error.message.includes(name), `${what}: "${error.message}" does not name ${name}`)
      assert.ok(!/\n\s+at /.test(error.message), what); check.sample()
    }
    assert.equal(started, undefined, `${what} was taken`)
  }
  const testfield = { airport: 'testfield' }
  // Unknown, at every level. The message gives the whole path.
  await refuses({ ...testfield, prot: 1 }, {}, ['prot'])
  await refuses({ ...testfield, server: { prot: 1 } }, {}, ['server.prot'])
  await refuses({ ...testfield, history: { maxMB: 1 } }, {}, ['history.maxMB'])
  await refuses({ ...testfield, merge: { switchAfter: 1 } }, {}, ['merge.switchAfter'])
  await refuses({ ...testfield, priority: { planes: [] } }, {}, ['priority.planes'])
  await refuses({ ...testfield, priority: { positions: ['sample-feed', 'ghost'] } }, {}, ['ghost'])
  await refuses({ ...testfield, sources: { ghost: { enabled: true } } }, {}, ['ghost'])
  await refuses({ ...testfield, sources: { 'sample-feed': { speed: 1 } } }, {}, ['sample-feed', 'speed'])
  await refuses({ ...testfield, sources: { ghost: { enabled: true } } }, {}, ['ghost'], { sources: [needy()] })
  await refuses({ ...testfield, map: 'atlantis' }, {}, ['atlantis', 'plain', 'usgs'])
  await refuses({ airport: 'atlantis' }, {}, ['atlantis'])
  // Of the wrong kind.
  await refuses({ ...testfield, server: { port: 'high' } }, {}, ['server.port'])
  await refuses({ ...testfield, server: { port: 70_000 } }, {}, ['server.port'])
  await refuses({ ...testfield, server: { allowedHosts: 'tower.example' } }, {}, ['server.allowedHosts'])
  await refuses({ ...testfield, history: { enabled: 'no' } }, {}, ['history.enabled'])
  await refuses({ ...testfield, history: { maxMb: 0 } }, {}, ['history.maxMb'])
  await refuses({ ...testfield, history: [] }, {}, ['history'])
  await refuses({ ...testfield, sources: { 'sample-feed': { enabled: 'yes' } } }, {}, ['sample-feed', 'enabled'])
  await refuses({ airport: '../airports/testfield' }, {}, ['airport'])
  await refuses('{ "airport": "testfield", ', {}, ['JSON'])
  await refuses('[]', {}, ['settings'])
  for (const [name, value] of [['PORT', 'http'], ['PORT', '65536'], ['HISTORY', 'off'], ['RECORD', 'no'], ['DEV_MODE', 'yes'], ['HISTORY_MAX_MB', '0'], ['HISTORY_MAX_MB', 'big']] as const) await refuses(testfield, { [name]: value }, [name])
  await refuses(testfield, { CONFIG_PATH: 'gone.json' }, ['gone.json'])
  // Missing, though the source was asked for.
  const only = (source: Source): Partial<StartOptions> => ({ sources: [source] })
  await refuses({ ...testfield, sources: { needy: { enabled: true } } }, {}, ['needy', 'address'], only(needy()))
  await refuses({ ...testfield, sources: { needy: { enabled: true, address: 'not an address' } } }, {}, ['needy', 'address'], only(needy()))
  await refuses({ ...testfield, sources: { needy: { enabled: true, address: 'https://one.example/', every: 'often' } } }, {}, ['needy', 'every'], only(needy()))
})

acceptance('API-7', 'npm start prints that sentence, no stack, and ends with 1', { samples: 2, timeoutMs: 60_000 }, async (check) => {
  for (const [settings, name] of [[{ airport: 'testfield', history: { maxMB: 1 } }, 'history.maxMB'], [{ airport: 'atlantis' }, 'atlantis']] as const) {
    const child = spawn(process.execPath, [join(repositoryRoot, 'packages/server/src/main.ts')], { env: { PATH: process.env['PATH'] ?? '', PORT: '0', HISTORY: '0', CONFIG_PATH: join(project(settings), 'config.json') } })
    check.after(() => { child.kill() })
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => { out += chunk }); child.stderr.on('data', (chunk: Buffer) => { out += chunk })
    const code = await Promise.race([new Promise<number | null>((resolve) => child.on('exit', resolve)), new Promise<'still running'>((resolve) => { setTimeout(() => resolve('still running'), 25_000).unref() })])
    assert.equal(code, 1, out)
    assert.ok(out.includes(name), out)
    assert.ok(out.trim().split('\n').length === 1 && !out.includes('.ts:'), out); check.sample()
  }
})
