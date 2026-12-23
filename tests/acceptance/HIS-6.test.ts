import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AircraftId, ApiError, Direction, HistoryRange, Movement, Ms, RecordedFrame } from '@msp-live/model'
import { createHistoryStore, createMemoryStorage, createVirtualClock, isPlayable, openStorage } from '@msp-live/server'
import type { HistoryStore, Storage } from '@msp-live/server'
import { acceptance, createTestApp, repositoryRoot, temporaryFolder, testPack } from '../harness/index.ts'
import type { TestApp, TestAppOptions } from '../harness/index.ts'
import { HOUR, MIN, SEC, engineSays, feed, orbitReport, parkedReport } from '../fixtures/resolving.ts'
import { hourFile, randomFrame, randomFrom } from '../fixtures/recording.ts'
import { contentOf, flightsOf, gapsBetween, indexOf, rangeOf, refused } from '../fixtures/replay.ts'

const NOW = Date.UTC(2026, 0, 15, 18, 4), pack = () => testPack('testfield')
const open = (storage: Storage, now: Ms, airport = pack()): HistoryStore => createHistoryStore({ pack: airport, clock: createVirtualClock(now), storage, maxMb: 150, log: () => {} })
let numbered = 0
const movement = (t: Ms, direction: Direction, more: Partial<Movement> = {}): Movement => {
  const aircraftId: AircraftId = `icao:${(0xe00000 + ++numbered).toString(16)}`
  return { id: `${aircraftId}.${t}.${direction}${more.partial ? '.partial' : ''}`, aircraftId, direction, partial: false, t, notBefore: t - 2 * SEC, since: t - 5 * MIN, end: t + 30 * SEC,
    callsign: `TST${numbered}`, aliases: [`TST${numbered}`], typeCode: 'A320', runway: pack().simulator.defaultRunway, simulated: false, ...more }
}
// A server that finds a record on its disk and has no traffic of its own.
const serverWith = async (check: { after(cleanup: () => Promise<void>): void }, frames: RecordedFrame[], movements: Movement[], options: TestAppOptions = {}): Promise<TestApp> => {
  const storage = createMemoryStorage(), store = open(storage, NOW)
  for (const frame of frames) store.add(frame)
  store.addMovements(movements)
  store.flush()
  const app = await createTestApp({ startMs: NOW, storage, ...options })
  check.after(() => app.close())
  return app
}

// ---------------------------------------------------------------- the index

acceptance('HIS-6', 'the index: what is there, how busy it was, and which flights can be played', { samples: 12 }, async (check) => {
  const random = randomFrom(11), frames: RecordedFrame[] = []
  // Four hours, a frame each 10 s, with a hole of half an hour. Three aircraft, but for one frame with nine of which four
  // are vehicles. The first 20 minutes are made up.
  const first = NOW - 4 * HOUR + 30 * SEC, hole = [NOW - 2 * HOUR - 44 * MIN, NOW - 2 * HOUR - 14 * MIN] as const, busy = NOW - 65 * MIN
  for (let t = first; t <= NOW; t += 10 * SEC) {
    if (t >= hole[0] && t < hole[1]) continue
    const frame = randomFrame(t, Math.abs(t - busy) < 5 * SEC ? 9 : 3, random, pack(), first, t < first + 20 * MIN)
    frames.push({ ...frame, aircraft: frame.aircraft.map((a, i) => (i < 5 ? a : { ...a, kind: 'vehicle', status: engineSays('vehicle', 'vehicle', first) })) })
  }
  const ago = (ms: number): Ms => NOW - ms
  // Playable: a known runway, and 50 s recorded before an arrival or 20 s before a departure.
  const bestArrival = movement(ago(40 * MIN), 'arrival', { since: ago(40 * MIN) - 50 * SEC }), bestDeparture = movement(ago(50 * MIN), 'departure', { since: ago(50 * MIN) - 20 * SEC })
  const { runway: _, ...noRunway } = movement(ago(10 * MIN), 'arrival'), { runway: _r, ...noRunwayOut } = movement(ago(12 * MIN), 'departure')
  const { runway: _p, ...partIn } = movement(ago(20 * MIN), 'arrival', { partial: true, gapMs: 30 * SEC, end: ago(20 * MIN) }), { runway: _q, ...partOut } = movement(ago(22 * MIN), 'departure', { partial: true, gapMs: 30 * SEC })
  const recent = [
    noRunway, noRunwayOut, partIn, partOut, movement(ago(30 * MIN), 'arrival', { since: ago(30 * MIN) - 50 * SEC + 1 }), movement(ago(32 * MIN), 'departure', { since: ago(32 * MIN) - 20 * SEC + 1 }),
    bestArrival, bestDeparture, movement(ago(60 * MIN), 'arrival'), movement(ago(61 * MIN), 'departure'), movement(ago(3 * HOUR - SEC), 'departure'),
  ]
  const old = [movement(ago(3 * HOUR + SEC), 'arrival'), movement(ago(3.5 * HOUR), 'arrival')]
  const all = [...recent, ...old].sort((a, b) => b.t - a.t)
  assert.deepEqual(all.filter(isPlayable).map((m) => m.t).slice(0, 2), [bestArrival.t, bestDeparture.t]); check.sample()

  const app = await serverWith(check, frames, all), index = await indexOf(app)
  assert.deepEqual([index.apiVersion, index.airport, index.mode, index.serverNow, index.enabled], [1, 'testfield', 'live', NOW, true])
  assert.deepEqual([index.from, index.to, index.frames, index.simulatedFrames], [first, frames.at(-1)!.t, frames.length, 120]); check.sample()
  // Ten minutes each, from the full ten minutes, oldest first, none for a time without a record.
  const bucketOf = (t: Ms): Ms => Math.floor(t / (10 * MIN)) * 10 * MIN, inBucket = (t: Ms, direction: Direction): number => all.filter((m) => !m.partial && m.direction === direction && bucketOf(m.t) === t).length
  const wanted = [...new Set(frames.map((f) => bucketOf(f.t)))].map((t) => ({ t, arrivals: inBucket(t, 'arrival'), departures: inBucket(t, 'departure'), aircraft: t === bucketOf(busy) ? 9 : 3 }))
  assert.equal(wanted.length, 22) // 14:00 to 18:04 makes 25, three of them wholly in the hole
  assert.deepEqual(index.buckets, wanted); check.sample(3)
  assert.equal(index.movements3h, recent.length - 2, 'the last 3 hours, partial clips not counted'); check.sample()
  assert.deepEqual([index.lastPlayableArrival, index.lastPlayableDeparture], [bestArrival, bestDeparture]); check.sample(2)
  const listed = await flightsOf(app)
  assert.equal(listed.enabled, true)
  assert.deepEqual(listed.flights, all, 'every flight, partial clips too, newest first'); check.sample()

  // As in the old index (server/history.mjs), an arrival of over 3 hours ago is no longer offered. It is still in the list.
  const stale = await serverWith(check, frames, old), none = await indexOf(stale)
  assert.deepEqual([none.lastPlayableArrival, none.lastPlayableDeparture, none.movements3h], [undefined, undefined, 0]); check.sample()
  assert.deepEqual((await flightsOf(stale)).flights, old); check.sample()
  // Nothing recorded yet is not the same as history that is off.
  const empty = await createTestApp({ startMs: NOW })
  check.after(() => empty.close())
  const { serverNow: _s, ...bare } = await indexOf(empty)
  assert.deepEqual(bare, { apiVersion: 1, airport: 'testfield', mode: 'live', enabled: true, frames: 0, simulatedFrames: 0, buckets: [], movements3h: 0 }); check.sample()
})

// ---------------------------------------------------------------- the range

acceptance('HIS-6', 'at most 30 minutes in one reply, both ends included; anything else is an error', { samples: 25 }, async (check) => {
  const random = randomFrom(12), frames: RecordedFrame[] = []
  for (let t = NOW - 5 * HOUR; t <= NOW; t += 10 * SEC) frames.push(randomFrame(t, 2, random, pack(), NOW - 5 * HOUR))
  const app = await serverWith(check, frames, [])
  const between = (from: Ms, to: Ms): Ms[] => frames.map((f) => f.t).filter((t) => t >= from && t <= to)
  const got = async (from: Ms, to: Ms): Promise<HistoryRange> => {
    const range = await rangeOf(app, from, to)
    assert.deepEqual([range.apiVersion, range.airport, range.mode, range.serverNow, range.from, range.to], [1, 'testfield', 'live', NOW, from, to])
    assert.deepEqual(range.frames.map((f) => f.t), between(from, to), `${(from - NOW) / SEC} s to ${(to - NOW) / SEC} s`)
    check.sample()
    return range
  }
  const at = NOW - 20 * MIN
  assert.equal((await got(at - 30 * MIN, at)).frames.length, 181) // exactly the limit
  assert.equal((await got(at, at)).frames.length, 1)
  assert.equal((await got(at + 1, at + 10 * SEC - 1)).frames.length, 0)
  assert.equal((await got(at + 1, at + 10 * SEC)).frames.length, 1)
  await got(NOW - 3 * HOUR - 15 * MIN, NOW - 3 * HOUR + 15 * MIN) // half from memory, half from the files
  await got(NOW - 5 * HOUR - 10 * MIN, NOW - 5 * HOUR + 10 * MIN) // begins before the record
  await got(NOW - 10 * MIN, NOW + 20 * MIN) // ends after now
  for (const from of [NOW - 30 * HOUR, NOW + HOUR]) {
    const range = await got(from, from + 30 * MIN)
    assert.deepEqual([range.identities, range.statuses, range.sources, range.frames], [[], [], [], []])
  }

  const wrong: Record<string, string> = {
    '1 ms too long': `from=${at - 30 * MIN - 1}&to=${at}`, 'a day': `from=${at - 24 * HOUR}&to=${at}`, 'the wrong way round': `from=${at}&to=${at - 1}`,
    'no end': `from=${at}`, 'no beginning': `to=${at}`, nothing: '', words: `from=yesterday&to=${at}`, 'words at the end': `from=${at}&to=now`,
    'an empty beginning': `from=&to=${at}`, 'an empty end': `from=${at}&to=`, 'not a number': `from=NaN&to=${at}`, endless: `from=${at}&to=Infinity`, 'no beginning at all': `from=-Infinity&to=${at}`, 'a number and more': `from=${at}x&to=${at}`,
  }
  for (const [what, query] of Object.entries(wrong)) {
    const reply = await app.get<ApiError>(`/api/v1/history?${query}`)
    refused(reply, what, 400)
    assert.equal(reply.body.error.code, 'bad-request', what)
    check.sample()
  }
  // The same limit for made-up history.
  refused(await app.get<ApiError>(`/api/v1/history?from=${NOW - 30 * MIN - 1}&to=${NOW}&simulation=rush`), 'a long simulated range', 400); check.sample()
  // None of that hurt the server.
  await got(at - 30 * MIN, at)
})

// ---------------------------------------------------------------- history that is off

const traffic = (idleIntervalMs: number | 'none' = 10_000) => {
  const made = feed((now) => [orbitReport('icao:c00001', now, pack(), { callsign: 'TST1' }), parkedReport('icao:c00002', now, pack(), { callsign: 'TST2' })], { intervalMs: 2000 })
  // The sample feed has an idle interval unless it is taken away.
  const { idleIntervalMs: _, ...source } = made.source
  made.source = idleIntervalMs === 'none' ? source : { ...source, idleIntervalMs }
  return made
}

acceptance('HIS-6', 'history switched off: empty replies that say so, nothing written, nothing asked for it', { samples: 8 }, async (check) => {
  // A record from earlier is neither shown nor touched.
  const storage = createMemoryStorage(), before = open(storage, NOW)
  for (let t = NOW - HOUR; t < NOW; t += 10 * SEC) before.add(randomFrame(t, 2, randomFrom(t), pack(), NOW - HOUR))
  before.addMovements([movement(NOW - 30 * MIN, 'arrival')])
  before.flush()
  const files = contentOf(storage)
  assert.ok(Object.keys(files).length >= 2)
  const off: [string, TestAppOptions][] = [['in the settings', { settings: { history: { enabled: false } } }], ['by HISTORY=0', { settings: { history: { enabled: true } }, env: { HISTORY: '0' } }]]
  for (const [how, options] of off) {
    const source = traffic(), app = await createTestApp({ startMs: NOW, storage, sources: [source.source], ...options })
    check.after(() => app.close())
    const viewer = app.viewer()
    await app.advance(2 * MIN)
    const { serverNow: _, ...index } = await indexOf(app)
    assert.deepEqual(index, { apiVersion: 1, airport: 'testfield', mode: 'live', enabled: false, frames: 0, simulatedFrames: 0, buckets: [], movements3h: 0 }, how); check.sample()
    const { serverNow: _f, ...flights } = await flightsOf(app)
    assert.deepEqual(flights, { apiVersion: 1, airport: 'testfield', mode: 'live', enabled: false, flights: [] }, how); check.sample()
    for (const [from, to] of [[NOW - 20 * MIN, NOW], [NOW, NOW + 2 * MIN]] as const) {
      const range = await rangeOf(app, from, to)
      assert.deepEqual([range.from, range.to, range.identities, range.statuses, range.sources, range.frames], [from, to, [], [], [], []], how)
    }
    check.sample()
    // Live works all the same. With nobody watching there is nothing to ask the source for.
    assert.equal(app.flights().length, 2)
    viewer.close()
    await app.advance(70 * SEC)
    const polls = source.polls.length
    await app.advance(5 * MIN)
    assert.equal(source.polls.length, polls, `${how}: polled while idle, for a history that is off`)
    await app.close()
    const { 'request-counts.json': _c, ...left } = contentOf(storage)
    assert.deepEqual(left, files, how); check.sample()
  }
})

// ---------------------------------------------------------------- recording while nobody watches

const framesOf = async (app: TestApp, from: Ms): Promise<Ms[]> => {
  const times: Ms[] = [], now = app.clock.now()
  for (let t = from; t <= now; t += 30 * MIN) times.push(...(await rangeOf(app, t, Math.min(now, t + 30 * MIN - 1))).frames.map((f) => (f.t - NOW) / SEC))
  return times
}

acceptance('HIS-6', 'the server records while nobody watches, every 10 s once the last viewer has been gone for 60 s', { samples: 50 }, async (check) => {
  await check.row('P-G17', async () => {
    const source = traffic(), app = await createTestApp({ startMs: NOW, sources: [source.source] })
    check.after(() => app.close())
    // Nobody has opened a page yet: recording has begun, at the idle pace.
    await app.advance(125 * SEC)
    assert.deepEqual(await framesOf(app, NOW), Array.from({ length: 13 }, (_, i) => i * 10)); check.sample(13)
    const viewer = app.viewer()
    await app.advance(120 * SEC)
    viewer.close() // at 245 s
    const pollsThen = source.polls.length
    await app.advance(10 * MIN) // to 845 s
    const times = await framesOf(app, NOW)
    const watched = times.filter((t) => t >= 126 && t <= 304), alone = times.filter((t) => t >= 316)
    assert.ok(watched.length >= 29 && gapsBetween(watched).every((gap) => gap === 6), `while somebody watches, and for 60 s after: ${watched.join(' ')}`); check.sample(watched.length)
    assert.ok(alone.length >= 52 && gapsBetween(alone).every((gap) => gap === 10), `nobody there: ${alone.join(' ')}`); check.sample(alone.length)
    // Where the pace changes, the last quick answer may come too soon after a frame to be one.
    assert.ok(gapsBetween(times).every((gap) => gap >= 5 && gap <= 16), times.join(' '))
    // 30 more requests in the first minute, then one each 10 s, and each of those is a frame.
    const idlePolls = source.polls.filter((t) => t >= NOW + 316 * SEC).map((t) => (t - NOW) / SEC)
    assert.deepEqual(idlePolls, alone)
    assert.ok(source.polls.length - pollsThen <= 32 + 54, `${source.polls.length - pollsThen} requests in 10 minutes`)
    // It is a good record: both aircraft in every frame.
    const last = await rangeOf(app, NOW + 316 * SEC, app.clock.now())
    assert.ok(last.frames.every((f) => f.rows.length === 2))
    // A page that opens again is served at full speed.
    const back = app.viewer(), reopened = app.clock.now()
    await app.advance(MIN)
    assert.ok(source.polls.filter((t) => t > reopened).length >= 29)
    back.close()
  })
})

acceptance('HIS-6', 'no recording while idle when that is switched off, or when the source cannot be asked then', { samples: 3 }, async (check) => {
  const cases: [string, number | 'none', TestAppOptions][] = [
    ['recordWhenIdle: false', 10_000, { settings: { history: { recordWhenIdle: false } } }], ['RECORD=0', 10_000, { settings: { history: { recordWhenIdle: true } }, env: { RECORD: '0' } }], ['a source without an idle interval', 'none', {}],
  ]
  for (const [how, idleIntervalMs, options] of cases) {
    const source = traffic(idleIntervalMs), app = await createTestApp({ startMs: NOW, sources: [source.source], ...options })
    check.after(() => app.close())
    await app.advance(5 * MIN)
    assert.equal(source.polls.length, 1, `${how}: only the one poll of the start`)
    assert.ok((await framesOf(app, NOW)).length <= 1, how)
    // A viewer makes it record, history being on.
    const viewer = app.viewer()
    await app.advance(MIN)
    viewer.close()
    const watched = (await framesOf(app, NOW)).filter((t) => t >= 300 && t <= 360)
    assert.ok(watched.length >= 10 && gapsBetween(watched).every((gap) => gap === 6), `${how}: ${watched.join(' ')}`)
    await app.advance(62 * SEC)
    const polls = source.polls.length, frames = (await indexOf(app)).frames
    await app.advance(5 * MIN)
    assert.deepEqual([source.polls.length, (await indexOf(app)).frames], [polls, frames], `${how}: went on after the viewer left`)
    assert.equal((await indexOf(app)).enabled, true)
    check.sample()
  }
})

acceptance('HIS-6', 'recording never causes a request', { samples: 60 }, async (check) => {
  const polls: Ms[][] = []
  for (const enabled of [true, false]) {
    const source = traffic(), app = await createTestApp({ startMs: NOW, sources: [source.source], settings: { history: { enabled } } })
    check.after(() => app.close())
    app.viewer()
    await app.advance(2 * MIN)
    assert.equal((await indexOf(app)).frames > 0, enabled)
    polls.push([...source.polls])
  }
  assert.deepEqual(polls[0], polls[1])
  check.sample(polls[0]!.length)
})

// ---------------------------------------------------------------- a history to try things with

// As a user would run it. The tool has the real clock, so the times below are compared with the real time.
const fill = (settings: string, ...args: string[]): Promise<{ code: number | null; said: string; began: Ms; ended: Ms }> => new Promise((resolve, reject) => {
  const began = Date.now(), child = spawn(process.execPath, [join(repositoryRoot, 'tools/history-fill.ts'), ...args], { cwd: repositoryRoot, env: { ...process.env, CONFIG_PATH: settings }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000, killSignal: 'SIGKILL' })
  let said = ''
  for (const out of [child.stdout, child.stderr]) out.on('data', (data) => { said += data })
  child.once('error', reject)
  child.once('close', (code) => resolve({ code, said, began, ended: Date.now() }))
})

acceptance('HIS-6', 'history:fill writes made-up hours that end now, and never over a record', { samples: 1000, timeoutMs: 540_000 }, async (check) => {
  await check.row('P-J05', async () => {
    const airport = testPack('kmsp'), base = temporaryFolder('his-6-fill'), settings = join(base, 'settings.json')
    writeFileSync(settings, JSON.stringify({ airport: 'kmsp' }))
    const scripts = (JSON.parse(readFileSync(join(repositoryRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    assert.match(scripts['history:fill'] ?? 'no such script', /^node tools\/history-fill\.ts$/)

    const examine = async (dir: string, hours: number, { began, ended }: { began: Ms; ended: Ms }): Promise<void> => {
      const store = open(openStorage(dir), ended, airport), index = store.index(), { from, to } = index
      assert.ok(from !== undefined && to !== undefined, 'nothing was recorded')
      assert.ok(to >= began - 10 * SEC && to <= ended, `it ends ${(began - to) / SEC} s before the tool began`)
      assert.ok(Math.abs(to - from - hours * HOUR) <= 15 * SEC, `${(to - from) / HOUR} hours, not ${hours}`)
      assert.equal(index.simulatedFrames, index.frames, 'every frame is marked as made up')
      const files = new Set<string>()
      for (let t = from; t <= to; t += MIN) files.add(hourFile(t))
      files.add(hourFile(to))
      assert.deepEqual(readdirSync(dir).filter((name) => name !== 'notes.txt').sort(), [...files].sort())
      const frames = store.range(from, to)
      assert.equal(frames.length, index.frames)
      assert.ok(gapsBetween(frames.map((f) => f.t)).every((gap) => gap >= 5000 && gap <= 10_000), 'no holes, and never less than 5 s apart')
      // A quiet hour, then a rush: about 20 and 165 aircraft in the simulator, less what is too far or too high to keep.
      const most = (a: Ms, b: Ms): number => Math.max(...frames.filter((f) => f.t >= a && f.t < b).map((f) => f.aircraft.length))
      const least = (a: Ms, b: Ms): number => Math.min(...frames.filter((f) => f.t >= a && f.t < b).map((f) => f.aircraft.length))
      assert.ok(most(from, from + 59 * MIN) < 40, `${most(from, from + 59 * MIN)} aircraft in the quiet hour`)
      assert.ok(least(from + 61 * MIN, to + 1) > 80, `${least(from + 61 * MIN, to + 1)} aircraft in the rush`)
      const movements = store.movements()
      assert.ok(movements.length > 0 && movements.every((m) => m.simulated && /\.s(\.partial)?$/.test(m.id)), 'every flight is marked too')
      for (const direction of ['arrival', 'departure'] as const) assert.ok(movements.filter((m) => m.direction === direction && isPlayable(m)).length > 20, `too few ${direction}s to play`)
      assert.ok(index.lastPlayableArrival && index.lastPlayableDeparture)
      check.sample(frames.length)
    }

    // One hour is not enough for a quiet hour and a rush: at least two are made.
    const dir = join(base, 'new', 'history'), first = await fill(settings, '--hours', '1', '--dir', dir)
    assert.equal(first.code, 0, first.said)
    await examine(dir, 2, first)
    // The server shows it as made up, and does not take its aircraft for traffic.
    const app = await createTestApp({ pack: 'kmsp', startMs: first.ended, storage: openStorage(dir) }), index = await indexOf(app)
    check.after(() => app.close())
    assert.ok(index.frames > 0 && index.simulatedFrames === index.frames)
    const range = await rangeOf(app, index.to! - 5 * MIN, index.to!)
    assert.ok(range.frames.length > 0 && range.frames.every((f) => f.simulated))
    assert.deepEqual([app.flights(), app.state().runwaysInUse], [[], []])
    await app.close()

    // One hour with a file is enough to refuse. Here it is a real record of an hour and a half ago.
    const taken = join(base, 'taken'), disk = openStorage(taken), then = Date.now() - 90 * MIN, store = open(disk, then, airport)
    store.add(randomFrame(then, 3, randomFrom(13), airport, then))
    store.flush()
    writeFileSync(join(taken, 'notes.txt'), 'keep me')
    const before = contentOf(disk), no = await fill(settings, '--dir', taken, '--hours', '2')
    assert.equal(no.code, 1, no.said)
    assert.ok(no.said.includes(hourFile(then)), `it does not name ${hourFile(then)}: ${no.said}`)
    assert.deepEqual(contentOf(disk), before, 'it wrote although it refused'); check.sample()
    // Unless told to. Four hours when nothing is said.
    const forced = await fill(settings, '--dir', taken, '--force')
    assert.equal(forced.code, 0, forced.said)
    await examine(taken, 4, forced)
    assert.equal(readFileSync(join(taken, 'notes.txt'), 'utf8'), 'keep me'); check.sample()
  })
})
