import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ENGINE_VERSION } from '@msp-live/engine'
import { createHistoryStore, createMemoryStorage, createVirtualClock, isPlayable, loadState, SAVED_STATE_MAX_AGE_MS, saveState } from '@msp-live/server'
import type { HistoryStore, SavedState, Storage, VirtualClock } from '@msp-live/server'
import type { AcceptedPosition, AirportPack, Movement, RecordedFrame, RecordedStatus } from '@msp-live/model'

const SEC = 1000, MIN = 60_000, HOUR = 3_600_000, T0 = Date.UTC(2026, 0, 15, 18), MB = 1024 * 1024
const pack = { id: 'here' } as AirportPack
const FILE = 'traffic-2026-01-15T18.ndjson.gz'
const status: RecordedStatus = {
  role: { value: 'ground', basis: 'observed', source: 'engine', asOf: T0 }, phase: { value: 'stopped', basis: 'observed', source: 'engine', asOf: T0 },
  goAround: false, liftedOffHere: false, landedHere: true, runway: { state: 'unknown', reason: 'not-applicable' },
}
const frame = (t: number, position: Partial<AcceptedPosition> = {}, count = 1): RecordedFrame => ({
  t, simulated: false, runwaysInUse: ['36'],
  aircraft: Array.from({ length: count }, (_, i) => ({
    aircraftId: `icao:${(0xa00000 + i).toString(16)}` as const, kind: 'jet', identity: { callsign: { value: 'TST1', basis: 'reported', source: 'feed', asOf: T0 } }, status,
    position: { observedAt: t - 1200, receivedAt: t - 200, movedAt: t - 5200, source: 'feed', method: 'mlat', lat: 40.12345, lon: -93.54321, ground: 'air', ...position },
  })),
})
const landing = (t: number, more: Partial<Movement> = {}): Movement => ({
  id: `icao:a00000.${t}.arrival`, aircraftId: 'icao:a00000', direction: 'arrival', partial: false, t, notBefore: t - 2000, since: t - 2 * MIN, end: t, aliases: [], runway: '36', simulated: false, ...more,
})
const open = (clock: VirtualClock, storage?: Storage, more: { maxMb?: number; pack?: AirportPack; log?: string[] } = {}): HistoryStore =>
  createHistoryStore({ pack: more.pack ?? pack, clock, maxMb: more.maxMb ?? 150, log: (line) => more.log?.push(line), ...(storage ? { storage } : {}) })
const everything = (store: HistoryStore) => store.range(0, Infinity)
// Numbers no compression can shorten.
const noisy = (t: number, count: number): RecordedFrame => {
  const made = frame(t, {}, count)
  let seed = t % 2147483647
  for (const { position } of made.aircraft) position.altBaroFt = (seed = (seed * 48271) % 2147483647)
  return made
}

test('a frame comes back as it was, before and after it is saved, and whatever happens to the original', () => {
  const clock = createVirtualClock(T0 + MIN), disk = createMemoryStorage(), store = open(clock, disk)
  const frames = [
    frame(T0), { ...frame(T0 + 5 * SEC, { ground: 'unknown', altBaroFt: 0, altGeomHaeFt: -50, groundSpeedKt: 0, trackDeg: 0, trueHeadingDeg: 0, verticalRateFpm: 0 }), simulated: true },
    frame(T0 + 10 * SEC, { ground: 'ground', groundSpeedKt: 12.7, source: 'other' }, 3), { t: T0 + 15 * SEC, simulated: false, runwaysInUse: [], aircraft: [] },
  ]
  const wanted = structuredClone(frames)
  for (const f of frames) store.add(f)
  frames[0]!.aircraft[0]!.position.lat = 0
  frames[0]!.aircraft[0]!.identity = {}
  assert.deepEqual(everything(store), wanted)
  store.flush()
  assert.deepEqual(everything(store), wanted)
  assert.deepEqual(everything(open(clock, disk)), wanted)
  // Correction for the day and details of the method are not recorded.
  store.add(frame(T0 + 20 * SEC, { altCorrectedFt: 5000, methodDetail: 'x' }))
  assert.deepEqual(everything(store).at(-1), frame(T0 + 20 * SEC))
})

test('the first and the last moment of a range belong to it', () => {
  const store = open(createVirtualClock(T0 + HOUR), createMemoryStorage())
  for (let k = 0; k < 40; k++) store.add(frame(T0 + k * 5 * SEC))
  assert.deepEqual(store.range(T0 + 30 * SEC, T0 + 45 * SEC).map((f) => (f.t - T0) / SEC), [30, 35, 40, 45])
})

test('a restart does not take a frame within 5 s of the last one saved', async () => {
  const clock = createVirtualClock(T0), disk = createMemoryStorage()
  const first = open(clock, disk)
  assert.ok(first.offer(() => frame(T0)))
  first.flush()
  await clock.advance(4 * SEC)
  const second = open(clock, disk)
  assert.equal(second.offer(() => assert.fail('a frame was made for nothing')), false)
  await clock.advance(SEC)
  assert.ok(second.offer(() => frame(clock.now())))
  second.flush()
  assert.deepEqual(everything(open(clock, disk)), [frame(T0), frame(T0 + 5 * SEC)]) // the same file goes on
})

test('index: the busiest frame and the movements of each ten minutes, and the newest that can be played', () => {
  const store = open(createVirtualClock(T0 + 4 * HOUR), createMemoryStorage())
  for (const t of [T0, T0 + 30 * MIN, T0 + 70 * MIN, T0 + 200 * MIN]) store.add(frame(t, {}, t === T0 ? 1 : 2))
  store.add({ ...frame(T0 + 201 * MIN), simulated: true })
  const early = landing(T0 + 30 * MIN), playable = landing(T0 + 71 * MIN), unknownRunway = landing(T0 + 100 * MIN), out = landing(T0 + 72 * MIN, { id: 'out', direction: 'departure' })
  delete unknownRunway.runway
  store.addMovements([early, playable, unknownRunway, out, landing(T0 + 80 * MIN, { id: 'partial', partial: true, end: T0 + 81 * MIN })])
  const { buckets, ...rest } = store.index()
  assert.deepEqual(rest, { enabled: true, from: T0, to: T0 + 201 * MIN, frames: 5, simulatedFrames: 1, movements3h: 3, lastPlayableArrival: playable, lastPlayableDeparture: out })
  assert.deepEqual(buckets, [
    { t: T0, arrivals: 0, departures: 0, aircraft: 1 }, { t: T0 + 30 * MIN, arrivals: 1, departures: 0, aircraft: 2 }, { t: T0 + 70 * MIN, arrivals: 1, departures: 1, aircraft: 2 },
    { t: T0 + 100 * MIN, arrivals: 1, departures: 0 }, { t: T0 + 200 * MIN, arrivals: 0, departures: 0, aircraft: 2 },
  ])
})

test('movements: not from before the record, cut to it, the newer of two with one id, and no partial clip of one report', () => {
  const store = open(createVirtualClock(T0 + HOUR), createMemoryStorage())
  assert.deepEqual([store.movements(), store.index()], [[], { enabled: true, frames: 0, simulatedFrames: 0, buckets: [], movements3h: 0 }])
  store.add(frame(T0))
  store.add(frame(T0 + 2 * MIN))
  const t = T0 + MIN, before = landing(T0 + SEC), one = landing(T0 + 5 * MIN, { id: 'one', partial: true, since: T0 + 5 * MIN })
  store.addMovements([before, one, landing(t), landing(t, { end: t + MIN })])
  assert.deepEqual(store.movements(), [landing(t, { since: T0, end: t + MIN })])
})

test('a movement is listed and counted once a frame has reached it, for a replay cannot show it before', () => {
  const store = open(createVirtualClock(T0 + HOUR), createMemoryStorage()), t = T0 + 3 * SEC
  store.add(frame(T0))
  store.addMovements([landing(t, { notBefore: T0 })])
  assert.deepEqual([store.movements().length, store.index().movements3h, store.index().buckets[0]?.arrivals], [0, 0, 0])
  store.add(frame(T0 + 5 * SEC))
  assert.deepEqual([store.movements().length, store.index().movements3h, store.index().buckets[0]?.arrivals], [1, 1, 1])
})

test('an event confirmed again by the next report after a restart is the one already recorded', () => {
  const store = open(createVirtualClock(T0 + 2 * HOUR), createMemoryStorage()), t = T0 + HOUR - SEC
  store.add(frame(T0))
  store.add(frame(t))
  store.add(frame(t + MIN))
  store.addMovements([landing(t)])
  store.addMovements([landing(t + 2 * SEC, { end: t + 40 * SEC })]) // in the next hour's file
  store.addMovements([landing(t + 21 * SEC), landing(t + 3 * SEC, { id: 'out', direction: 'departure' }), landing(t + 4 * SEC, { id: 'other', aircraftId: 'icao:a00001' })])
  assert.deepEqual(store.movements().map((m) => [m.id, (m.end - t) / SEC]), [[landing(t + 21 * SEC).id, 21], ['other', 4], ['out', 3], [landing(t).id, 40]])
})

test('playable: a known runway, and 50 s before a landing or 20 s before a take-off', () => {
  const t = T0, unknownRunway = landing(t)
  delete unknownRunway.runway
  assert.deepEqual([landing(t, { since: t - 50 * SEC }), landing(t, { since: t - 49 * SEC }), landing(t, { direction: 'departure', since: t - 20 * SEC }), landing(t, { direction: 'departure', since: t - 19 * SEC }), landing(t, { partial: true }), unknownRunway].map(isPlayable),
    [true, false, true, false, false, false])
})

test('an hour that is only on disk keeps its frames when one of its flights is changed', async () => {
  const clock = createVirtualClock(T0 + MIN), disk = createMemoryStorage(), store = open(clock, disk)
  const frames = [frame(T0), frame(T0 + 40 * SEC)]
  for (const f of frames) store.add(f)
  store.addMovements([landing(T0 + 30 * SEC)])
  store.flush()
  await clock.advance(5 * HOUR)
  store.flush() // out of memory
  assert.equal(everything(store).length, 2)
  store.flush()
  store.addMovements([landing(T0 + 30 * SEC, { aliases: ['LATE1'] })])
  store.flush()
  const again = open(clock, disk)
  assert.deepEqual([everything(again), again.movements()[0]?.aliases], [frames, ['LATE1']])
  // Somebody deletes the file: what is gone is not in the index either.
  disk.remove(FILE)
  store.flush()
  assert.deepEqual([everything(store), store.index().frames], [[], 0])
})

test('the limit holds when only another of our files grew, and when not even one block fits', () => {
  const clock = createVirtualClock(T0 + 20 * MIN), disk = createMemoryStorage(), store = open(clock, disk, { maxMb: 1 })
  const total = () => disk.list().reduce((sum, { bytes }) => sum + bytes, 0)
  for (let k = 0; k < 240; k++) store.add(noisy(T0 + k * 5 * SEC, 300))
  store.flush()
  assert.ok(total() > 0.6 * MB && total() <= MB, `${total()} bytes`)
  const before = store.index()
  disk.write('engine-state.json', new Uint8Array(MB / 2))
  store.flush()
  assert.ok(total() > 0.8 * MB && total() <= MB, `${total()} bytes`)
  const after = store.index()
  assert.ok(after.frames < before.frames && after.to === before.to && after.from! > before.from!, 'the oldest went')
  assert.deepEqual(open(clock, disk).index(), after, 'what is on disk is what the index says')
  disk.write('engine-state.json', new Uint8Array(MB - 10))
  store.flush()
  assert.deepEqual(disk.list().map((f) => f.name), ['engine-state.json'])
  assert.equal(everything(store).at(-1)?.t, before.to, 'still in memory')
  disk.write('engine-state.json', new Uint8Array(10))
  store.flush()
  assert.equal(open(clock, disk).index().to, before.to, 'saved as soon as there is room')
})

test('a file of another airport is not written over, and goes after 24 hours like the rest', async () => {
  const clock = createVirtualClock(T0), disk = createMemoryStorage(), elsewhere = open(clock, disk, { pack: { id: 'elsewhere' } as AirportPack })
  elsewhere.add(frame(T0))
  elsewhere.flush()
  const bytes = disk.read(FILE)!, log: string[] = [], store = open(clock, disk, { log })
  assert.equal(log.length, 1)
  await clock.advance(10 * SEC)
  store.add(frame(clock.now()))
  store.flush()
  assert.deepEqual(disk.read(FILE), bytes)
  assert.equal(everything(store).length, 1, 'ours is in memory')
  await clock.advance(24 * HOUR)
  store.flush()
  assert.ok(disk.read(FILE))
  await clock.advance(HOUR)
  store.flush()
  assert.deepEqual(disk.list(), [])
})

test('a full disk loses nothing that is in memory, and the log does not name the folder', () => {
  const clock = createVirtualClock(T0), disk = createMemoryStorage(), log: string[] = []
  let full = true
  const write: Storage['write'] = (name, data) => {
    if (full) throw Object.assign(new Error("ENOSPC: no space left on device, open '/secret/place'"), { code: 'ENOSPC' })
    disk.write(name, data)
  }
  const store = open(clock, { ...disk, write }, { log })
  store.add(frame(T0))
  store.flush()
  assert.equal(log.length, 1)
  assert.match(log[0]!, /ENOSPC/)
  assert.doesNotMatch(log[0]!, /secret/)
  full = false
  store.flush()
  assert.deepEqual(everything(open(clock, disk)), [frame(T0)])
})

test('without storage the older hours stay in memory, for 24 hours and within the limit', async () => {
  const clock = createVirtualClock(T0), store = open(clock), small = open(clock, undefined, { maxMb: 1 })
  for (let hour = 0; hour < 30; hour++) {
    store.add(frame(clock.now()))
    for (let k = 0; k < 60; k++) small.add(noisy(clock.now() + k * 5 * SEC, 300))
    await clock.advance(HOUR)
    store.flush()
    small.flush()
  }
  assert.deepEqual(everything(store).map((f) => (clock.now() - f.t) / HOUR), Array.from({ length: 24 }, (_, i) => 24 - i))
  const kept = small.index()
  assert.equal(kept.to, clock.now() - HOUR + 295 * SEC)
  // 300 random numbers of 31 bits are at least 1,162 bytes, so 1 MB cannot hold more than 902 of the 1,800 frames.
  assert.ok(kept.frames >= 100 && kept.frames <= 902, `${kept.frames} frames`)
})

test('saved state: loaded up to 10 minutes later, and only by the same rules at the same airport', () => {
  const disk = createMemoryStorage()
  const state: SavedState = { version: 1, at: T0, engine: { engineVersion: ENGINE_VERSION, packId: 'here', at: T0, state: { any: [1] } }, tracks: [] }
  assert.equal(loadState(disk, pack, T0), undefined)
  saveState(disk, state)
  assert.deepEqual([loadState(disk, pack, T0), loadState(disk, pack, T0 + SAVED_STATE_MAX_AGE_MS - 1)], [state, state])
  assert.deepEqual([loadState(disk, pack, T0 + SAVED_STATE_MAX_AGE_MS), loadState(disk, pack, T0 - 1), loadState(disk, { id: 'elsewhere' } as AirportPack, T0)], [undefined, undefined, undefined])
  for (const wrong of [{ ...state, version: 2 }, { ...state, engine: { ...state.engine, engineVersion: 'x' } }, { ...state, tracks: undefined }, { ...state, at: undefined }, { ...state, engine: undefined }, null, 7]) {
    disk.write('engine-state.json', new TextEncoder().encode(JSON.stringify(wrong)))
    assert.equal(loadState(disk, pack, T0), undefined, JSON.stringify(wrong))
  }
  disk.write('engine-state.json', new TextEncoder().encode('{"version":1,"at'))
  assert.equal(loadState(disk, pack, T0), undefined)
})

test('frames from the future, left by a clock that was ahead, do not stop the recording', () => {
  const ahead = 3 * 24 * HOUR, disk = createMemoryStorage(), wrong = open(createVirtualClock(T0 + ahead + 2 * MIN), disk)
  for (let t = T0 + ahead; t <= T0 + ahead + 2 * MIN; t += 5 * SEC) wrong.add(frame(t))
  wrong.addMovements([landing(T0 + ahead + MIN)])
  wrong.flush()
  const log: string[] = [], clock = createVirtualClock(T0), store = open(clock, disk, { log })
  assert.deepEqual(log, ['history: traffic-2026-01-18T18.ndjson.gz is from the future and is left alone'])
  assert.deepEqual([store.index().frames, store.movements()], [0, []])
  assert.equal(store.offer(() => frame(T0)), true)
  store.flush()
  assert.deepEqual(everything(open(clock, disk)), [frame(T0)])
  assert.equal(disk.list().length, 2)
})

test('an hour that is partly in the future keeps the part before now, on disk too', async () => {
  const disk = createMemoryStorage(), wrong = open(createVirtualClock(T0 + 10 * MIN), disk)
  for (let t = T0; t <= T0 + 10 * MIN; t += 5 * SEC) wrong.add(frame(t))
  wrong.addMovements([landing(T0 + 3 * MIN), landing(T0 + 8 * MIN)])
  wrong.flush()
  const clock = createVirtualClock(T0 + 5 * MIN), store = open(clock, disk)
  const last = store.index().to!
  assert.ok(last <= T0 + 5 * MIN && last >= T0 + 4 * MIN, 'at most the block of a minute that holds this moment is lost')
  assert.equal(store.offer(() => frame(T0 + 5 * MIN)), true)
  store.flush()
  await clock.advance(10 * MIN)
  const again = open(clock, disk), times = everything(again).map(({ t }) => t)
  assert.deepEqual(times, times.toSorted((a, b) => a - b))
  assert.deepEqual([times.length, again.index().frames, times.at(-1), again.movements().length], [(last - T0) / 5000 + 2, times.length, T0 + 5 * MIN, 1])
})

const every5s = (from: number, before: number) => Array.from({ length: (before - from) / (5 * SEC) }, (_, i) => from + i * 5 * SEC)
const timesIn = (store: HistoryStore) => everything(store).map(({ t }) => t)
// Two aircraft in each frame, and one in those recorded later, to tell them apart.
const OLD = 2, oldIn = (store: HistoryStore) => everything(store).filter(({ aircraft }) => aircraft.length === OLD).map(({ t }) => t)
const recordedFrom = (from: number, to: number, movements: Movement[] = []): Storage => {
  const disk = createMemoryStorage(), store = open(createVirtualClock(to), disk)
  for (let t = from; t <= to; t += 5 * SEC) store.add(frame(t, {}, OLD))
  store.addMovements(movements)
  store.flush()
  return disk
}
// As the app does it: a frame every 5 s, if a source answers, and a save every minute.
const recordFor = async (clock: VirtualClock, store: HistoryStore, ms: number, answers = true): Promise<void> => {
  for (const until = clock.now() + ms; clock.now() < until; await clock.advance(5 * SEC)) {
    if (answers) store.offer(() => frame(clock.now()))
    if (clock.now() % MIN < 5 * SEC) store.flush()
  }
}
const jumpTo = (clock: VirtualClock, t: number) => clock.advance(t - clock.now())
// Now, and after a restart.
const bothOf = (store: HistoryStore, clock: VirtualClock, disk: Storage): HistoryStore[] => { store.flush(); return [store, open(clock, disk)] }

test('hours recorded before a start with the clock behind are all there again once it is right', async () => {
  const end = T0 + 2 * HOUR + 40 * MIN, disk = recordedFrom(T0, end)
  const clock = createVirtualClock(T0 - 10 * MIN), store = open(clock, disk)
  await recordFor(clock, store, 2 * MIN)
  assert.equal(store.index().frames, 24, 'only what was recorded since, while it is behind')
  await jumpTo(clock, end + MIN)
  await recordFor(clock, store, 2 * MIN)
  const wanted = [...every5s(T0 - 10 * MIN, T0 - 8 * MIN), ...every5s(T0, end + 5 * SEC), ...every5s(end + MIN, end + 3 * MIN)]
  for (const one of bothOf(store, clock, disk)) assert.deepEqual([timesIn(one), one.index().frames], [wanted, wanted.length])
})

test('the rest of the hour in which a clock that is behind starts comes back too, but for a minute', async () => {
  const flights = [landing(T0 + 3 * MIN), landing(T0 + 30 * MIN)]
  // Right again in the same hour, and in a later one, with a flight before the first frame: between two saves, and right
  // after one.
  for (const [end, before] of [[T0 + 40 * MIN, flights], [T0 + 90 * MIN, flights], [T0 + 90 * MIN, []]] as const) {
    const disk = recordedFrom(T0, end, [...before])
    const clock = createVirtualClock(T0 + 5 * MIN + 2 * SEC), store = open(clock, disk)
    await recordFor(clock, store, 2 * MIN + 20 * SEC)
    if (before.length === 0) store.flush()
    await jumpTo(clock, end + MIN)
    store.addMovements([landing(end)])
    await recordFor(clock, store, MIN)
    for (const one of bothOf(store, clock, disk)) {
      const times = timesIn(one), longest = Math.max(...times.slice(1).map((t, i) => t - times[i]!))
      assert.deepEqual(times, times.toSorted((a, b) => a - b))
      assert.ok(longest <= MIN + 5 * SEC, `${longest / SEC} s are missing`)
      assert.deepEqual([times[0], times.at(-1), one.index().frames, one.movements().map((m) => m.t)], [T0, clock.now() - 5 * SEC, times.length, [end, ...before.map((m) => m.t).reverse()]])
    }
  }
})

test('no frame within 5 s of the last one that came back', async () => {
  for (const start of [T0 + 5 * MIN, T0 - 5 * MIN]) { // in the same hour, and in the one before
    const clock = createVirtualClock(start), store = open(clock, recordedFrom(T0, T0 + 40 * MIN))
    await jumpTo(clock, T0 + 40 * MIN + 4 * SEC)
    assert.equal(store.offer(() => assert.fail('a frame was made for nothing')), false)
    await clock.advance(SEC)
    assert.equal(store.offer(() => frame(clock.now())), true)
  }
})

test('a landing just before a start with the clock behind stays, and gets the end of its clip back', async () => {
  const flight = landing(T0 + HOUR - 20 * SEC, { end: T0 + HOUR + 100 * SEC })
  for (const [start, after, end] of [
    [T0 + HOUR - 15 * SEC, 5 * SEC, flight.end], [T0 + HOUR + 10 * SEC, 5 * SEC, flight.end], // its clip goes on in the next hour
    [T0 + HOUR + 10 * SEC, 2 * MIN, T0 + HOUR + 10 * SEC], // the wrong clock ran over the end of it
  ] as const) {
    const disk = recordedFrom(T0 + 30 * MIN, T0 + 90 * MIN, [flight]), clock = createVirtualClock(start), store = open(clock, disk)
    await recordFor(clock, store, after)
    store.flush()
    await jumpTo(clock, T0 + 91 * MIN)
    await recordFor(clock, store, 5 * SEC)
    for (const one of bothOf(store, clock, disk)) assert.deepEqual(one.movements(), [{ ...flight, end }])
  }
})

test('what a clock that was ahead recorded does not come back when that time is reached', async () => {
  const disk = recordedFrom(T0, T0 + 70 * MIN), clock = createVirtualClock(T0 - 2 * MIN), store = open(clock, disk) // two files
  await recordFor(clock, store, 75 * MIN)
  for (const one of bothOf(store, clock, disk)) assert.deepEqual([oldIn(one), timesIn(one)], [[], every5s(T0 - 2 * MIN, T0 + 73 * MIN)])
})

test('nor does it when no source answers meanwhile', async () => {
  const disk = recordedFrom(T0 + 2 * SEC, T0 + 70 * MIN), clock = createVirtualClock(T0 - 2 * MIN), store = open(clock, disk)
  await recordFor(clock, store, 4 * MIN)
  await recordFor(clock, store, 5 * MIN, false)
  await recordFor(clock, store, MIN)
  for (const one of bothOf(store, clock, disk)) assert.deepEqual([oldIn(one), one.index().frames], [[], 60])
})

test('files that cannot be read when their hour comes are read later, by the same rules', async () => {
  let busy = false
  const but = (disk: Storage): Storage => ({ ...disk, read(name) { if (busy) throw Object.assign(new Error('busy'), { code: 'EMFILE' }); return disk.read(name) } })
  // The clock was ahead, and that time is reached: after the start, or before it.
  for (const start of [T0 - MIN, T0]) {
    const ahead = recordedFrom(T0, T0 + 50 * MIN), clock = createVirtualClock(start)
    busy = start === T0
    const store = open(clock, but(ahead))
    await recordFor(clock, store, MIN)
    busy = true
    await recordFor(clock, store, 2 * MIN)
    busy = false
    await recordFor(clock, store, 2 * MIN)
    for (const one of bothOf(store, clock, ahead)) assert.deepEqual([oldIn(one), timesIn(one)], [[], every5s(start, start + 5 * MIN)])
  }
  // The clock was behind, and is right again.
  const real = recordedFrom(T0, T0 + 150 * MIN), late = createVirtualClock(T0 - MIN), other = open(late, but(real))
  busy = true
  await jumpTo(late, T0 + 151 * MIN)
  await recordFor(late, other, MIN)
  busy = false
  for (const one of bothOf(other, late, real)) assert.deepEqual(timesIn(one), [...every5s(T0, T0 + 150 * MIN + 5 * SEC), ...every5s(T0 + 151 * MIN, T0 + 152 * MIN)])
})

test('a file of another airport from an hour ahead is not written over when that hour comes', async () => {
  const disk = createMemoryStorage(), elsewhere = open(createVirtualClock(T0 + MIN), disk, { pack: { id: 'elsewhere' } as AirportPack })
  elsewhere.add(frame(T0))
  elsewhere.flush()
  const bytes = disk.read(FILE), clock = createVirtualClock(T0 - 2 * MIN), store = open(clock, disk)
  await recordFor(clock, store, 5 * MIN)
  store.flush()
  assert.deepEqual(disk.read(FILE), bytes)
})

test('files from the future make room first', () => {
  const disk = createMemoryStorage(), future = 'traffic-2026-01-18T18.ndjson.gz'
  disk.write(future, new Uint8Array(MB))
  const store = open(createVirtualClock(T0 + MIN), disk, { maxMb: 0.5 })
  store.add(frame(T0))
  store.flush()
  assert.deepEqual(disk.list().map(({ name }) => name), [FILE])
})

test('an hour whose file cannot be read for a moment is neither forgotten nor written over', async () => {
  const disk = createMemoryStorage(), clock = createVirtualClock(T0)
  let busy = false
  const storage: Storage = { ...disk, read(name) { if (busy) throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }); return disk.read(name) } }
  const store = open(clock, storage), frames = Array.from({ length: 100 }, (_, i) => frame(T0 + i * 5 * SEC))
  for (const f of frames) store.add(f)
  store.addMovements([landing(T0 + 4 * MIN)])
  await clock.advance(5 * HOUR)
  store.flush()
  busy = true
  assert.deepEqual(everything(store), [])
  assert.equal(store.index().frames, 100)
  store.addMovements([landing(T0 + 4 * MIN, { aliases: ['late'] })])
  store.flush()
  busy = false
  assert.equal(everything(store).length, 100)
  store.flush()
  const again = open(clock, disk)
  assert.deepEqual(everything(again), frames)
  assert.deepEqual(again.movements().map((m) => m.aliases), [['late']])
})

test('a start at which the file of the present hour cannot be read loses nothing of it', () => {
  const disk = createMemoryStorage(), clock = createVirtualClock(T0 + 10 * MIN), before = open(clock, disk)
  before.add(frame(T0))
  before.addMovements([landing(T0 + MIN)])
  before.flush()
  let busy = true
  const store = open(clock, { ...disk, read(name) { if (busy) throw Object.assign(new Error('busy'), { code: 'EMFILE' }); return disk.read(name) } })
  for (let i = 0; i < 14; i++) store.add(frame(T0 + 5 * MIN + i * 5 * SEC))
  store.flush()
  assert.deepEqual(everything(open(clock, disk)), [frame(T0)])
  busy = false
  store.flush()
  const again = open(clock, disk)
  assert.deepEqual([everything(store).length, everything(again).length, again.index().frames, again.movements().length], [15, 15, 15, 1])
})
