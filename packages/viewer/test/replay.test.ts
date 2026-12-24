// The replay controller against an invented recording: a frame every 10 s for 3 h, with one aircraft whose callsign says
// the minute, and a gap of 5 min. The rules alone are in tests/acceptance/RPL-1.test.ts.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog } from '@msp-live/engine/shared'
import type { AirportPack, HistoryIndex, LivePicture, MapSetup, Movement, Ms, RecordedFrame, RecordedStatus, StreamMessage } from '@msp-live/model'
import { encodeHistory } from '@msp-live/model'
import { createReplay, isMadeUp, createReplayClock, createStore } from '@msp-live/viewer'
import type { Traffic } from '@msp-live/viewer'

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN
const TO = Date.UTC(2026, 0, 15, 18, 5), FROM = TO - 3 * HOUR, GAP = [FROM + 60 * MIN, FROM + 65 * MIN] as const
const envelope = { apiVersion: 1, airport: 'kxyz', mode: 'live', serverNow: TO } as const
const fact = <T>(value: T) => ({ value, basis: 'inferred', source: 'engine', asOf: FROM }) as const
const status: RecordedStatus = { role: fact('passing'), phase: fact('level'), goAround: false, liftedOffHere: false, landedHere: false, runway: { state: 'unknown', reason: 'not-applicable' } }
const frames: RecordedFrame[] = []
for (let t = FROM; t <= TO; t += 10 * SEC) if (t < GAP[0] || t >= GAP[1]) frames.push({
  t, simulated: false, runwaysInUse: ['30L'],
  aircraft: [{ aircraftId: 'icao:a00001', kind: 'jet', status, identity: { callsign: fact(`M${(t - FROM) / MIN | 0}`) }, position: { observedAt: t - 500, receivedAt: t, movedAt: t - 500, source: 'test', method: 'adsb', lat: 45, lon: -93 + (t - FROM) / HOUR, ground: 'air', altBaroFt: 9000 } }],
})
const index: HistoryIndex = {
  ...envelope, enabled: true, from: FROM, to: TO, frames: frames.length, simulatedFrames: 0, movements3h: 6,
  buckets: [{ t: FROM + 10 * MIN, arrivals: 6, departures: 0 }, { t: TO - 5 * MIN, arrivals: 0, departures: 0 }],
}
const pack = { id: 'kxyz' } as AirportPack // nothing here reads more of it
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await null }

function make({ index: shown = index, arriving = 0, recorded = frames } = {}) {
  let now = TO + HOUR
  const store = createStore(pack, {} as MapSetup, createCatalog()), clock = createReplayClock({ now: () => now, setTimer: () => () => {} })
  const asked: { from: Ms; to: Ms; answer(ok?: boolean): void }[] = [], restarts: (readonly Traffic[])[] = []
  const it = { hold: false, broken: false, indexes: [] as (() => void)[], holdIndex: false }
  const live: LivePicture = { ...envelope, epoch: 'e', seq: 1, positions: { ok: true }, sources: [], flights: new Map(), counts: { arriving, departing: 0, ground: 0, passing: 0, vehicle: 0 }, runwaysInUse: [] }
  store.applyStream({ type: 'snapshot', ...live, flights: [] } as StreamMessage)
  const replay = createReplay({
    store, clock, restarted: (before) => { restarts.push(before) },
    api: {
      historyIndex: () => new Promise((resolve) => { if (it.holdIndex) it.indexes.push(() => resolve(shown)); else resolve(shown) }),
      history: (from, to) => new Promise((resolve, reject) => {
        const answer = (ok = true): void => { if (ok) resolve(encodeHistory(envelope, from, to, recorded.filter(({ t }) => t >= from && t <= to))); else reject(new Error('gone')) }
        asked.push({ from, to, answer })
        if (!it.hold) answer(!it.broken)
      }),
    },
  })
  const callsign = (): string | undefined => store.shown?.flights.get('icao:a00001')?.callsign?.value
  return { store, clock, replay, asked, restarts, it, callsign, pass(ms: number) { now += ms; replay.step() }, get state() { return store.state.replay } }
}
const minute = (at: Ms): string => `M${(at - FROM) / MIN | 0}`

test('it opens 30 min back, or at the busiest hour when nothing arrives; what is on screen is the newest frame', async () => {
  const busy = make({ arriving: 1 })
  assert.equal(await busy.replay.open(), true)
  assert.deepEqual([busy.state?.at, busy.state?.rate, busy.state?.playing, busy.state?.from, busy.state?.to], [TO - 30 * MIN, 30, true, FROM, TO])
  assert.deepEqual([busy.store.shown?.kind, busy.callsign(), busy.store.shown?.counts.passing, busy.store.shown?.runwaysInUse.length], ['replay', minute(TO - 30 * MIN), 1, 1])
  const quiet = make()
  await quiet.replay.open()
  assert.equal(quiet.state?.at, FROM + 10 * MIN)
})

test('the playhead moves at each speed, fetches ahead, crosses the edge of a piece, and stops at the end', async () => {
  const one = make()
  await one.replay.open({ at: FROM + 20 * MIN, rate: 10 }) // 15:25, five minutes before an edge
  assert.deepEqual(one.asked.map(({ from }) => from), [Date.UTC(2026, 0, 15, 15), Date.UTC(2026, 0, 15, 15, 30)])
  assert.ok(one.asked.every(({ from, to }) => to - from < 30 * MIN))
  one.pass(6 * SEC)
  assert.deepEqual([one.state?.at, one.callsign()], [FROM + 21 * MIN, 'M21'])
  one.replay.setRate(60)
  for (let i = 0; i < 5; i++) one.pass(SEC)
  assert.deepEqual([one.state?.at, one.callsign(), one.state?.loading], [FROM + 26 * MIN, 'M26', false])
  assert.equal(new Set(one.asked.map(({ from }) => from)).size, one.asked.length, 'none is asked for twice')
  one.replay.setPlaying(false)
  one.pass(HOUR)
  assert.equal(one.state?.at, FROM + 26 * MIN)

  await one.replay.seek(TO - 30 * SEC, true)
  one.pass(SEC)
  assert.deepEqual([one.state?.at, one.state?.playing, one.state?.atEnd, one.callsign()], [TO, false, true, 'M180'])
  one.replay.setPlaying(true)
  await settle()
  assert.deepEqual([one.state?.at, one.state?.playing, one.state?.atEnd], [TO - 30 * MIN, true, false])
})

test('just after the edge of a piece the last frame of the piece before it is on screen', async () => {
  const late = frames.map((frame) => ({ ...frame, t: frame.t + 4 * SEC })), { replay, callsign } = make({ recorded: late })
  await replay.open()
  const edge = FROM + 25 * MIN         // half past: the next frame comes 4 s later
  replay.seek(edge + 2 * SEC)
  await settle()
  assert.equal(callsign(), 'M24')
})

test('a seek gives the two minutes before it to the trails, apart from the store', async () => {
  const one = make(), told: unknown[] = []
  await one.replay.open({ playing: false })
  one.store.on('traffic', () => told.push(one.store.shown?.at))
  one.restarts.length = 0
  await one.replay.seek(FROM + 90 * MIN + 3 * SEC)
  assert.deepEqual(one.restarts.map((before) => before.length), [0, 11], 'the last of the twelve is the picture itself')
  assert.deepEqual([one.restarts[1]!.at(0)!.at, one.restarts[1]!.at(-1)!.at], [FROM + 88 * MIN + 10 * SEC, FROM + 90 * MIN - 10 * SEC])
  assert.deepEqual(told, [undefined, FROM + 90 * MIN])
  assert.deepEqual([one.state?.playing, one.state?.at], [false, FROM + 90 * MIN + 3 * SEC])
  await one.replay.seek(TO + HOUR)
  assert.equal(one.state?.at, TO)
})

test('in a gap of the recording the sky is empty after a minute, by seeking and by playing', async () => {
  const one = make()
  await one.replay.open({ at: GAP[0] + 40 * SEC, rate: 1 })
  assert.equal(one.callsign(), 'M59')
  one.pass(20 * SEC)
  assert.equal(one.store.shown?.flights.size, 0)
  await one.replay.seek(GAP[0] + 3 * MIN)
  assert.equal(one.store.shown?.flights.size, 0)
  one.pass(2 * MIN)
  assert.equal(one.callsign(), 'M65')
})

test('only the newest of several seeks and openings counts, and an opening that comes to nothing stops no seek', async () => {
  const one = make()
  await one.replay.open({ playing: false })
  one.it.hold = true
  const first = one.replay.seek(FROM + 2 * HOUR), second = one.replay.seek(FROM + HOUR + 10 * MIN)
  assert.deepEqual([one.state?.loading, one.state?.at, one.store.shown], [true, FROM + 70 * MIN, undefined])
  one.replay.setRate(60)
  one.replay.setPlaying(true)
  const { length } = one.asked, piece = one.asked.findIndex(({ from }) => from > FROM + 100 * MIN && from <= FROM + 2 * HOUR)
  assert.ok(piece >= 0 && piece < length - 1)
  one.asked[piece]!.answer()           // all the first one waits for
  await settle()
  assert.equal(one.state?.loading, true, 'the second one still waits')
  for (const { answer } of one.asked) answer()
  await Promise.all([first, second])
  assert.deepEqual([one.state?.loading, one.callsign(), one.clock.rate, one.clock.playing], [false, 'M70', 60, true])

  const other = make({ index: { ...index, frames: 0 } })
  assert.equal(await other.replay.open(), false)
  assert.equal(other.state, undefined)

  const late = make()
  late.it.holdIndex = true
  const opening = late.replay.open()
  late.replay.close()
  late.it.indexes[0]!()
  assert.equal(await opening, undefined, 'back to live was asked for meanwhile')
  const old = late.replay.open(), next = late.replay.open({ rate: 1 })
  for (const give of late.it.indexes) give()
  assert.deepEqual([await old, await next, late.state?.rate], [undefined, true, 1])

  await late.replay.seek(FROM + 5 * MIN)
  late.it.hold = true
  const seeking = late.replay.seek(FROM + 100 * MIN), none = late.replay.open({ flight: { t: TO + MIN } as Movement })
  late.it.indexes.at(-1)!()
  assert.equal(await none, false)
  for (const { answer } of late.asked) answer()
  await seeking
  assert.deepEqual([late.state?.loading, late.callsign()], [false, 'M100'])
})

test('a piece that is late holds the playhead; one that cannot be had stops it, and play tries again', async () => {
  const one = make()
  one.it.hold = true
  const opening = one.replay.open({ at: FROM + 24 * MIN, rate: 60 })
  await settle()
  one.asked[0]!.answer()               // the first piece, not the one after it
  await opening
  one.pass(2 * SEC)
  assert.deepEqual([one.state?.at, one.state?.loading, one.state?.playing], [FROM + 26 * MIN, true, true])
  one.pass(10 * SEC)
  assert.equal(one.state?.at, FROM + 26 * MIN)
  one.asked[1]!.answer(false)
  await settle()
  assert.deepEqual([one.state?.loading, one.state?.playing, one.store.shown], [false, false, undefined])
  one.it.hold = false
  one.replay.setPlaying(true)
  one.pass(0)
  await settle()
  assert.deepEqual([one.state?.loading, one.state?.playing, one.callsign()], [false, true, 'M26'])
})

test('without the server an opening rejects and changes nothing; a failed piece ahead is asked for again', async () => {
  const one = make()
  one.it.broken = true
  await assert.rejects(one.replay.open(), /gone/)
  assert.equal(one.state, undefined)
  one.it.broken = false
  await one.replay.open({ at: FROM + MIN, rate: 1 })
  one.it.broken = true
  await one.replay.seek(FROM + 25 * MIN + 30 * SEC, true) // the piece after next fails
  await settle()
  const before = one.asked.length
  one.pass(10 * SEC)
  assert.equal(one.asked.length, before, 'not in every frame')
  one.it.broken = false
  one.pass(30 * SEC)
  await settle()
  assert.equal(one.asked.length, before + 1)
})

test('a clip keeps to its flight, and back to live is at once', async () => {
  const t = FROM + 90 * MIN, flight: Movement = { id: 'x', aircraftId: 'icao:a00001', direction: 'arrival', partial: false, t, notBefore: t - SEC, since: FROM, end: t + 4 * MIN, aliases: [], simulated: false }
  const one = make()
  await one.replay.open({ flight })
  assert.deepEqual(one.replay.place(), { flight, at: t - 90 * SEC, rate: 1, playing: true })
  assert.deepEqual([one.state?.from, one.state?.to], [t - 5 * MIN, t + 4 * MIN])
  one.replay.close()
  assert.deepEqual([one.store.shown?.kind, one.state, one.replay.place(), one.store.state.replayed], ['live', undefined, undefined, undefined])
  assert.equal(await one.replay.open({ flight: { ...flight, t: TO + MIN } }), false)
})

// The flight is one that is heard only from `heard` on, between two frames; the recording has it from the next frame.
const heardFrom = (heard: Ms): RecordedFrame[] => frames.map((frame) => ({ ...frame, aircraft: frame.t < heard ? [] : frame.aircraft }))
const clip = (t: Ms, more: Partial<Movement>): Movement => ({ id: 'x', aircraftId: 'icao:a00001', direction: 'arrival', partial: false, t, notBefore: t - SEC, since: t, end: t + 2 * MIN, aliases: [], simulated: false, ...more })

test('a clip opens at the first frame that has its aircraft', async () => {
  // An arrival heard from 62 s before its landing. The landing itself would leave out the whole approach.
  const t = FROM + 90 * MIN + 5 * SEC, one = make({ recorded: heardFrom(t - 62 * SEC) }), arrival = clip(t, { since: t - 62 * SEC })
  assert.equal(await one.replay.open({ flight: arrival }), true)
  assert.deepEqual([one.state?.at, one.state?.from, one.callsign()], [t - 55 * SEC, t - 55 * SEC, 'M89'])

  // A climb after a gap is confirmed by its first report or the one after it, so before the first frame that has it.
  const climb = clip(t + SEC, { direction: 'departure', partial: true, since: t + SEC }), two = make({ recorded: heardFrom(t + SEC) })
  assert.equal(await two.replay.open({ flight: climb }), true)
  assert.deepEqual([two.state?.at, two.callsign()], [t + 5 * SEC, 'M90'])

  // Into the next piece of the recording, which begins at 16:30.
  const edge = Date.UTC(2026, 0, 15, 16, 30) + 3 * MIN, three = make({ recorded: heardFrom(edge - 20 * SEC) })
  await three.replay.open({ flight: clip(edge, { since: edge - 5 * MIN }) })
  assert.equal(three.state?.at, edge - 20 * SEC)
  const four = make({ recorded: heardFrom(edge) }), before = edge - 3 * MIN - 5 * SEC
  await four.replay.open({ flight: clip(before, { since: before, end: edge + MIN }) })
  assert.equal(four.state?.at, edge)

  // Put back where it was: not at its beginning.
  await one.replay.open({ flight: arrival, at: t + 5 * SEC, playing: false })
  assert.deepEqual([one.state?.at, one.state?.playing], [t + 5 * SEC, false])
})

test('a clip without its aircraft does not open, and what is on screen stays', async () => {
  const one = make({ recorded: heardFrom(TO) })
  await one.replay.open({ at: FROM + MIN, rate: 1 })
  assert.equal(await one.replay.open({ flight: clip(FROM + 90 * MIN, {}) }), false)
  assert.deepEqual([one.state?.flight, one.state?.at], [undefined, FROM + MIN])
  one.it.hold = true
  const opening = one.replay.open({ flight: clip(FROM + 150 * MIN, {}) })
  await settle()
  void one.replay.seek(FROM + 2 * MIN)
  for (const { answer } of one.asked) answer()
  assert.equal(await opening, undefined, 'overtaken by a seek: that is no failure')
})

test('made-up traffic is never called real, also not while loading or in a gap', async () => {
  const made = { ...index, simulatedFrames: 9 }
  assert.deepEqual([isMadeUp({ index }), isMadeUp({ index: made }), isMadeUp({ index: made }, { simulated: false }), isMadeUp({ index }, { simulated: true }), isMadeUp({ index, simulation: 'rush' })], [false, true, false, true, true])
  const one = make({ index: made })
  await one.replay.open({ at: GAP[0] + 3 * MIN, rate: 1 })
  assert.deepEqual([one.store.shown?.flights.size, one.store.shown?.simulated], [0, true])
})
