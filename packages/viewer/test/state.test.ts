import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog } from '@msp-live/engine/shared'
import type { AirportInfoReply, AirportPack, Flight, FlightDetail, FlightsReply, HistoryRange, MapSetup, StreamMessage } from '@msp-live/model'
import { createApi, createReplayClock, createServerClock, createStore, createStreamClient } from '@msp-live/viewer'
import { startInfo } from '../src/state/info.ts'
import { startWanted } from '../src/state/wanted.ts'
import type { Page, ServerClock, Store } from '@msp-live/viewer'

// ---------------------------------------------------------------- the browser's time, by hand

function browser(at = 1000) {
  const timers = new Set<{ due: number; fn: () => void }>()
  let asleep = 0
  return {
    time: {
      monotonic: () => at,
      date: () => 1_700_000_000_000 + at + asleep,
      setTimer(fn: () => void, delayMs: number) { const timer = { due: at + delayMs, fn }; timers.add(timer); return () => { timers.delete(timer) } },
    },
    timers,
    sleep(ms: number) { asleep += ms }, // the browser's own time stands still, the computer's date goes on
    pass(ms: number) {
      const until = at + ms
      for (;;) {
        const next = [...timers].filter(({ due }) => due <= until).sort((a, b) => a.due - b.due)[0]
        if (!next) break
        timers.delete(next); at = Math.max(at, next.due); next.fn()
      }
      at = until
    },
  }
}
const NOW = 1_768_500_000_000
const running = (): { b: ReturnType<typeof browser>; clock: ServerClock } => {
  const b = browser(), clock = createServerClock(b.time)
  clock.observe(NOW)
  return { b, clock }
}

test('the clock is the server time and goes on between messages', () => {
  const { b, clock } = running()
  assert.equal(clock.now(), NOW)
  b.pass(700)
  assert.equal(clock.now(), NOW + 700)
  clock.observe(NOW + 730)             // the first message was 30 ms late
  assert.equal(clock.now(), NOW + 730)
})

test('a late message does not hold the clock back, and it never runs backwards', () => {
  const { b, clock } = running()
  b.pass(1000)
  clock.observe(NOW + 400)
  assert.equal(clock.now(), NOW + 1000)
  b.pass(100)
  assert.equal(clock.now(), NOW + 1100)
})

test('a server that went back in time is reached by going slower, not by going back', () => {
  const { b, clock } = running()
  let last = clock.now()
  for (let i = 1; i <= 40; i++) {
    b.pass(1000)
    clock.observe(NOW - 3000 + i * 1000)
    assert.ok(clock.now() > last)
    last = clock.now()
  }
  assert.ok(Math.abs(last - (NOW + 37_000)) < 60, `${last - NOW - 37_000} ms off`)
})

test('time that the browser slept through counts, before any message says so', () => {
  const { b, clock } = running(), seen: number[] = []
  clock.setTimer(() => seen.push(clock.now() - NOW), 20_000)
  b.pass(10_000)
  b.sleep(45_000)
  assert.equal(clock.now(), NOW + 55_000)
  b.pass(10_000)
  assert.deepEqual([clock.now() - NOW, seen], [65_000, [65_000]])
  clock.observe(NOW + 65_100)          // and the message that comes then is believed
  assert.equal(clock.now(), NOW + 65_100)
  b.pass(1000)
  assert.equal(clock.now(), NOW + 66_100)
})

test('a computer whose date is put right has not slept: the next message sets the page back, and its timers go on', () => {
  const { b, clock } = running(), seen: number[] = []
  b.sleep(3_600_000)                   // put forward by an hour
  clock.setTimer(() => seen.push(clock.now() - NOW), 5000)
  assert.equal(clock.now(), NOW + 3_600_000)
  b.pass(1000)
  clock.observe(NOW + 1000)
  assert.equal(clock.now(), NOW + 1000)
  b.pass(5000)
  assert.deepEqual(seen, [6000])
  b.sleep(-3_600_000)                  // and back
  assert.equal(clock.now(), NOW + 6000)
  b.pass(1000)
  assert.equal(clock.now(), NOW + 7000)
})

test('timers run in order at the time they are due, and can be cancelled', () => {
  const { b, clock } = running(), seen: string[] = []
  clock.setTimer(() => seen.push(`late ${clock.now() - NOW}`), 500)
  clock.setTimer(() => seen.push(`early ${clock.now() - NOW}`), 200)
  const cancel = clock.setTimer(() => seen.push('cancelled'), 300)
  cancel()
  b.pass(1000)
  assert.deepEqual(seen, ['early 200', 'late 500'])
  assert.equal(b.timers.size, 0)
})

test('a timer that the server clock has jumped past runs at once', () => {
  const { b, clock } = running(), seen: number[] = []
  clock.setTimer(() => seen.push(clock.now() - NOW), 60_000)
  clock.observe(NOW + 90_000)          // the computer was asleep
  b.pass(0)
  assert.deepEqual(seen, [90_000])
})

test('a timer that throws does not lose the others', () => {
  const { b, clock } = running(), seen: string[] = []
  clock.setTimer(() => { throw new Error('made to fail') }, 10)
  clock.setTimer(() => seen.push('next'), 10)
  assert.throws(() => b.pass(10), /made to fail/)
  b.pass(1)
  assert.deepEqual(seen, ['next'])
})

test('held, time moves only by advance, and the timers with it, also those set on the way', () => {
  const { b, clock } = running(), seen: number[] = []
  const tick = (): void => { seen.push(clock.now() - NOW); clock.setTimer(tick, 250) }
  b.pass(40)
  clock.setTimer(tick, 250)
  clock.hold(NOW)                      // the page had run ahead by 40 ms: the one time it steps back
  assert.equal(clock.now(), NOW)
  b.pass(5000); clock.observe(NOW + 9000)
  assert.deepEqual([clock.now(), clock.held, seen], [NOW, true, []])
  clock.advance(1000)
  assert.deepEqual(seen, [250, 500, 750, 1000])
  assert.equal(clock.now(), NOW + 1000)
  clock.release()
  b.pass(100)
  clock.observe(NOW + 1100)            // the server's clock was held as well
  assert.equal(clock.now(), NOW + 1100)
  clock.observe(NOW + 9000)
  assert.equal(clock.now(), NOW + 9000)
})

test('timers set before a page finds out that it is held begin again', () => {
  const { b, clock } = running(), seen: number[] = []
  const tick = (): void => { seen.push(clock.now() - NOW); clock.setTimer(tick, 250) }
  tick()
  b.pass(3400)
  clock.hold(NOW); seen.length = 0
  clock.advance(600)
  assert.deepEqual(seen, [250, 500])
})

test('the replay runs on the server clock: rate, pause, and holding one holds both', () => {
  const { b, clock } = running(), replay = createReplayClock(clock)
  replay.set(5000, 30, true)
  b.pass(100)
  assert.deepEqual([replay.now(), replay.rate, replay.playing], [8000, 30, true])
  clock.hold(); b.pass(1000)
  assert.equal(replay.now(), 8000)
  replay.set(replay.now(), 30, false); clock.advance(1000)
  assert.equal(replay.now(), 8000)
})

// ---------------------------------------------------------------- the store

const pack = {} as AirportPack, map = {} as MapSetup
const flight = (id: string): Flight => ({ aircraftId: id }) as unknown as Flight
const live = { counts: {} as FlightsReply['counts'], runwaysInUse: [], positions: { ok: true }, sources: [] }
const envelope = { apiVersion: 1, airport: 'test', mode: 'simulated', scenario: 'rush' } as const
const snapshot = (seq: number, ids: string[], more: Partial<FlightsReply> = {}): StreamMessage => ({ type: 'snapshot', ...envelope, serverNow: NOW, epoch: 'e1', seq, flights: ids.map(flight), ...live, ...more })
const delta = (seq: number, upsert: string[], remove: string[] = []): StreamMessage => ({ type: 'delta', ...envelope, serverNow: NOW + seq, epoch: 'e1', seq, upsert: upsert.map(flight), remove: remove as Flight['aircraftId'][] })
const newStore = (): Store => createStore(pack, map, createCatalog())

test('the store follows the stream, and asks for a snapshot after a gap', () => {
  const store = newStore()
  assert.equal(store.shown, undefined)
  assert.equal(store.applyStream(snapshot(4, ['a', 'b'])), true)
  assert.equal(store.applyStream(delta(5, ['c'], ['a'])), true)
  const { live } = store.state
  assert.deepEqual([[...live!.flights.keys()], live!.seq, live!.at, live!.simulated, live!.scenario, live!.kind], [['b', 'c'], 5, NOW + 5, true, 'rush', 'live'])
  assert.equal(store.shown, live)
  assert.equal(store.applyStream(delta(7, [])), false)
  assert.equal(store.shown, live, 'what is shown stays')
})

test('the lists by size begin with what is at the airport', () => {
  assert.equal(newStore().state.ui.groundOnly, true)
})

test('an open replay is what is shown, and live goes on behind it', () => {
  const store = newStore()
  store.applyStream(snapshot(1, ['a']))
  const replayed = { kind: 'replay' } as Store['shown'] & object
  store.set({ replayed, replay: {} as NonNullable<Store['state']['replay']> })
  store.applyStream(delta(2, ['b']))
  assert.equal(store.shown, replayed)
  store.set({ replayed: undefined, replay: undefined })
  assert.deepEqual([...store.shown!.flights.keys()], ['a', 'b'])
  assert.ok(!('replay' in store.state))
})

test('each topic is told once for a change, and not when nothing changed', () => {
  const store = newStore(), told: string[] = []
  for (const topic of ['traffic', 'connection', 'ui', 'replay', 'film', 'visuals', 'info'] as const) store.on(topic, () => told.push(topic))
  store.setUi({ selected: 'icao:1', search: 'x', activeView: undefined })
  store.setUi({ selected: 'icao:1', search: 'x' })
  assert.deepEqual(told, ['ui'])
  store.setUi({ selected: undefined })
  assert.ok(!('selected' in store.state.ui))
  store.applyStream(snapshot(1, []))
  store.applyStream(delta(1, []))      // seen before
  store.set({ connection: { state: 'open' } })
  assert.deepEqual(told, ['ui', 'ui', 'traffic', 'connection'])
  assert.throws(() => store.setUi({ search: undefined }), /search/)
})

test('a change made by a listener is told after the first one, and a listener that throws or leaves harms nobody', () => {
  const store = newStore(), told: string[] = []
  store.on('ui', () => { told.push(`a ${store.state.ui.search}`); if (store.state.ui.search === '1') store.setUi({ search: '2' }) })
  const stop = store.on('ui', () => { throw new Error('made to fail') })
  store.on('ui', () => told.push(`b ${store.state.ui.search}`))
  assert.throws(() => store.setUi({ search: '1' }), /2 listeners failed/)
  assert.deepEqual(told, ['a 1', 'b 2', 'a 2', 'b 2'])
  stop()
  store.setUi({ search: '3' })
  assert.deepEqual(told.slice(4), ['a 3', 'b 3'])
})

// ---------------------------------------------------------------- the stream

function streaming(hidden = false) {
  const { b, clock } = running(), store = newStore(), tab = { hidden, fn: () => {} }
  const opened: { closed: boolean; message(m: unknown): void; failed(): void }[] = [], observed: [number, boolean][] = []
  const page: Page = { get hidden() { return tab.hidden }, onChange(fn) { tab.fn = fn; return () => { tab.fn = () => {} } } }
  const client = createStreamClient({
    store, clock, page, observe: (...seen) => { observed.push(seen) },
    open(url, on) {
      assert.equal(url, '/api/v1/stream')
      const one = { closed: false, message: (m: unknown) => on.message(typeof m === 'string' ? m : JSON.stringify(m)), failed: on.failed }
      opened.push(one)
      return { close() { one.closed = true } }
    },
  })
  client.start()
  const hide = (now: boolean): void => { tab.hidden = now; tab.fn() }
  return { b, clock, store, client, opened, observed, hide, state: () => store.state.connection.state }
}

test('the stream fills the store and says what time it is', () => {
  const s = streaming()
  assert.equal(s.state(), 'connecting')
  s.opened[0]!.message(snapshot(1, ['a'], { clockHeld: true }))
  s.opened[0]!.message(delta(2, ['b']))
  assert.deepEqual(s.store.state.connection, { state: 'open', lastMessageAt: NOW })
  assert.deepEqual(s.observed, [[NOW, true], [NOW + 2, false]])
  assert.equal(s.store.shown!.flights.size, 2)
  assert.equal(s.client.takeJump(), false)
})

test('a part of the page that fails on new traffic does not make the server look lost', () => {
  const s = streaming()
  s.store.on('traffic', () => { throw new Error('made to fail') })
  assert.throws(() => s.opened[0]!.message(snapshot(1, ['a'])), /made to fail/)
  assert.equal(s.state(), 'open')
})

test('a gap opens a new stream at once; what the old one still says is not heard', () => {
  const s = streaming()
  s.opened[0]!.message(snapshot(1, ['a']))
  s.opened[0]!.message(delta(3, ['b']))
  assert.deepEqual([s.opened.length, s.opened[0]!.closed, s.state(), s.store.shown!.flights.size], [2, true, 'open', 1])
  s.opened[0]!.message(delta(2, ['c'])); s.opened[0]!.failed()
  assert.deepEqual([s.opened.length, s.store.shown!.flights.size], [2, 1])
  s.opened[1]!.message(snapshot(9, ['x', 'y']))
  assert.equal(s.store.shown!.flights.size, 2)
})

test('a lost server is tried every 5 s and stays lost until it speaks', () => {
  const s = streaming()
  s.opened[0]!.message(snapshot(1, ['a']))
  s.b.pass(1000)
  s.opened[0]!.failed()
  assert.deepEqual(s.store.state.connection, { state: 'lost', lastMessageAt: NOW, retryAt: NOW + 6000 })
  s.b.pass(5000)
  assert.deepEqual([s.opened.length, s.state()], [2, 'lost'], 'also while it tries')
  s.opened[1]!.failed()
  assert.equal(s.store.state.connection.retryAt, NOW + 11_000)
  s.b.pass(5000)
  s.opened[2]!.message(snapshot(1, ['a'], { epoch: 'e2' }))
  assert.deepEqual([s.state(), s.store.state.connection.retryAt, s.store.shown!.flights.size], ['open', undefined, 1])
})

test('a silent server is a lost one, and so is one that sends rubbish; a heartbeat is enough', () => {
  const s = streaming()
  s.opened[0]!.message(snapshot(1, ['a']))
  s.b.pass(11_000)
  s.opened[0]!.message({ type: 'heartbeat', ...envelope, serverNow: NOW + 11_000, epoch: 'e1', seq: 2, positions: live.positions, sources: [] })
  s.b.pass(11_000)
  assert.equal(s.state(), 'open')
  s.b.pass(1000)
  assert.deepEqual([s.state(), s.opened[0]!.closed], ['lost', true])
  s.b.pass(5000)
  s.opened[1]!.message('{ "type":')
  assert.deepEqual([s.state(), s.opened[1]!.closed], ['lost', true])
})

test('hidden, the stream is closed; after more than 5 s the first snapshot is a jump, once', () => {
  const s = streaming()
  s.opened[0]!.message(snapshot(1, ['a']))
  for (const [ms, jumps] of [[5000, false], [5001, true]] as const) {
    const before = s.opened.length
    s.hide(true)
    assert.deepEqual([s.state(), s.opened.at(-1)!.closed], ['paused', true])
    s.b.pass(ms)
    assert.equal(s.opened.length, before, 'nothing is tried while hidden')
    s.hide(false)
    assert.equal(s.client.takeJump(), false, 'the old picture is still shown')
    s.opened.at(-1)!.message(snapshot(5, ['a']))
    assert.deepEqual([s.opened.length, s.client.takeJump(), s.client.takeJump()], [before + 1, jumps, false])
  }
})

test('opened in a hidden tab it waits, and after stop it does nothing', () => {
  const s = streaming(true)
  assert.deepEqual([s.opened.length, s.state()], [0, 'paused'])
  s.hide(false)
  assert.equal(s.opened.length, 1)
  s.client.stop(); s.b.pass(60_000); s.hide(true); s.hide(false)
  assert.deepEqual([s.opened.length, s.opened[0]!.closed], [1, true])
})

// ---------------------------------------------------------------- the API

const answering = (reply: (url: URL) => { status?: number; body?: unknown }) => {
  const asked: string[] = []
  const api = createApi(async (input) => {
    const url = new URL(String(input), 'http://localhost'), { status = 200, body = {} } = reply(url)
    asked.push(String(input))
    return new Response(JSON.stringify(body), { status })
  })
  return { api, asked }
}

test('an aircraft that has gone is no error; every other bad answer is', async () => {
  const { api, asked } = answering(() => ({ status: 404 }))
  assert.equal(await api.flight('icao:a1/b'), undefined)
  assert.deepEqual(asked, ['/api/v1/flights/icao%3Aa1%2Fb'])
  await assert.rejects(api.info(), /airport\/info/)
  await assert.rejects(answering(() => ({ status: 500 })).api.airport(), /500/)
})

test('a long range of history is asked for in pieces and joined, each row with its own identity', async () => {
  const MIN = 60_000
  const { api, asked } = answering((url) => {
    const from = Number(url.searchParams.get('from'))
    const body: Partial<HistoryRange> = {
      from, to: Number(url.searchParams.get('to')), identities: [{ aircraftId: `icao:${from}`, kind: 'jet', identity: {} }], statuses: [], sources: [`s${from}`],
      frames: [{ t: from, simulated: true, runwaysInUse: [], rows: [[0, 0, 0, 1, 2, 3, 0, null, null, null, null, null, null, 'adsb', 4, 5]] }],
    }
    return { body }
  })
  const all = await api.history(0, 70 * MIN, 'rush')
  assert.deepEqual(asked, [
    `/api/v1/history?from=0&to=${30 * MIN}&simulation=rush`, `/api/v1/history?from=${30 * MIN + 1}&to=${60 * MIN + 1}&simulation=rush`, `/api/v1/history?from=${60 * MIN + 2}&to=${70 * MIN}&simulation=rush`,
  ])
  assert.deepEqual([all.from, all.to], [0, 70 * MIN])
  for (const frame of all.frames) {
    const [identity, , source] = frame.rows[0]!
    assert.deepEqual([all.identities[identity]!.aircraftId, all.sources[source]], [`icao:${frame.t}`, `s${frame.t}`])
  }
  assert.equal(all.frames.length, 3)
})

test('the aircraft somebody looks at is asked for at once and every 30 s, but not in a replay or a hidden tab', async () => {
  const { b, clock } = running(), store = newStore(), asked: string[] = [], id = 'icao:a1', other = 'icao:b2'
  const late: (() => void)[] = []
  startWanted({ store, clock, api: { flight: (id) => { asked.push(id); return new Promise((resolve) => late.push(() => resolve({ flight: { aircraftId: id } } as FlightDetail))) } } })
  const answer = async (): Promise<void> => { late.splice(0).forEach((send) => send()); await new Promise((resolve) => setImmediate(resolve)) }
  const said = () => store.state.detail?.flight.aircraftId
  store.setUi({ selected: id })
  store.setUi({ search: 'x' })
  await answer()
  b.pass(60_000)
  assert.deepEqual([asked.splice(0), said()], [[id, id, id], id])
  store.setUi({ selected: other })
  assert.equal(said(), undefined, 'not the details of another aircraft')
  await answer()                       // of both
  assert.equal(said(), other)
  store.set({ film: { camera: 'arrival', subject: id, shot: 'x', close: false } })
  store.set({ connection: { state: 'paused' } })
  b.pass(60_000)
  assert.deepEqual(asked.splice(0), [other, id])
  store.set({ replay: {} as NonNullable<Store['state']['replay']>, connection: { state: 'open' } })
  b.pass(60_000)
  assert.deepEqual([asked, said()], [[], undefined])
})

test('the weather and the links are asked for until they come, then every minute, but not in a hidden tab', async (t) => {
  const { b, clock } = running(), store = newStore(), asked: number[] = [], info = { weather: { state: 'known' } } as AirportInfoReply
  const errors = t.mock.method(console, 'error', () => {}).mock
  let gone = true, reply = info
  startInfo({ store, clock, api: { info: async () => { asked.push(clock.now() - NOW); if (gone) throw new Error('gone'); return reply } } })
  const pass = async (...steps: number[]): Promise<void> => { for (const ms of steps) { await new Promise((resolve) => setImmediate(resolve)); b.pass(ms) } }
  await pass(5000, 0)
  gone = false
  await pass(5000, 60_000)
  assert.deepEqual([asked.splice(0), store.state.info, errors.callCount()], [[0, 5000, 10_000, 70_000], info, 2])
  gone = true
  await pass(60_000, 60_000)
  assert.deepEqual([asked.splice(0), store.state.info, errors.callCount()], [[130_000, 190_000], info, 2], 'the last one stays')
  store.set({ connection: { state: 'paused' } })
  await pass(60_000, 5000, 5000)
  store.set({ connection: { state: 'open' } })
  await pass(5000, 0)
  assert.deepEqual(asked.splice(0), [265_000])

  // A server that has just started has links and no report yet.
  gone = false
  reply = { weather: { state: 'unknown', reason: 'pending' }, links: [{ id: 'new' }] } as AirportInfoReply
  await pass(60_000, 5000, 0)
  assert.deepEqual([asked.splice(0), store.state.info], [[325_000, 330_000], { ...reply, weather: info.weather }])
  reply = info
  await pass(5000, 60_000, 0)
  assert.deepEqual([asked, store.state.info], [[335_000, 395_000], info])
})
