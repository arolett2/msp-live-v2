import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeHistoryFrame } from '@msp-live/model'
import type { AircraftId, ApiError, Envelope, Flight, FlightDetail, FlightsReply, Ms, StreamMessage } from '@msp-live/model'
import { StartupError, createHistoryStore, createMemoryStorage, createVirtualClock, decodeEvents, isPlayable, start } from '@msp-live/server'
import type { Started } from '@msp-live/server'
import simulator from '../../sources/simulator/index.ts'
import { acceptance, createFakeFetch, createTestApp, repositoryRoot, temporaryFolder, testPack } from '../harness/index.ts'
import type { Check, FakeFetch, TestAppOptions, TestReply } from '../harness/index.ts'
import { HOUR, MIN, SEC, feed } from '../fixtures/resolving.ts'
import { randomFrame, randomFrom } from '../fixtures/recording.ts'
import { contentOf, flightsOf, gapsBetween, good, indexOf, rangeOf, readRange, refused, scenarios, timeless } from '../fixtures/replay.ts'

const START = Date.UTC(2026, 0, 15, 18)

// ---------------------------------------------------------------- starting as a user does

interface Attempt { started?: Started; error?: unknown; web: FakeFetch; dir: string; historyDir: string; clock: ReturnType<typeof createVirtualClock>; untouched(): void }
// The project folder with the repository's own sources and airports, and settings and a history folder of its own.
const attempt = async (check: Check, settings: object, args: string[] = []): Promise<Attempt> => {
  const dir = temporaryFolder('api-5'), historyDir = join(dir, 'recorded')
  mkdirSync(join(dir, 'plugins'))
  for (const name of ['airports', 'visuals', 'sources']) symlinkSync(join(repositoryRoot, name), join(dir, name))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ airport: 'kmsp', server: { port: 0 }, map: 'plain', history: { dir: historyDir }, ...settings }))
  const names = readdirSync(dir).sort(), clock = createVirtualClock(START), web = createFakeFetch(clock)
  web.on(/./, { status: 503 }) // a provider would be asked here, and must not be
  const outcome = await start({ root: dir, epoch: 'e1', args, env: {}, clock, fetch: web.fetch, log: () => {} }).then((started) => ({ started }), (error: unknown) => ({ error }))
  if ('started' in outcome) check.after(() => outcome.started.close())
  return {
    ...outcome, web, dir, historyDir, clock,
    untouched() {
      assert.deepEqual(readdirSync(dir).filter((name) => name !== 'recorded').sort(), names, 'something was written in the project folder')
      assert.deepEqual(existsSync(historyDir) ? readdirSync(historyDir) : [], [], 'something was written in the history folder')
    },
  }
}

acceptance('API-5', 'made-up traffic beside a real source of positions stops the start', { samples: 5 }, async (check) => {
  const cases: [string, object][] = [
    ['beside adsb-fi, which is on by itself', { simulator: { enabled: true } }],
    ['beside a real one that is only a standby', { simulator: { enabled: true }, 'adsb-fi': { enabled: false } }],
    ['beside the own receiver', { simulator: { enabled: true }, 'adsb-fi': { enabled: false }, 'adsb-lol': { enabled: false }, 'readsb-local': { enabled: true, url: 'http://127.0.0.1:9/' } }],
  ]
  for (const [how, sources] of cases) {
    const settings = structuredClone(sources) as Record<string, Record<string, unknown>>
    if (settings['readsb-local']) {
      // The name of its address setting is the plugin's own choice.
      const { default: receiver } = await import(new URL('../../sources/readsb-local/index.ts', import.meta.url).href) as { default: { config?: Record<string, { type: string }> } }
      const address = Object.entries(receiver.config ?? {}).find(([, field]) => field.type === 'url')?.[0]
      assert.ok(address, 'readsb-local has an address setting')
      settings['readsb-local'] = { enabled: true, [address]: 'http://127.0.0.1:9/' }
    }
    const { started, error, web, untouched } = await attempt(check, { sources: settings })
    assert.ok(!started, `${how}: it started`)
    assert.ok(error instanceof StartupError, `${how}: ${String(error)}`)
    assert.ok(error.message.includes('simulator'), `${how}: "${error.message}" does not name the source`)
    assert.deepEqual(web.requests(), [], how)
    untouched()
    check.sample()
  }
  // Alone it may run from the settings too, beside sources of other kinds.
  const alone = await attempt(check, { sources: { simulator: { enabled: true, scenario: 'thin' }, 'adsb-fi': { enabled: false }, 'adsb-lol': { enabled: false } } })
  assert.ok(alone.started, String(alone.error))
  await alone.clock.advance(2 * MIN)
  const { mode, scenario, flights } = await ask<FlightsReply>(alone.started, '/api/v1/flights')
  assert.deepEqual([mode, scenario, flights.length > 10], ['simulated', 'thin', true]); check.sample()
  await alone.started.close()
  alone.untouched(); check.sample()
})

const ask = async <T>({ app }: Started, target: string): Promise<T> => {
  const reply = await app.handle({ method: 'GET', target, headers: { host: 'localhost' } })
  assert.equal(reply.status, 200, target)
  return JSON.parse(typeof reply.body === 'string' ? reply.body : new TextDecoder().decode(reply.body)) as T
}

acceptance('API-5', '--simulate: no other source, no request, nothing on disk, and every reply says so', { samples: 40, timeoutMs: 90_000 }, async (check) => {
  // Settings that would use every public source, as a copy that is in daily use may have.
  const run = await attempt(check, { sources: { 'adsb-fi': { enabled: true }, 'adsb-lol': { enabled: true }, metar: { enabled: true }, adsbdb: { enabled: true } } }, ['--simulate', 'rush', '--seed', '7'])
  assert.ok(run.started, String(run.error))
  const { started, clock } = run, messages: StreamMessage[] = []
  let rest = ''
  check.after(started.app.openStream({ send(text) { const read = decodeEvents(rest + text); rest = read.rest; messages.push(...read.messages) }, behindBytes: () => 0, close() {} }))
  await clock.advance(5 * MIN)
  const { flights } = await ask<FlightsReply>(started, '/api/v1/flights')
  assert.ok(flights.length > 100, `${flights.length} aircraft`)
  const marked = ({ mode, scenario }: Envelope, what: string): void => { assert.deepEqual([mode, scenario], ['simulated', 'rush'], what); check.sample() }
  const now = clock.now()
  for (const target of ['airport', 'airport/info', 'flights', `flights/${flights[0]!.aircraftId}`, 'history/index', `history?from=${now - MIN}&to=${now}`, 'history/flights', 'visuals', 'sources']) marked(await ask<Envelope>(started, `/api/v1/${target}`), target)
  assert.ok(messages.length > 100 && messages[0]!.type === 'snapshot')
  for (const message of messages) marked(message, `stream ${message.type}`)
  for (const flight of flights) for (const fact of [flight.route, flight.schedule, flight.gate]) assert.ok(fact.state === 'unknown' && fact.reason === 'simulated', `${flight.aircraftId}: ${JSON.stringify(fact)}`)

  // It has a history, in memory, marked frame by frame and flight by flight.
  const get = { get: async <T>(target: string): Promise<TestReply<T>> => ({ status: 200, headers: {}, body: await ask<T>(started, target) }) }
  const index = await indexOf(get), listed = await flightsOf(get), range = await rangeOf(get, START, now)
  assert.ok(index.enabled && index.frames >= 40 && index.simulatedFrames === index.frames)
  assert.ok(range.frames.length === index.frames && range.frames.every((f) => f.simulated))
  assert.ok(listed.flights.length >= 10 && listed.flights.every((m) => m.simulated && /\.s(\.partial)?$/.test(m.id)))
  for (const flight of decodeHistoryFrame(range, 20).flights) for (const fact of [flight.route, flight.schedule, flight.gate]) assert.ok(fact.state === 'unknown' && fact.reason === 'simulated')
  check.sample(3)

  await started.close()
  assert.deepEqual(run.web.requests(), [])
  run.untouched(); check.sample()
})

// ---------------------------------------------------------------- the disk

const madeUp = (scenario: string): Pick<TestAppOptions, 'sources' | 'settings'> => ({ sources: [simulator], settings: { sources: { simulator: { enabled: true, scenario } } } })

acceptance('API-5', 'a simulated run writes nothing, and neither shows nor changes what was recorded before', { samples: 4 }, async (check) => {
  const empty = await createTestApp({ startMs: START, ...madeUp('thin') })
  empty.viewer()
  await empty.advance(3 * MIN)
  assert.ok((await indexOf(empty)).frames > 20)
  const again = await empty.restart()
  await again.advance(2 * MIN)
  await again.close()
  assert.deepEqual(empty.storage.list(), []); check.sample()

  // Switched on for an hour in a copy that has a record of its own.
  const storage = createMemoryStorage(), before = createHistoryStore({ pack: testPack('testfield'), clock: createVirtualClock(START), storage, maxMb: 150, log: () => {} })
  for (let t = START - 30 * HOUR; t <= START; t += 10 * MIN) before.add(randomFrame(t, 2, randomFrom(t), testPack('testfield'), START - 30 * HOUR))
  before.flush()
  const files = contentOf(storage)
  assert.ok(Object.keys(files).length > 20)
  const app = await createTestApp({ startMs: START + 2 * HOUR, storage, ...madeUp('thin') })
  await app.advance(3 * MIN)
  const index = await indexOf(app)
  assert.ok(index.frames > 0 && index.simulatedFrames === index.frames && index.from! >= START + 2 * HOUR, 'the real record shows'); check.sample()
  assert.deepEqual((await rangeOf(app, START - 10 * MIN, START)).frames, []); check.sample()
  await app.close()
  assert.deepEqual(contentOf(storage), files); check.sample() // not even what is over 24 hours old by now
})

// ---------------------------------------------------------------- made-up history beside live traffic

const NAMES = ['arrival', 'departure', 'rush'] as const
// Length and spacing from the old app's server/http.mjs:66-80; both ends have a frame.
const SHAPE = { arrival: { ms: 330 * SEC, everyMs: SEC, frames: 331 }, departure: { ms: 150 * SEC, everyMs: SEC, frames: 151 }, rush: { ms: HOUR, everyMs: 5 * SEC, frames: 721 } }

for (const packId of ['kmsp', 'testfield'] as const) acceptance('API-5', `a made-up arrival, departure and rush on request while live traffic goes on (${packId})`, { samples: 22, timeoutMs: 180_000 }, async (check) => {
  const pack = testPack(packId)
  // Two servers with the same traffic; one is asked for made-up history.
  const run = async () => {
    const traffic = scenarios([['thin', 5], ['touch-and-go', 5]], pack, START), source = feed((now) => traffic.rows(now), { intervalMs: 2000 })
    const app = await createTestApp({ pack: packId, startMs: START, sources: [source.source] })
    check.after(() => app.close())
    return { app, source, viewer: app.viewer() }
  }
  const asked = await run(), left = await run(), { app } = asked
  for (const { app } of [asked, left]) await app.advance(3 * MIN + 700) // not on a whole second
  const now = app.clock.now(), whole = Math.floor(now / SEC) * SEC, firstFrom = new Map<string, Ms>()
  for (const name of NAMES) {
    const { ms, everyMs, frames } = SHAPE[name], index = await indexOf(app, name), { flights, enabled, ...envelope } = await flightsOf(app, name)
    for (const reply of [index, envelope]) assert.deepEqual([reply.mode, reply.scenario, reply.airport, reply.serverNow], ['simulated', name, pack.id, now], name)
    assert.deepEqual([index.enabled, enabled, index.from, index.to, index.frames, index.simulatedFrames], [true, true, whole - ms, whole, frames, frames], name); check.sample()
    firstFrom.set(name, index.from!)
    const range = await rangeOf(app, Math.max(index.from!, whole - 30 * MIN), whole, name)
    assert.deepEqual([range.mode, range.scenario], ['simulated', name])
    assert.ok(range.frames.every((f) => f.simulated), name)
    assert.ok(gapsBetween(range.frames.map((f) => f.t)).every((gap) => gap === everyMs), `${name}: a frame each ${everyMs} ms`); check.sample()
    assert.ok(flights.length > 0 && flights.every((m) => m.simulated && /\.s(\.partial)?$/.test(m.id) && m.t >= index.from! && m.t <= whole), name); check.sample()
    for (const flight of decodeHistoryFrame(range, range.frames.length - 1).flights) for (const fact of [flight.route, flight.schedule, flight.gate]) assert.ok(fact.state === 'unknown' && fact.reason === 'simulated', name)
    refused(await app.get<ApiError>(`/api/v1/history?from=${whole - 30 * MIN - 1}&to=${whole}&simulation=${name}`), `${name}, too long`, 400); check.sample()

    if (name === 'rush') {
      // An hour of it, busy from the first frame: the ten minutes in which it fills up are thrown away.
      const early = await rangeOf(app, index.from!, index.from! + 10 * MIN, name)
      assert.ok(readRange(early)[0]!.aircraft.size > 60, `${readRange(early)[0]!.aircraft.size} aircraft in the first frame`)
      // Those that were there all the time have had their callsigns since then.
      const oldest = Math.min(...[...readRange(early)[0]!.aircraft.values()].flatMap((a) => a.identity.callsign?.asOf ?? []))
      assert.ok(Math.abs(index.from! - 10 * MIN - oldest) <= 5 * SEC, `simulated from ${(index.from! - oldest) / SEC} s before the first frame, not from ten minutes`)
      assert.ok(early.frames[0]!.runwaysInUse.length > 0, 'nobody has landed or taken off before the first frame')
      for (const direction of ['arrival', 'departure'] as const) assert.ok(flights.filter((m) => m.direction === direction && !m.partial).length > 50, `${direction}s in an hour of rush`)
      assert.ok(flights.some((m) => m.t < index.from! + 3 * MIN)); check.sample()
    } else {
      // One flight, on the airport's usual runway, that a camera can use.
      assert.deepEqual(flights.map((m) => [m.direction, m.partial, m.runway, isPlayable(m)]), [[name, false, pack.simulator.defaultRunway, true]])
      assert.deepEqual(name === 'arrival' ? [index.lastPlayableArrival, index.lastPlayableDeparture] : [index.lastPlayableDeparture, index.lastPlayableArrival], [flights[0], undefined])
      const shown = (t: Ms): Flight => {
        const i = range.frames.findIndex((f) => f.t === t), found = decodeHistoryFrame(range, i).flights.find((f) => f.aircraftId === flights[0]!.aircraftId)
        assert.ok(found, `${name}: its aircraft is not there`)
        return found
      }
      const start = shown(range.frames[0]!.t), end = shown(whole)
      if (name === 'arrival') assert.deepEqual([start.position.ground, end.position.ground, end.landedHere, end.role.value], ['air', 'ground', true, 'ground'])
      else assert.deepEqual([start.position.ground, end.position.ground, end.liftedOffHere, end.role.value], ['ground', 'air', true, 'departing'])
      check.sample()
    }
  }
  // A name it does not have must not be answered with real traffic.
  for (const name of ['thin', 'two-sources', 'RUSH', '__proto__', 'rush,arrival']) for (const target of ['history/index?', 'history/flights?', `history?from=${now - MIN}&to=${now}&`]) refused(await app.get<ApiError>(`/api/v1/${target}simulation=${name}`), `${target} ${name}`, 400, 404)
  check.sample()

  // Kept half an hour: the same one while it lasts, then a new one that ends at its own time.
  for (const { app } of [asked, left]) await app.advance(29 * MIN)
  for (const name of NAMES) assert.equal((await indexOf(app, name)).from, firstFrom.get(name), `${name}: another one after 29 minutes`)
  for (const { app } of [asked, left]) await app.advance(2 * MIN)
  const later = Math.floor(app.clock.now() / SEC) * SEC
  for (const name of NAMES) assert.equal((await indexOf(app, name)).to, later, `${name}: still the old one after 31 minutes`)
  check.sample(2)

  // Live: every message, every poll, every reply and every file as on the server that was not asked.
  await Promise.all([asked, left].map(({ app }) => app.advance(MIN)))
  assert.deepEqual(asked.viewer.messages, left.viewer.messages)
  assert.ok(asked.viewer.messages.length > 500 && asked.viewer.messages.every((m) => m.mode === 'live' && m.scenario === undefined)); check.sample()
  assert.deepEqual(asked.source.polls, left.source.polls); check.sample()
  const [mine, others] = await Promise.all([asked, left].map(async ({ app }) => [await indexOf(app), await flightsOf(app), await rangeOf(app, START, START + 30 * MIN), good(await app.get<FlightsReply>('/api/v1/flights'), 'flights')] as const))
  assert.deepEqual(mine, others)
  const [index, listed, range] = mine!
  assert.ok(index.mode === 'live' && index.frames > 300 && index.simulatedFrames === 0 && listed.flights.length >= 2)
  assert.ok(range.frames.every((f) => !f.simulated) && listed.flights.every((m) => !m.simulated && !m.id.includes('.s'))); check.sample()
  await Promise.all([asked.app.close(), left.app.close()])
  assert.deepEqual(contentOf(asked.app.storage), contentOf(left.app.storage))
  assert.ok(asked.app.storage.list().length >= 2); check.sample()
})

acceptance('API-5', 'made-up history is there with history switched off, and in a simulated run it goes by its own name', { samples: 4 }, async (check) => {
  const off = await createTestApp({ startMs: START, settings: { history: { enabled: false } } }), simulating = await createTestApp({ startMs: START, ...madeUp('thin') })
  for (const app of [off, simulating]) {
    check.after(() => app.close())
    await app.advance(10 * SEC)
    const index = await indexOf(app, 'departure'), listed = await flightsOf(app, 'departure')
    assert.deepEqual([index.mode, index.scenario, index.enabled, index.frames, listed.enabled, listed.flights.length], ['simulated', 'departure', true, 151, true, 1]); check.sample()
    const own = await indexOf(app)
    assert.deepEqual([own.mode, own.scenario, own.enabled], app === off ? ['live', undefined, false] : ['simulated', 'thin', true]); check.sample()
    assert.deepEqual(app.storage.list(), [])
  }
})

// ---------------------------------------------------------------- changing the scenario

acceptance('API-5', 'another scenario: a new epoch and one snapshot, with nothing left of the traffic before', { samples: 12 }, async (check) => {
  const app = await createTestApp({ startMs: START, devMode: true, ...madeUp('rush') })
  check.after(() => app.close())
  const viewer = app.viewer(), second = app.viewer()
  await app.advance(4 * MIN + 300)
  const before = viewer.picture()!, old: AircraftId = 'icao:f00001' // every scenario numbers its aircraft from here
  assert.ok(before.flights.size > 100 && before.flights.has(old) && before.runwaysInUse.length > 0 && before.counts.arriving > 0)
  const trackBefore = good(await app.get<FlightDetail>(`/api/v1/flights/${old}`), old).track
  assert.ok(trackBefore.length > 5)
  const recorded = await indexOf(app), sent = viewer.messages.length
  assert.ok(recorded.frames > 30)

  // A name that does not exist changes nothing.
  refused(await app.post<ApiError>('/api/v1/dev/scenario', { scenario: 'no-such-thing' }), 'an unknown scenario', 400)
  refused(await app.post<ApiError>('/api/v1/dev/scenario', {}), 'no scenario', 400)
  assert.equal(viewer.messages.length, sent)
  assert.equal((await indexOf(app)).scenario, 'rush'); check.sample()

  const switched = app.clock.now(), reply = good(await app.post<Envelope>('/api/v1/dev/scenario', { scenario: 'overflight' }), 'dev/scenario')
  assert.deepEqual([reply.mode, reply.scenario, reply.serverNow], ['simulated', 'overflight', switched]); check.sample()
  await app.clock.settle()
  for (const { messages } of [viewer, second]) {
    const after = messages.slice(messages.findIndex((m) => m.epoch !== before.epoch)), [first, ...others] = after
    assert.ok(first && first.epoch !== before.epoch, 'no new epoch')
    assert.ok(first.type === 'snapshot', `the new epoch begins with a ${first.type}`)
    assert.ok(others.every((m) => m.epoch === first.epoch && m.type !== 'snapshot'), 'one snapshot, then what follows it')
    assert.deepEqual([first.scenario, first.mode], ['overflight', 'simulated']); check.sample()
    // Nothing of the rush: at most the three of the new scenario, if its first answer is in already.
    assert.ok(first.flights.length <= 3, `${first.flights.length} aircraft`)
    assert.deepEqual(first.runwaysInUse, [])
    assert.equal(Object.values(first.counts).reduce((a, b) => a + b, 0), first.flights.length); check.sample()
  }
  await app.advance(20 * SEC)
  const picture = viewer.picture()!, expected = new Set<string>()
  assert.ok(!viewer.closed && picture.epoch !== before.epoch && picture.scenario === 'overflight')
  // The overflight case: three aircraft high up, at 9,000 ft above the field and more. The old one of the same number
  // was low or on the ground here.
  for (const flight of picture.flights.values()) {
    expected.add(flight.aircraftId)
    assert.ok(flight.role.value === 'passing' && flight.position.ground === 'air' && !flight.landedHere && !flight.liftedOffHere, `${flight.aircraftId}: ${JSON.stringify(flight.role)}`)
    assert.ok(flight.role.asOf >= switched && flight.callsign!.asOf >= switched && flight.position.observedAt >= switched - SEC, `${flight.aircraftId} remembers the rush`)
  }
  assert.deepEqual([...expected].sort(), ['icao:f00001', 'icao:f00002', 'icao:f00003']); check.sample()
  assert.deepEqual([picture.runwaysInUse, picture.counts], [[], { arriving: 0, departing: 0, ground: 0, passing: 3, vehicle: 0 }]); check.sample()
  const { track } = good(await app.get<FlightDetail>(`/api/v1/flights/${old}`), old)
  assert.ok(track.length > 3 && track.every((p) => p.t >= switched - SEC), 'the track goes back to the rush'); check.sample()
  assert.equal((await app.get(`/api/v1/flights/${[...before.flights.keys()].find((id) => !expected.has(id))}`)).status, 404); check.sample()

  // What was recorded stays, and the record goes on.
  const index = await indexOf(app)
  assert.ok(index.from === recorded.from && index.frames > recorded.frames && index.simulatedFrames === index.frames)
  const all = await rangeOf(app, START, app.clock.now())
  assert.ok(gapsBetween(all.frames.map((f) => f.t)).every((gap) => gap >= 5000)); check.sample()
  await app.close()
  assert.deepEqual(app.storage.list(), []); check.sample()
})

acceptance('API-5', 'a live server cannot be told to simulate, also in development mode', { samples: 2 }, async (check) => {
  const traffic = scenarios([['thin', 5]], testPack('testfield'), START), app = await createTestApp({ startMs: START, devMode: true, sources: [feed((now) => traffic.rows(now), { intervalMs: 2000 }).source] })
  check.after(() => app.close())
  const viewer = app.viewer()
  await app.advance(10 * SEC + 300)
  const before = timeless(good(await app.get<FlightsReply>('/api/v1/flights'), 'flights')), sent = viewer.messages.length
  refused(await app.post<ApiError>('/api/v1/dev/scenario', { scenario: 'rush' }), 'dev/scenario', 404); check.sample()
  assert.deepEqual(timeless(good(await app.get<FlightsReply>('/api/v1/flights'), 'flights')), before)
  assert.equal(viewer.messages.length, sent)
  await app.advance(10 * SEC)
  assert.ok(viewer.messages.every((m) => m.mode === 'live' && m.epoch === 'e1')); check.sample()
})

