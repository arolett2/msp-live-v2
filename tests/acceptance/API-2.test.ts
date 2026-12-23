// API-2: "A client loses, repeats and reorders messages, reconnects, and sees a restart. Its state equals a new client's,
// field by field, including withdrawn gates." And the stream rules of SPEC.md section 8.
//
// The new client is not taken from the stream: it is what GET /flights says at that moment.
import assert from 'node:assert/strict'
import { applyStreamMessage } from '@msp-live/model'
import type { AircraftId, Flight, FlightsReply, LivePicture, PositionReport, ScheduleRow, StreamMessage } from '@msp-live/model'
import { decodeEvents, encodeEvent } from '@msp-live/server'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, controlledSource, createTestApp, scenarioSource, testPack } from '../harness/index.ts'
import type { Check, TestApp, TestAppOptions } from '../harness/index.ts'
import { gateWithdrawn, airborneWhileBoarding, modelSaved } from '../../spec/contracts.examples.ts'
import { messagesIn, openHttpStream, readEvents, until } from '../fixtures/api.ts'
import { HOUR, MIN, SEC, START, feed, listed, listing, orbitReport, parkedReport } from '../fixtures/resolving.ts'

const PACK = testPack('testfield')
const open = async (check: Check, options: TestAppOptions): Promise<TestApp> => {
  const app = await createTestApp(options)
  check.after(() => app.close())
  return app
}

// Everything a client holds, but for the time of its last message.
type State = Omit<FlightsReply, 'serverNow' | 'flights'> & { flights: Record<string, Flight> }
const stateOf = ({ serverNow: _, flights, ...rest }: LivePicture | FlightsReply): State => {
  const list = Array.isArray(flights) ? flights as Flight[] : [...(flights as LivePicture['flights']).values()]
  assert.equal(new Set(list.map((f) => f.aircraftId)).size, list.length, 'an aircraft is there twice')
  return { ...rest, flights: Object.fromEntries(list.map((f) => [f.aircraftId, f])) }
}
const newClient = async (app: TestApp): Promise<State> => stateOf((await app.get<FlightsReply>('/api/v1/flights')).body)

// A repeatable run of chances (mulberry32).
const chances = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// A client on a bad line. It does what the contract asks of one: when told that it needs a snapshot it keeps what it
// has, connects again, and goes on.
class PoorClient {
  picture: LivePicture | undefined
  faulty = true
  lost = 0; twice = 0; late = 0; reconnects = 0; delivered = 0
  #app: TestApp
  #chance: () => number
  #waiting: { message: StreamMessage; after: number }[] = []
  #needsSnapshot = false
  #stop: () => void = () => {}
  #line = 0
  constructor(app: TestApp, seed: number) { this.#app = app; this.#chance = chances(seed); this.connect(app) }

  connect(app: TestApp): void {
    this.#stop()
    this.#app = app
    this.#needsSnapshot = false
    const line = ++this.#line
    this.#stop = app.openStream({
      send: (text) => { for (const message of messagesIn(text)) if (line === this.#line) this.#arrives(message) },
      behindBytes: () => 0,
      close: () => { if (line === this.#line) this.#needsSnapshot = true },
    })
  }
  #arrives(message: StreamMessage): void {
    const p = this.faulty ? this.#chance() : 1
    if (p < 0.12) this.lost++
    else if (p < 0.24) { this.twice++; this.#apply(message); this.#apply(message) }
    else if (p < 0.36) { this.late++; this.#waiting.push({ message, after: 1 + Math.floor(this.#chance() * 3) }) }
    else this.#apply(message)
    // Late ones come after one to three newer ones, and may outlive the connection they came on.
    for (const wait of this.#waiting) wait.after--
    const due = this.#waiting.filter((wait) => wait.after < 0)
    this.#waiting = this.#waiting.filter((wait) => wait.after >= 0)
    for (const { message: old } of due) this.#apply(old)
  }
  #apply(message: StreamMessage): void {
    const before = this.picture, { picture, needSnapshot } = applyStreamMessage(before, message)
    if (needSnapshot) { this.#needsSnapshot = true; assert.equal(picture, before, 'it keeps showing what it has') }
    this.picture = picture
    this.delivered++
  }
  // Between messages, as a page would: not in the middle of one.
  recover(app = this.#app): void {
    if (!this.#needsSnapshot && app === this.#app) return
    this.reconnects++
    this.connect(app)
  }
  calm(): void { this.faulty = false; for (const { message } of this.#waiting.splice(0)) this.#apply(message) }
  close(): void { this.#stop() }
}

// Traffic in which something is always withdrawn: gates and listing rows come and go, aircraft appear, vanish and change
// their callsign, beside ordinary arrivals and departures.
function restless() {
  const step = (now: number, everyS: number): number => Math.floor((now - START) / (everyS * SEC))
  const reports = (now: number): PositionReport[] => [
    ...Array.from({ length: 6 }, (_, i) => i).filter((i) => (step(now, 40) + i) % 3 !== 0).map((i) => {
      const callsign = step(now, 25 + i) % 4 === 0 ? undefined : `DAL${100 + i + (step(now, 90) % 2) * 50}`
      return parkedReport(`icao:a0010${i}`, now, PACK, callsign === undefined ? {} : { callsign })
    }),
    orbitReport('icao:a00200', now, PACK, { callsign: 'DAL200' }),
  ]
  const rows = (now: number): ScheduleRow[] => [100, 101, 102, 103, 104, 105, 200].filter((n) => (step(now, 15) + n) % 5 !== 0).map((flightNumber) => {
    const { gate, ...row } = listed({ direction: 'departure', flightNumber, scheduledAt: START + 0.5 * HOUR, state: 'boarding' })
    return (step(now, 10) + flightNumber) % 3 === 0 ? row : { ...row, gate: `${gate}${step(now, 30) % 3}` }
  })
  return [scenarioSource(createScenario('thin', 11, PACK, { startMs: START }), { id: 'thin' }), feed(reports).source, listing((now) => ({ schedule: rows(now) }), { intervalMs: 5 * SEC, idleIntervalMs: 5 * SEC }).source]
}

acceptance('API-2', 'twelve clients on a bad line, through a restart, end with what a new client sees', { samples: 1500, timeoutMs: 180_000 }, async (check) => {
  let app = await open(check, { sources: restless() })
  const clients = Array.from({ length: 12 }, (_, i) => new PoorClient(app, 100 + i))
  // What a client that loses nothing has after each message, so that a poor one can also be judged while it is behind.
  const truth = new Map<string, State>()
  const faithful = (to: TestApp) => {
    const client = { messages: [] as StreamMessage[], picture: undefined as LivePicture | undefined, closed: false }
    to.openStream({
      send(text) {
        for (const message of messagesIn(text)) {
          const applied = applyStreamMessage(client.picture, message)
          assert.ok(!applied.needSnapshot && applied.picture, `message ${message.epoch}.${message.seq} does not follow`)
          client.messages.push(message); client.picture = applied.picture
          truth.set(`${message.epoch}.${message.seq}`, stateOf(applied.picture))
        }
      },
      behindBytes: () => 0,
      close() { client.closed = true },
    })
    return client
  }
  let good = faithful(app)
  let withdrawn = 0, removed = 0, behind = 0
  let gates = new Set<string>()

  const run = async (seconds: number): Promise<void> => {
    for (let i = 0; i < seconds; i++) {
      const already = good.messages.length
      await app.advance(SEC)
      const fresh = await newClient(app)
      assert.deepEqual(stateOf(good.picture!), fresh, 'a client that lost nothing')
      for (const message of good.messages.slice(already)) if (message.type === 'delta') removed += message.remove.length
      const now = new Set(Object.values(fresh.flights).filter((f) => f.gate.state === 'known').map((f) => f.aircraftId))
      for (const id of gates) if (fresh.flights[id] && !now.has(id as AircraftId)) withdrawn++
      gates = now
      for (const client of clients) {
        const { picture } = client
        if (picture) { // its first snapshot may be one of the messages that got lost
          assert.deepEqual(stateOf(picture), truth.get(`${picture.epoch}.${picture.seq}`), `the state at ${picture.epoch}.${picture.seq}`); check.sample()
          if (picture.seq !== fresh.seq) behind++
        }
        client.recover()
      }
    }
  }
  const settle = async (): Promise<void> => {
    for (const client of clients) client.calm()
    const { seq } = good.picture!
    // At most 5 s pass without a message, and the next message shows a client what it missed.
    for (let i = 0; i < 6 && good.picture!.seq === seq; i++) await app.advance(SEC)
    assert.ok(good.picture!.seq > seq, 'no message for over 5 s')
    const fresh = await newClient(app)
    for (const client of clients) { client.recover(); assert.deepEqual(stateOf(client.picture!), fresh); check.sample(); client.faulty = true }
  }

  await run(80); await settle(); await run(40); await settle()
  assert.equal(good.picture!.epoch, 'e1')
  app = await app.restart()
  check.after(() => app.close())
  assert.ok(good.closed, 'a server that stops ends its streams')
  good = faithful(app)
  assert.deepEqual([good.picture!.epoch, good.messages[0]!.type], ['e2', 'snapshot'])
  for (const client of clients) { assert.equal(client.picture!.epoch, 'e1'); client.recover(app) }
  await run(90); await settle()
  for (const client of clients) assert.equal(client.picture!.epoch, 'e2')

  const sum = (key: 'lost' | 'twice' | 'late' | 'reconnects'): number => clients.reduce((n, client) => n + client[key], 0)
  assert.ok(sum('lost') > 50 && sum('twice') > 50 && sum('late') > 50, 'the line was bad')
  assert.ok(sum('reconnects') < clients.reduce((n, client) => n + client.delivered, 0) / 2, 'a repeated message is no reason to connect again')
  assert.ok(withdrawn >= 10 && removed >= 5 && behind >= 50, `${withdrawn} gates withdrawn, ${removed} aircraft gone, ${behind} states were old ones`)
  for (const client of clients) client.close()
})

acceptance('API-2', 'a gate that is withdrawn goes, also for the client that lost the message', { samples: 5 }, async (check) => {
  let gate: string | undefined = 'T9Z9', estimatedAt: number | undefined = START + 0.6 * HOUR
  const rows = (): ScheduleRow[] => {
    const { gate: _, ...row } = listed({ direction: 'departure', flightNumber: 100, scheduledAt: START + 0.5 * HOUR, state: 'boarding' })
    return [{ ...row, ...(gate === undefined ? {} : { gate }), ...(estimatedAt === undefined ? {} : { estimatedAt }) }]
  }
  const app = await open(check, { sources: [feed((now) => [parkedReport('icao:a00100', now, PACK, { callsign: 'DAL100' })]).source, listing(() => ({ schedule: rows() })).source] })
  const messages: StreamMessage[] = [], id = 'icao:a00100'
  const stop = app.openStream({ send: (text) => { messages.push(...messagesIn(text)) }, behindBytes: () => 0, close: () => {} })
  const apply = (picture: LivePicture | undefined, list: StreamMessage[]) => list.reduce((at, message) => {
    const next = applyStreamMessage(at.picture, message)
    return { picture: next.picture, needSnapshot: at.needSnapshot || next.needSnapshot }
  }, { picture, needSnapshot: false })
  await app.advance(3 * SEC)
  const before = apply(undefined, messages.splice(0))
  const held = before.picture!.flights.get(id)!
  assert.deepEqual([before.needSnapshot, held.gate.state === 'known' && held.gate.value], [false, 'T9Z9']); check.sample()

  gate = undefined; estimatedAt = undefined
  await app.advance(2 * SEC)
  const change = messages.splice(0), at = change.findIndex((m) => m.type === 'delta' && m.upsert.some((f) => f.aircraftId === id && f.gate.state === 'unknown'))
  assert.ok(at >= 0, 'the withdrawal is sent')
  const kept = apply(before.picture, change).picture!.flights.get(id)!
  assert.equal(kept.gate.state, 'unknown')
  assert.ok(!('value' in kept.gate) && !JSON.stringify(kept).includes('T9Z9'), 'nothing of the old gate is left')
  assert.ok(kept.schedule.state === 'known' && !('estimatedAt' in kept.schedule.value.row), 'nor of a withdrawn field inside a fact'); check.sample()

  // The client without that message finds out from the next one, and until then shows one whole older state.
  await app.advance(5 * SEC)
  const rest = [...change.slice(at + 1), ...messages.splice(0)]
  assert.ok(rest.length > 0)
  const upTo = apply(before.picture, change.slice(0, at)).picture!, poor = apply(upTo, rest)
  assert.equal(poor.needSnapshot, true)
  assert.equal(poor.picture, upTo, 'nothing is applied across a gap'); check.sample()
  stop()
  const again: StreamMessage[] = []
  const stopAgain = app.openStream({ send: (text) => { again.push(...messagesIn(text)) }, behindBytes: () => 0, close: () => {} })
  const mended = apply(poor.picture, again)
  assert.equal(mended.needSnapshot, false)
  assert.deepEqual(stateOf(mended.picture!), await newClient(app))
  assert.ok(!JSON.stringify(mended.picture!.flights.get(id)).includes('T9Z9')); check.sample()
  stopAgain()
  assert.equal(app.flights()[0]!.gate.state, 'unknown'); check.sample()
})

// One message at a time, with the numbers written out.
acceptance('API-2', 'what each message does to a client', { samples: 19 }, (check) => {
  const flight = (n: number, more: Partial<Flight> = {}): Flight => ({ ...airborneWhileBoarding, aircraftId: `icao:00000${n}`, ...more })
  const envelope = { apiVersion: 1, airport: 'kmsp', mode: 'live' } as const
  const none = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
  const snapshot: StreamMessage = { type: 'snapshot', ...envelope, serverNow: 1000, epoch: 'e1', seq: 7, counts: { ...none, departing: 2 }, runwaysInUse: [{ name: '30L', lastEvidenceAt: 900, basis: 'inferred' }],
    positions: { ok: true, lastOkAt: 900 }, sources: [], visualsVersion: '1', flights: [flight(1), flight(2)] }
  const delta = (seq: number, more: object = {}): StreamMessage => ({ type: 'delta', ...envelope, serverNow: 2000, epoch: 'e1', seq, upsert: [], remove: [], ...more })
  const heartbeat = (seq: number, epoch = 'e1'): StreamMessage => ({ type: 'heartbeat', ...envelope, serverNow: 3000, epoch, seq, positions: { ok: false, lastOkAt: 900, retryAt: 4000 }, sources: [] })
  const frozen = JSON.stringify(snapshot)
  const start = applyStreamMessage(undefined, snapshot), first = start.picture!
  assert.equal(start.needSnapshot, false)
  assert.deepEqual([first.epoch, first.seq, first.serverNow, first.visualsVersion, [...first.flights.keys()]], ['e1', 7, 1000, '1', ['icao:000001', 'icao:000002']]); check.sample()

  const same = (current: LivePicture | undefined, message: StreamMessage, needSnapshot: boolean, why: string): void => {
    const applied = applyStreamMessage(current, message)
    assert.equal(applied.needSnapshot, needSnapshot, why)
    assert.equal(applied.picture, current, `${why}: the same object`); check.sample()
  }
  same(first, delta(7, { remove: ['icao:000001'] }), false, 'a repeat')
  same(first, delta(3, { remove: ['icao:000001'] }), false, 'an old one')
  same(first, heartbeat(7), false, 'a repeated heartbeat')
  same(first, delta(9, { remove: ['icao:000001'] }), true, 'a gap')
  same(first, heartbeat(9), true, 'a gap before a heartbeat')
  same(first, delta(8, { epoch: 'e2', remove: ['icao:000001'] }), true, 'the next number of another run')
  same(first, heartbeat(8, 'e2'), true, 'a heartbeat of another run')
  same(first, delta(2, { epoch: 'e2' }), true, 'a low number of another run')
  same(undefined, delta(8), true, 'a delta with nothing to add it to')
  same(undefined, heartbeat(1), true, 'a heartbeat first')

  const { runway: _, ...plain } = flight(2), changed = applyStreamMessage(first, delta(8, { upsert: [{ ...plain, runway: { state: 'unknown', reason: 'stale' } }, flight(3)], remove: ['icao:000001'], counts: { ...none, departing: 1 } }))
  const next = changed.picture!
  assert.deepEqual([changed.needSnapshot, next.seq, next.serverNow, [...next.flights.keys()]], [false, 8, 2000, ['icao:000002', 'icao:000003']]); check.sample()
  assert.deepEqual([next.counts.departing, next.runwaysInUse, next.positions, next.visualsVersion], [1, first.runwaysInUse, first.positions, '1'], 'what a delta leaves out keeps its value'); check.sample()
  assert.deepEqual([first.seq, [...first.flights.keys()], first.counts.departing], [7, ['icao:000001', 'icao:000002'], 2], 'the picture before is not touched'); check.sample()
  const bare = applyStreamMessage(next, delta(9, { upsert: [(({ callsign: _c, ...rest }) => rest)(flight(3))] })).picture!
  assert.ok(!('callsign' in bare.flights.get('icao:000003')!), 'an upserted flight replaces the whole one'); check.sample()
  assert.deepEqual([bare.runwaysInUse.length, applyStreamMessage(bare, delta(10, { runwaysInUse: [] })).picture!.runwaysInUse], [1, []], 'an empty list is a value'); check.sample()
  assert.equal(applyStreamMessage(bare, delta(10, { visualsVersion: '2' })).picture!.visualsVersion, '2'); check.sample()

  const beat = applyStreamMessage(bare, heartbeat(10)).picture!
  assert.deepEqual([beat.seq, beat.serverNow, beat.positions, beat.counts, [...beat.flights]], [10, 3000, { ok: false, lastOkAt: 900, retryAt: 4000 }, bare.counts, [...bare.flights]]); check.sample()

  // A snapshot replaces everything: also fields it does not have, and also when its numbers are lower.
  const { visualsVersion: _v, ...older } = snapshot as StreamMessage & { type: 'snapshot' }
  const restarted = applyStreamMessage(beat, { ...older, epoch: 'e2', seq: 0, flights: [flight(4)] }).picture!
  assert.deepEqual([restarted.epoch, restarted.seq, [...restarted.flights.keys()], 'visualsVersion' in restarted && restarted.visualsVersion !== undefined], ['e2', 0, ['icao:000004'], false]); check.sample()
  assert.equal(JSON.stringify(snapshot), frozen, 'nor is the message'); check.sample()
})

acceptance('API-2', 'numbers, heartbeats and snapshots follow the stream rules', { samples: 60 }, async (check) => {
  const silent = await open(check, {}), a = silent.viewer()
  await silent.advance(7 * SEC)
  const b = silent.viewer()
  await silent.advance(23 * SEC)
  const [firstB] = b.messages
  assert.deepEqual([firstB!.type, firstB!.seq, firstB!.serverNow - START], ['snapshot', a.messages[1]!.seq, 7 * SEC], 'a snapshot carries the number of the last message and does not raise it')
  assert.deepEqual(a.messages.map((m) => [m.type, m.serverNow - START]), [['snapshot', 0], ...[5, 10, 15, 20, 25, 30].map((s) => ['heartbeat', s * SEC])], 'a heartbeat after each 5 s of silence')
  assert.deepEqual(b.messages.slice(1), a.messages.slice(2), 'everyone gets the same messages'); check.sample()
  b.close()
  const got = b.messages.length
  await silent.advance(10 * SEC)
  assert.equal(b.messages.length, got, 'nothing after leaving'); check.sample()

  // Changes at odd moments: a heartbeat comes 5 s after the last message of any kind, never sooner, never later.
  const source = controlledSource((now) => ({ positions: [parkedReport('icao:a00100', now, PACK, { callsign: `TST${(now - START) / SEC}` })] }), { intervalMs: 13 * SEC, idleIntervalMs: 13 * SEC })
  const app = await open(check, { sources: [source.source] }), viewer = app.viewer()
  await app.advance(5 * MIN)
  const { messages } = viewer
  messages.forEach((message, i) => {
    const last = messages[i - 1]
    if (!last) return
    assert.equal(message.seq, last.seq + 1); check.sample()
    const gap = message.serverNow - last.serverNow
    assert.ok(message.type === 'heartbeat' ? gap === 5 * SEC : gap <= 5 * SEC, `a ${message.type} ${gap} ms after the last message`)
    if (message.type === 'delta') {
      const changes = message.upsert.length + message.remove.length + Object.keys(message).filter((key) => ['counts', 'runwaysInUse', 'positions', 'sources'].includes(key)).length
      assert.ok(changes > 0, 'a delta that changes nothing')
    }
  })
  assert.ok(messages.some((m) => m.type === 'heartbeat') && messages.filter((m) => m.type === 'delta' && m.upsert.length > 0).length >= 22, 'both kinds came')
  assert.ok(app.clock.now() - messages.at(-1)!.serverNow <= 5 * SEC, 'to the end')
})

acceptance('API-2', 'a client that is 2 MB behind is let go, and nobody else', { samples: 3 }, async (check) => {
  const app = await open(check, { sources: [feed((now) => [parkedReport('icao:a00100', now, PACK)]).source] })
  const slow = app.viewer(), slower = app.viewer(), well = app.viewer()
  await app.advance(6 * SEC)
  slow.behind(1_950_000)               // whichever way 2 MB is counted, this is below it
  slower.behind(2 * 1024 * 1024 + 1)   // and this above
  await app.advance(6 * SEC)
  assert.deepEqual([slow.closed, slower.closed, well.closed], [false, true, false]); check.sample()
  const got = slower.messages.length
  slower.behind(0)
  await app.advance(10 * SEC)
  assert.equal(slower.messages.length, got, 'it is no longer sent anything'); check.sample()
  slower.close()                       // what the connection does when it then ends; it may come late
  assert.deepEqual(stateOf(slow.picture()!), stateOf(well.picture()!)); check.sample()
})

acceptance('API-2', 'events are written as agreed and read back whole, however the bytes are cut', { samples: 300 }, (check) => {
  const awkward: StreamMessage = { ...gateWithdrawn, upsert: [{ ...airborneWhileBoarding, description: { value: 'two\n\nlines\r\ndata: x\nid: 9 \u2028 Zürich ✈', basis: 'reported', source: 'x', asOf: 1 } }] } as StreamMessage
  const messages: StreamMessage[] = [gateWithdrawn, awkward, modelSaved, { type: 'heartbeat', apiVersion: 1, airport: 'kmsp', mode: 'live', serverNow: 1, epoch: 'e1', seq: 10, positions: { ok: true }, sources: [] }]
  const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
  const text = messages.map(encodeEvent).join('')
  for (const message of messages) {
    const event = encodeEvent(message), { events, rest } = readEvents(event)
    assert.deepEqual([events.length, rest, events[0]!['event'], events[0]!['id']], [1, '', 'message', `${message.epoch}.${message.seq}`])
    assert.equal(event.split('\n').filter((line) => line.startsWith('data:')).length, 1)
    assert.deepEqual(JSON.parse(events[0]!['data']!), wire(message)); check.sample()
  }
  const chance = chances(5)
  for (let round = 0; round < 300; round++) {
    const got: StreamMessage[] = []
    let rest = ''
    for (let at = 0; at < text.length;) {
      const to = at + 1 + Math.floor(chance() * (round % 3 === 0 ? 5 : 900)), read = decodeEvents(rest + text.slice(at, to))
      got.push(...read.messages); rest = read.rest; at = to
    }
    assert.equal(rest, '')
    assert.deepEqual(got, wire(messages)); check.sample()
  }
})

acceptance('API-2', 'over a real connection: at once, whole, and ended by the server', { samples: 3 }, async (check) => {
  const app = await open(check, { sources: restless() }), { port } = await app.listen()
  const one = await openHttpStream(port), two = await openHttpStream(port)
  check.after(() => { one.hangUp(); two.hangUp() })
  assert.match(one.response.headers['content-type'] ?? '', /^text\/event-stream\b/)
  await until('a snapshot', () => messagesIn(one.text()).length === 1 && messagesIn(two.text()).length === 1)
  for (let i = 0; i < 30; i++) {
    await app.advance(SEC)
    if (i === 10) two.hangUp()
  }
  const fresh = await newClient(app)
  await until('the last message', () => messagesIn(one.text()).at(-1)?.seq === fresh.seq)
  let picture: LivePicture | undefined
  for (const message of messagesIn(one.text())) {
    const applied = applyStreamMessage(picture, message)
    assert.equal(applied.needSnapshot, false)
    picture = applied.picture
  }
  assert.deepEqual(stateOf(picture!), fresh); check.sample()
  const closing = app.close()
  await until('the end', () => one.ended()); check.sample()
  await closing
  await assert.rejects(openHttpStream(port)); check.sample()
})
