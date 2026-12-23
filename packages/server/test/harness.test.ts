// The parts of the test harness that belong to the server: createTestApp and the sample sources.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createVirtualClock } from '@msp-live/server'
import type { Fetch, Storage } from '@msp-live/server'
import type { Batch, DevClockReply, FlightsReply, HistoryIndex, PollSource, SourceContext } from '@msp-live/model'
import type { Scenario } from '@msp-live/source-kit'
import { serveIn } from '../../../tests/harness/browser.ts'
import { temporaryFolder } from '../../../tests/harness/folders.ts'
import type { FakeFetch } from '../../../tests/harness/fake-fetch.ts'
import { createLife } from '../../../tests/harness/life.ts'
import { controlledSource, pushedSource, report, routeSource, scenarioSource, scheduleSource, weatherSource } from '../../../tests/harness/sources.ts'
import { createTestApp, testPack } from '../../../tests/harness/test-app.ts'
import type { TestAppOptions } from '../../../tests/harness/test-app.ts'

const T = 1_000_000

function memory(): Storage {
  const files = new Map<string, Uint8Array>()
  return {
    list: () => [...files].map(([name, data]) => ({ name, bytes: data.length })), read: (name) => files.get(name),
    write: (name, data) => { files.set(name, data) }, rename: (from, to) => { files.set(to, files.get(from)!); files.delete(from) }, remove: (name) => { files.delete(name) },
  }
}
const noWeb: FakeFetch = { fetch: async () => assert.fail('a request'), on: () => {}, requests: () => [], mostAtOnce: () => 0 }
const app = (change: TestAppOptions = {}) => createTestApp({ fetch: () => noWeb, storage: memory(), ...change })
function context(change: Partial<SourceContext> = {}): SourceContext {
  return { config: {}, pack: testPack('testfield'), fetch: async () => assert.fail('a request'), signal: new AbortController().signal, now: () => T, log: () => {}, ...change }
}

test('createTestApp starts at the default time, answers through get and post, and closes', async () => {
  const running = await app()
  assert.equal(running.clock.now(), Date.parse('2026-01-15T18:00:00Z'))
  const reply = await running.get<{ error: { code: string } }>('/api/v1/nothing')
  assert.deepEqual([reply.status, reply.body.error.code], [404, 'not-found'])
  assert.equal((await running.post('/api/v1/dev/clock', { advanceMs: 1 })).status, 404)
  await running.advance(5000)
  await running.close()
  await running.close()
})

test('createTestApp never takes the port of a real server', async () => {
  const running = await app({ settings: { server: { allowedHosts: ['a.example'] } } })
  const { port } = await running.listen()
  assert.notEqual(port, 5500)
  await running.close()
})

test('settings and variables are checked as they are for a user', async () => {
  await assert.rejects(app({ env: { PORT: 'x' } }), /PORT/)
  await assert.rejects(app({ settings: { history: { maxMb: -1 } } }), /history\.maxMb/)
})

test('restart and crash keep the clock, the web and the storage, and take changed options', async () => {
  const first = await app({ startMs: T })
  await first.advance(10)
  const second = await first.restart()
  assert.deepEqual([second.clock, second.web, second.storage], [first.clock, first.web, first.storage])
  assert.equal(second.clock.now(), T + 10)
  await assert.rejects(first.listen(), /after close/)
  const other = memory(), third = await second.crash({ storage: other })
  assert.equal(third.storage, other)
  await (await second.listen()).close() // a crash does not close
  await assert.rejects(third.restart({ startMs: 5 }), /goes on/)
  await third.close()
})

test('a life that ended has no timers, writes nothing, says nothing and has its requests cut off', async () => {
  const clock = createVirtualClock(T), storage = memory(), log: string[] = [], seen: string[] = []
  const fetch: Fetch = (_url, { signal }) => new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason))
  })
  const life = createLife({ clock, storage, fetch, log: (line) => { log.push(line) } })
  const init = () => ({ headers: {}, signal: new AbortController().signal })
  life.clock.setTimer(() => { seen.push('a'); life.clock.setTimer(() => seen.push('b'), 1); life.clock.setTimer(() => seen.push('no'), 100) }, 1)
  life.clock.setTimer(() => seen.push('cancelled'), 1)()
  life.storage.write('file', new Uint8Array(1))
  life.log('alive')
  await clock.advance(2)
  const waiting = life.fetch('https://example.test/', init())
  life.end()
  await assert.rejects(waiting)
  await assert.rejects(life.fetch('https://example.test/', init()))
  life.clock.setTimer(() => seen.push('no'), 1)
  life.storage.write('late', new Uint8Array(1)); life.storage.rename('file', 'other'); life.storage.remove('file')
  life.log('dead')
  assert.equal(clock.pendingTimers(), 0)
  await clock.advance(1000)
  assert.deepEqual([seen, log, storage.list()], [['a', 'b'], ['alive'], [{ name: 'file', bytes: 1 }]])
})

test('scenarioSource answers with the scenario at the time of the poll, one source for each receiver', async () => {
  const asked: unknown[] = []
  const scenario = { name: 'two-sources', receivers: [{ id: 'air', partial: true }, { id: 'ground', partial: false }], batch: (t: number, receiver: string) => { asked.push([t, receiver]); return { positions: [] } } } as unknown as Scenario
  const first = scenarioSource(scenario), ground = scenarioSource(scenario, { receiver: 'ground', mayRecord: false, simulated: true, intervalMs: 500 })
  await first.poll(context()); await ground.poll(context())
  assert.deepEqual(asked, [[T, 'air'], [T, 'ground']])
  assert.deepEqual([first.id, first.config, first.simulated, first.terms.mayRecord, first.intervalMs, first.idleIntervalMs], ['scenario', { partial: { type: 'boolean', default: true } }, undefined, true, 2000, 10_000])
  assert.deepEqual([ground.id, ground.config, ground.simulated, ground.terms.mayRecord, ground.intervalMs], ['ground', { partial: { type: 'boolean', default: false } }, true, false, 500])
  assert.throws(() => scenarioSource(scenario, { receiver: 'sea' }), /sea/)
})

test('controlledSource notes each poll, fails while told to, and its answer can be changed', async () => {
  const control = controlledSource(() => ({ positions: [] }), { id: 'mine', provides: ['weather'], staleAfterMs: 9, mayRecord: false })
  assert.deepEqual([control.source.id, control.source.provides, control.source.staleAfterMs, control.source.terms.mayRecord, 'mayRecord' in control.source], ['mine', ['weather'], 9, false, false])
  control.fail = new Error('down')
  await assert.rejects(control.source.poll(context()), /down/)
  control.fail = undefined
  control.answer = (now) => ({ providerNow: now })
  assert.deepEqual(await control.source.poll(context()), { providerNow: T })
  assert.deepEqual(control.polls, [T, T])
})

test('the other kinds fill their own part of a batch', async () => {
  const poll = (source: PollSource): Promise<Batch> => source.poll(context())
  const schedule = scheduleSource(() => []), weather = weatherSource(() => ({ observedAt: T, qnhHpa: 1013 }))
  assert.deepEqual([schedule.source.provides, await poll(schedule.source)], [['schedule'], { schedule: [] }])
  assert.deepEqual([weather.source.provides, await poll(weather.source)], [['weather'], { weather: { observedAt: T, qnhHpa: 1013 } }])
})

test('pushedSource pushes into the open stream, ends it, opens again, and refuses to push to nobody', async () => {
  const pushed = pushedSource({ intervalMs: 5 }), got: Batch[] = []
  assert.equal('intervalMs' in pushed.source, false)
  assert.throws(() => pushed.push({}), /no stream open/)
  const first = pushed.source.stream(context(), (batch) => got.push(batch))
  pushed.push({ providerNow: 1 })
  pushed.end(new Error('cut'))
  await assert.rejects(first, /cut/)
  assert.throws(() => pushed.push({}), /no stream open/)
  const stop = new AbortController()
  const second = pushed.source.stream(context({ signal: stop.signal }), (batch) => got.push(batch))
  pushed.push({ providerNow: 2 })
  stop.abort()
  await second
  assert.throws(() => pushed.end(), /no stream open/)
  assert.deepEqual(got, [{ providerNow: 1 }, { providerNow: 2 }])
})

test('routeSource answers found and unknown; with an address it makes one request for each question', async () => {
  const route = { callsign: 'TST1', origin: { iata: 'AAA' } }
  const quiet = routeSource({ TST1: route })
  assert.deepEqual(await quiet.source.lookup(context(), { callsign: 'TST1' }), { found: route })
  assert.deepEqual(await quiet.source.lookup(context(), { callsign: 'toString' }), { unknown: true })
  assert.deepEqual(quiet.asked, ['TST1', 'toString'])
  const urls: string[] = [], asking = routeSource({ TST1: route }, { url: 'https://routes.test/', id: 'web' })
  const answer = (status: number) => context({ fetch: async (url) => { urls.push(url); return new Response('', { status }) } })
  assert.deepEqual(await asking.source.lookup(answer(200), { callsign: 'TST1' }), { found: route })
  await assert.rejects(asking.source.lookup(answer(503), { callsign: 'TST1' }), /503/)
  assert.deepEqual([asking.source.id, urls], ['web', ['https://routes.test/', 'https://routes.test/']])
})

test('report fills in level flight near the made-up airport, and given values win', () => {
  const plain = report({ aircraftId: 'icao:a00001', observedAt: T }), pack = testPack('testfield')
  assert.ok(Math.abs(plain.lat - pack.center.lat) < 0.2 && plain.lon === pack.center.lon)
  assert.deepEqual([plain.ground, plain.baroRateFpm, plain.altBaroFt], ['air', 0, pack.elevationMslFt + 5000])
  assert.equal(report({ aircraftId: 'icao:a00001', observedAt: T, lat: 1, ground: 'ground' }).lat, 1)
})

test('startServer: a project folder of its own, a clock that is held from the first poll, and history from before', async () => {
  const pages = temporaryFolder('pages'), startMs = T
  writeFileSync(join(pages, 'index.html'), 'the page')
  const seen: number[] = [], { source } = controlledSource((now) => { seen.push(now); return { positions: [report({ aircraftId: 'icao:a00001', observedAt: now })] } }, { intervalMs: 1000 })
  const history = { frames: [{ t: T - 60_000, simulated: false, runwaysInUse: [], aircraft: [] }], movements: [] }
  const server = await serveIn(pages, { sources: [source], startMs, heldClock: true, history, settings: { airport: 'testfield' } })
  try {
    assert.equal(await (await fetch(server.url)).text(), 'the page')
    const get = async <R>(path: string): Promise<R> => await (await fetch(`${server.url}/api/v1/${path}`)).json() as R
    const flights = await get<FlightsReply>('flights')
    assert.deepEqual([flights.serverNow, flights.clockHeld, flights.mode, flights.flights.length], [T, true, 'live', 1])
    assert.equal((await get<HistoryIndex>('history/index')).frames, 2, 'the one from before and the first poll')
    const move = async (body: object): Promise<DevClockReply> => await (await fetch(`${server.url}/api/v1/dev/clock`, { method: 'POST', headers: { origin: server.url }, body: JSON.stringify(body) })).json() as DevClockReply
    const { serverNow, seq } = await move({ advanceMs: 2500 })
    assert.equal(serverNow, T + 2500)
    assert.equal((await get<FlightsReply>('flights')).seq, seq, 'nothing moves by itself')
    await move({ advanceMs: 0, hold: false })
    assert.equal((await get<FlightsReply>('flights')).clockHeld, undefined)
    assert.ok(seen[0] === T)
  } finally { await server.close() }
})
