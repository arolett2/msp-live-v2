import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, PollSource } from '@msp-live/model'
import { createMemoryStorage } from '@msp-live/server'
import type { Storage, StreamSink } from '@msp-live/server'
import { createFakeFetch } from '../../../tests/harness/fake-fetch.ts'
import { controlledSource, report } from '../../../tests/harness/sources.ts'
import { createTestApp, testPack } from '../../../tests/harness/test-app.ts'

const HOUR = 3_600_000
const sink = (): StreamSink & { closed: number } => ({ closed: 0, send() {}, behindBytes: () => 0, close() { this.closed++ } })
const feed = () => controlledSource(() => ({ positions: [] }), { intervalMs: 1000, idleIntervalMs: 20_000 })

test('an open stream keeps the sources at their full rate; each counts once, also one ended twice', async () => {
  const { source, polls } = feed(), app = await createTestApp({ sources: [source] }), one = sink()
  assert.equal(polls.length, 1, 'asked before createApp returned')
  const first = app.openStream(one), second = app.openStream(one)
  await app.advance(10_000)
  assert.ok(polls.length >= 10)
  first(); first()
  await app.advance(120_000)
  assert.ok(polls.length >= 125, `${polls.length} polls: the second stream is still open`)
  second()
  await app.advance(61_000)
  const before = polls.length
  await app.advance(100_000)
  assert.ok(polls.length - before <= 6, `${polls.length - before} polls while idle`)
  await app.close()
})

test('close ends the streams once and stops asking', async () => {
  const { source, polls } = feed(), app = await createTestApp({ sources: [source] }), one = sink()
  const end = app.openStream(one)
  await Promise.all([app.close(), app.close()])
  end()
  const before = polls.length
  await app.advance(60_000)
  assert.deepEqual([one.closed, polls.length, app.clock.pendingTimers()], [1, before, 0])
  assert.throws(() => app.openStream(sink()), /after close/)
})

test('state tells how each source is, and whether positions arrive', async () => {
  const control = feed(), weather = controlledSource(() => ({}), { id: 'weather', provides: ['weather'], intervalMs: 1000 })
  control.fail = new Error('down')
  const app = await createTestApp({ sources: [control.source, weather.source] })
  assert.deepEqual(app.state().sources.map((s) => [s.id, s.state, s.clockSuspect]), [['controlled', 'failing', false], ['weather', 'ok', false]])
  assert.equal(app.state().positions.ok, false)
  control.fail = undefined
  app.openStream(sink())
  await app.advance(6000)
  assert.equal(app.state().positions.ok, true)
  await app.close()
})

test('requests are counted on disk, but not beside made-up positions', async () => {
  const counted: PollSource = {
    ...controlledSource(() => ({})).source, id: 'counted', provides: ['weather'], limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 1000, perDay: 9 },
    poll: async ({ fetch }) => { await fetch('https://counted.example/'); return {} },
  }
  const madeUp = controlledSource(() => ({ positions: [] }), { id: 'madeup', simulated: true }).source
  for (const [sources, files] of [[[counted], 1], [[counted, madeUp], 0]] as const) {
    const app = await createTestApp({ sources: [...sources], settings: sources.length > 1 ? { sources: { madeup: { enabled: true } } } : {}, fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, {}); return web } })
    assert.equal(app.web.requests().length, 1)
    assert.equal(app.storage.list().length, files)
    await app.close()
  }
})

test('settings are checked without sources too', async () => {
  await assert.rejects(createTestApp({ settings: { priority: { positions: ['ghost'] } } }), /ghost/)
})

const traffic = (id = 'traffic', mayRecord = true) => controlledSource((now) => ({ positions: [report({ aircraftId: 'icao:a00001', observedAt: now, callsign: 'TST1' })] }), { id, mayRecord, idleIntervalMs: 2000 })
// Notes each file as it gets its name; `refuse` makes the disk refuse one.
const watched = (refuse?: string): Storage & { saved: string[] } => {
  const disk = createMemoryStorage(), saved: string[] = []
  return { ...disk, saved,
    write(name, data) {
      if (refuse && name.startsWith(refuse)) throw Object.assign(new Error(`EACCES: /private/place/${name}`), { code: 'EACCES' })
      disk.write(name, data)
    },
    rename(from, to) { disk.rename(from, to); saved.push(to) } }
}

test('every minute and on closing the state is saved, then history', async () => {
  const storage = watched(), app = await createTestApp({ sources: [traffic().source], storage })
  await app.advance(59_000)
  assert.deepEqual(storage.saved, [])
  await app.advance(1000)
  const both = ['engine-state.json', 'traffic-2026-01-15T18.ndjson.gz']
  assert.deepEqual(storage.saved, both)
  await app.advance(5000)
  await Promise.all([app.close(), app.close()])
  assert.deepEqual(storage.saved, [...both, ...both])
  await app.advance(120_000)
  assert.equal(storage.saved.length, 4)
})

test('a disk that refuses the state is reported without a path, and history is saved all the same', async () => {
  const storage = watched('engine-state'), app = await createTestApp({ sources: [traffic().source], storage })
  await app.advance(60_000)
  assert.deepEqual(storage.saved, ['traffic-2026-01-15T18.ndjson.gz'])
  assert.deepEqual(app.log, ['the state could not be saved, trying again at the next save (EACCES)'])
  await app.close()
})

test('with history off nothing is kept, on disk or in memory; made-up traffic is kept in memory only', async () => {
  const off = await createTestApp({ sources: [traffic().source], settings: { history: { enabled: false } } })
  off.viewer()
  await off.advance(61_000)
  assert.deepEqual([off.flights().length, off.history, off.storage.list()], [1, undefined, []])
  await off.close()
  const madeUp = { ...traffic('madeup').source, simulated: true as const }
  const app = await createTestApp({ sources: [madeUp], settings: { sources: { madeup: { enabled: true } } } })
  await app.advance(61_000)
  await app.close()
  assert.deepEqual([app.storage.list(), app.history!.range(0, app.clock.now()).every((frame) => frame.simulated), app.flights()[0]!.schedule], [[], true, { state: 'unknown', reason: 'simulated' }])
  assert.ok(app.history!.index().frames > 5)
})

test('without recording nothing is asked while nobody looks, and a page opened an hour later shows nobody from before', async () => {
  let ids: AircraftId[] = ['icao:aaaaaa', 'icao:bbbbbb']
  const { source, polls } = controlledSource((now) => ({ positions: ids.map((id) => report({ aircraftId: id, observedAt: now })) }), { intervalMs: 2000, idleIntervalMs: 10_000 })
  const app = await createTestApp({ sources: [source], settings: { history: { recordWhenIdle: false } } }), end = app.openStream(sink())
  await app.advance(60_000)
  assert.equal(app.flights().length, 2)
  end()
  await app.advance(HOUR)
  ids = ['icao:cccccc']
  const before = polls.length, sent: string[] = []
  app.openStream({ ...sink(), send: (text) => { sent.push(text) } })
  assert.match(sent[0]!, /"type":"snapshot"/)
  assert.doesNotMatch(sent[0]!, /icao:/)
  await app.advance(2000)
  assert.ok(polls.length > before)
  assert.deepEqual(app.flights().map((flight) => flight.aircraftId), ids)
  await app.close()
})

test('an unrecordable source feeds the page and never sets off a frame', async () => {
  const quiet = traffic('open'), app = await createTestApp({ sources: [quiet.source, traffic('closed', false).source] })
  await app.advance(20_000)
  quiet.fail = new Error('down')
  await app.advance(2000)
  const { frames } = app.history!.index()
  await app.advance(30_000)
  assert.equal(app.flights()[0]!.position.source, 'closed')
  assert.equal(app.history!.index().frames, frames)
  assert.ok(app.history!.range(0, app.clock.now()).every((frame) => frame.aircraft.every((a) => a.position.source === 'open')))
  await app.close()
})

test('a restart goes on from the saved state, or from the frames when that is gone', async () => {
  const parked = () => controlledSource((now) => {
    const { center } = testPack('testfield')
    return { positions: [report({ aircraftId: 'icao:a00001', observedAt: now, ...(now % 3_600_000 < 20_000 ? { ...center, ground: 'ground', groundSpeedKt: 5 } : { lat: center.lat + 4 / 60 }) })] }
  }, { idleIntervalMs: 2000 }).source
  for (const forget of [false, true]) {
    let app = await createTestApp({ sources: [parked()] })
    await app.advance(40_000)
    assert.equal(app.flights()[0]!.liftedOffHere, true)
    await app.close()
    if (forget) app.storage.remove('engine-state.json')
    app = await app.restart()
    await app.advance(2000)
    assert.equal(app.flights()[0]!.liftedOffHere, true, forget ? 'from the frames' : 'from the state')
    await app.close()
  }
})
