import assert from 'node:assert/strict'
import { HISTORY, createHistoryStore, createMemoryStorage, createVirtualClock, isOwnFile, openStorage } from '@msp-live/server'
import type { HistoryStore, Storage, VirtualClock } from '@msp-live/server'
import type { AirportPack, Movement, Ms, PositionReport, RecordedFrame } from '@msp-live/model'
import { acceptance, createTestApp, temporaryFolder, testPack } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, MIN, SEC, feed, orbitReport, parkedReport } from '../fixtures/resolving.ts'
import { Killed, comparable, hourFile, ownBytes, randomFrame, randomFrom, stoppable } from '../fixtures/recording.ts'

const MB = 1024 * 1024
const BEGIN = Date.UTC(2026, 0, 15, 18) // on the hour, so the hours of the files are plain to see
const pack = () => testPack('testfield')
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const sameBytes = (disk: Storage, name: string, wanted: Uint8Array): void => {
  const found = disk.read(name)
  assert.ok(found, `${name} is gone`)
  assert.deepEqual(Buffer.from(found), Buffer.from(wanted), `${name} was changed`)
}
const open = (clock: VirtualClock, storage: Storage, maxMb = 150, airport: AirportPack = pack(), log: string[] = []): HistoryStore =>
  createHistoryStore({ pack: airport, clock, storage, maxMb, log: (line) => { log.push(line) } })
const hourFiles = (disk: Storage): string[] => disk.list().map((f) => f.name).filter((n) => /^traffic-\d{4}-\d{2}-\d{2}T\d{2}\.ndjson\.gz$/.test(n)).sort()
const all = (store: HistoryStore, now: Ms): RecordedFrame[] => store.range(now - 48 * HOUR, now + HOUR)
const same = (found: RecordedFrame[], wanted: RecordedFrame[], what: string): void => {
  assert.deepEqual(found.map((f) => f.t - BEGIN), wanted.map((f) => f.t - BEGIN), `${what}: which frames`)
  assert.deepEqual(comparable(found), comparable(wanted), `${what}: their content`)
}
const landing = (t: Ms, id = 'icao:b00001' as const): Movement => ({
  id: `${id}.${t}.arrival`, aircraftId: id, direction: 'arrival', partial: false, t, notBefore: t - 2000, since: t - 2 * MIN, end: t + 5000,
  callsign: 'TST1', aliases: ['TST1'], typeCode: 'A320', runway: pack().simulator.defaultRunway, simulated: false,
})
// Files that are not ours, some of them nearly.
const STRANGERS = ['notes.txt', '.hidden', 'holiday.tmp', `${hourFile(BEGIN)}.bak`, `x${hourFile(BEGIN)}`, '2026-01-01T00.ndjson.gz', 'traffic-2026-01-01.ndjson.gz', 'traffic-notes.ndjson.gz', 'my-engine-state.json']

acceptance('HIS-3', 'the disk limit covers every file and holds after every write; the oldest hours go first, and no more than needed', { samples: 40, timeoutMs: 120_000 }, async (check) => {
  const disk = createMemoryStorage(), clock = createVirtualClock(BEGIN), random = randomFrom(1)
  for (const name of STRANGERS) disk.write(name, bytes(`keep me: ${name}`))
  const big = new Uint8Array(3 * MB).fill(7)
  disk.write('someone-elses-video.bin', big) // over the limit alone, and none of our business
  const state = bytes(JSON.stringify({ filler: 'x'.repeat(300 * 1024) }))
  disk.write('engine-state.json', state) // ours: it counts, but is not history and is never removed
  const watched = stoppable(disk, Infinity, isOwnFile)
  const store = open(clock, watched.storage, 1)
  let last: RecordedFrame | undefined
  for (let minute = 0; minute < 6 * 60; minute += 10) {
    for (let k = 0; k < 40; k++) { // a frame each 15 s
      await clock.advance(15 * SEC)
      last = randomFrame(clock.now(), 60, random, pack(), BEGIN)
      store.add(last)
    }
    const from = watched.changes.length
    store.flush()
    const total = ownBytes(disk, isOwnFile)
    assert.ok(total <= MB, `${(total / MB).toFixed(3)} MB of our own files after ${minute + 10} min`)
    for (const { op, name, ownBytesBefore } of watched.changes.slice(from)) {
      if (op !== 'remove') continue
      assert.match(name, /^traffic-/, 'only history is removed')
      if (!name.endsWith('.tmp')) assert.ok(ownBytesBefore > MB, `${name} was removed though everything fitted`)
    }
    check.sample()
  }
  const removed = watched.changes.filter((c) => c.op === 'remove' && !c.name.endsWith('.tmp')).map((c) => c.name)
  assert.ok(removed.length > 0, 'the limit was never reached, so this proves nothing')
  const kept = hourFiles(disk)
  assert.ok(kept.length > 0, 'nothing was kept')
  assert.ok(removed.every((name) => !kept.includes(name) || name === kept.at(-1)), 'a removed hour is back')
  assert.ok(removed.every((name) => name <= kept[0]!), 'a newer hour was removed before an older one')
  assert.equal(kept.at(-1), hourFile(last!.t), 'the newest hour is the one to keep')
  check.sample()
  for (const name of STRANGERS) { sameBytes(disk, name, bytes(`keep me: ${name}`)); check.sample() }
  sameBytes(disk, 'someone-elses-video.bin', big)
  sameBytes(disk, 'engine-state.json', state)
  check.sample(2)
})

acceptance('HIS-3', 'one hour that is over the limit by itself does not break the limit', { samples: 6, timeoutMs: 120_000 }, async (check) => {
  // The old app never removed the newest file, however large (C-09).
  const disk = createMemoryStorage(), clock = createVirtualClock(BEGIN), random = randomFrom(2), store = open(clock, disk, 1)
  let written = 0
  for (let part = 0; part < 6; part++) {
    for (let k = 0; k < 119; k++) { await clock.advance(5 * SEC); store.add(randomFrame(clock.now(), 160, random, pack(), BEGIN)) }
    store.flush()
    written = Math.max(written, ownBytes(disk, isOwnFile))
    assert.ok(ownBytes(disk, isOwnFile) <= MB, `${(ownBytes(disk, isOwnFile) / MB).toFixed(3)} MB after part ${part + 1}`)
    assert.equal(store.range(clock.now() - MIN, clock.now()).length, 13, 'the last minute is still in memory')
    check.sample()
  }
  assert.ok(written > MB / 10)
})

acceptance('HIS-3', 'nothing older than 24 hours is kept, also after a gap and when nothing new was written', { samples: 11 }, async (check) => {
  assert.deepEqual([HISTORY.keepMs, HISTORY.saveMs, HISTORY.memoryMs], [24 * HOUR, MIN, 3 * HOUR])
  const disk = createMemoryStorage(), clock = createVirtualClock(BEGIN), random = randomFrom(3), store = open(clock, disk)
  const added: RecordedFrame[] = []
  // Hours 0 to 4, nothing for 14 hours, then 18 to 31: never 24 files, but far more than 24 hours (C-09).
  const record = async (at: Ms): Promise<void> => {
    await clock.advance(at - clock.now())
    const hour = Math.floor((at - BEGIN) / HOUR)
    if (hour >= 5 && hour < 18) return
    added.push(randomFrame(at, 5, random, pack(), BEGIN))
    store.add(added.at(-1)!)
    store.addMovements([landing(at)])
  }
  for (let hour = 0; hour < 32; hour++) {
    await record(BEGIN + hour * HOUR + 10 * MIN)
    await clock.advance(20 * MIN)
    store.flush()
    if (hour >= 24) {
      // At half past, the frame at ten past of a day ago is too old and the one at ten to is not.
      const now = clock.now(), cutoff = now - 24 * HOUR
      const wanted = [...new Set(added.filter((f) => f.t > cutoff).map((f) => hourFile(f.t)))].sort()
      assert.deepEqual(hourFiles(disk), wanted, `the files at hour ${hour}`)
      same(all(store, now), added.filter((f) => f.t > cutoff), `at hour ${hour}`)
      assert.ok((store.index().from ?? 0) > cutoff, 'the index reaches back too far')
      const flights = store.movements().map((m) => m.t)
      assert.deepEqual(flights, added.map((f) => f.t).filter((t) => t > cutoff && flights.includes(t)).reverse(), 'flights outside the record, or out of order')
      assert.ok(flights.includes(now - 20 * MIN))
      check.sample()
    }
    await record(BEGIN + hour * HOUR + 50 * MIN)
  }
  store.flush()
  // A quiet day passes. A flush with nothing to write still removes what is too old, also in a new process.
  const kept = added.at(-1)!.t
  await clock.advance(20 * HOUR)
  const later = open(clock, disk)
  later.flush()
  assert.ok(hourFiles(disk).every((name) => name >= hourFile(clock.now() - 24 * HOUR)), hourFiles(disk).join(' '))
  same(all(later, clock.now()), added.filter((f) => f.t >= clock.now() - 24 * HOUR), 'after a quiet day')
  check.sample()
  await clock.advance(kept + 26 * HOUR - clock.now())
  store.flush()
  assert.deepEqual(hourFiles(disk), [])
  assert.deepEqual(all(store, clock.now()), [])
  assert.deepEqual([store.index().frames, store.index().from, store.movements()], [0, undefined, []])
  check.sample()
  // Frames of two days ago in the files, found at a start.
  const old = createMemoryStorage(), first = open(createVirtualClock(BEGIN + MIN), old)
  first.add(randomFrame(BEGIN + MIN, 5, random, pack(), BEGIN))
  first.flush()
  assert.equal(hourFiles(old).length, 1)
  const afterwards = createVirtualClock(BEGIN + 48 * HOUR), reopened = open(afterwards, old)
  assert.deepEqual(all(reopened, afterwards.now()), [])
  assert.equal(reopened.index().frames, 0)
  reopened.flush()
  assert.deepEqual(hourFiles(old), [])
  check.sample()
})

acceptance('HIS-3', 'a restart finds the same frames and flights, and goes on in the same hour', { samples: 6 }, async (check) => {
  // On a real disk, in a folder of the test's own.
  const disk = openStorage(temporaryFolder('his-3-restart')), clock = createVirtualClock(BEGIN - 30 * MIN), random = randomFrom(4)
  const added: RecordedFrame[] = [], movements: Movement[] = []
  let store = open(clock, disk)
  for (let round = 0; round < 5; round++) { // five processes; the second to fifth begin in the middle of an hour
    for (let k = 0; k < 100; k++) {
      await clock.advance(10 * SEC)
      const frame = randomFrame(clock.now(), 12, random, pack(), BEGIN, round === 1)
      added.push(frame)
      store.add(frame)
    }
    const flight = landing(clock.now() - 30 * SEC)
    store.addMovements([flight])
    movements.unshift({ ...flight, end: flight.end + 20 * SEC }) // the same flight again, with a longer clip
    store.addMovements([movements[0]!])
    store.flush()
    const before = store.index()
    store = open(clock, disk)
    same(all(store, clock.now()), added, `process ${round + 2}`)
    assert.deepEqual(store.movements(), movements)
    assert.deepEqual(store.index(), before)
    assert.deepEqual([before.enabled, before.from, before.to, before.frames, before.simulatedFrames], [true, added[0]!.t, added.at(-1)!.t, added.length, round >= 1 ? 100 : 0])
    assert.equal(before.buckets.reduce((sum, b) => sum + b.arrivals, 0), movements.length)
    check.sample()
  }
  // Part of the record: both ends included, in order, and nothing for a time without any.
  const [from, to] = [added[50]!.t, added[260]!.t]
  same(store.range(from, to), added.slice(50, 261), 'a range over an hour boundary')
  assert.deepEqual(store.range(BEGIN - 10 * HOUR, BEGIN - 9 * HOUR), [])
  check.sample()
})

acceptance('HIS-3', 'stopped at any write, rename or removal: what was saved a minute ago is there, and it carries on', { samples: 10 }, async (check) => {
  // The run: an old hour that will be too old, then four minutes over an hour boundary with a save each minute. So the
  // last saves write two files, rename them and remove one.
  const OLD_AT = BEGIN - 24 * HOUR - 30 * MIN
  const run = async (at: number) => {
    const disk = createMemoryStorage(), clock = createVirtualClock(OLD_AT), random = randomFrom(5)
    for (const name of STRANGERS) disk.write(name, bytes(`keep me: ${name}`))
    const machine = stoppable(disk, at, isOwnFile)
    const added: RecordedFrame[] = [], movements: Movement[] = []
    let savedAt = -Infinity
    try {
      const store = open(clock, machine.storage)
      const save = (): void => { store.flush(); if (!machine.dead) savedAt = clock.now() }
      const add = (frame: RecordedFrame): void => { added.push(frame); store.add(frame) }
      add(randomFrame(clock.now(), 8, random, pack(), OLD_AT))
      save()
      await clock.advance(BEGIN - 2 * MIN - clock.now())
      for (let k = 0; k < 48 && !machine.dead; k++) {
        await clock.advance(5 * SEC)
        add(randomFrame(clock.now(), 8, random, pack(), OLD_AT))
        if (k === 30) { movements.push(landing(clock.now())); store.addMovements(movements) }
        if (k % 12 === 11) save()
      }
    } catch (error) { if (!(error instanceof Killed)) throw error }
    return { disk, clock, random, machine, added, movements, savedAt }
  }
  const whole = await run(Infinity)
  const steps = whole.machine.changes
  assert.ok(steps.some((c) => c.op === 'write') && steps.some((c) => c.op === 'rename') && steps.some((c) => c.op === 'remove'), 'the run must write, rename and remove')
  for (let at = 1; at <= steps.length; at++) {
    const { disk, clock, random, machine, added, movements, savedAt } = await run(at)
    const what = `stopped at change ${at}, ${steps[at - 1]!.op} ${steps[at - 1]!.name}`
    assert.ok(machine.dead, what)
    const now = clock.now(), log: string[] = []
    let store = open(clock, disk, 150, pack(), log)
    const found = all(store, now)
    const kept = added.filter((f) => f.t >= now - 24 * HOUR)
    // Everything up to the last whole save, perhaps more, and nothing that was never recorded.
    const must = kept.filter((f) => f.t <= savedAt)
    assert.ok(kept.every((f) => f.t <= savedAt || f.t > now - MIN), 'the run saves each minute')
    const times = new Set(found.map((f) => f.t))
    assert.deepEqual(must.filter((f) => !times.has(f.t)).map((f) => f.t - BEGIN), [], `${what}: saved frames are lost`)
    same(found, kept.filter((f) => times.has(f.t)), what)
    if (movements.length && movements[0]!.t <= savedAt) assert.deepEqual(store.movements(), movements, `${what}: a saved flight is lost`)
    // It carries on, and the next save leaves everything in order.
    const more: RecordedFrame[] = []
    for (let k = 0; k < 12; k++) { await clock.advance(5 * SEC); more.push(randomFrame(clock.now(), 8, random, pack(), OLD_AT)); store.add(more.at(-1)!) }
    store.flush()
    store = open(clock, disk)
    const cutoff = clock.now() - 24 * HOUR
    same(all(store, clock.now()), [...found, ...more].filter((f) => f.t >= cutoff), `${what}, after going on`)
    assert.deepEqual(disk.list().map((f) => f.name).filter((n) => n.endsWith('.tmp')), ['holiday.tmp'], `${what}: half-written files are left`)
    if (at > 2) assert.ok(!hourFiles(disk).includes(hourFile(OLD_AT)), `${what}: the old hour is still there`)
    for (const name of STRANGERS) sameBytes(disk, name, bytes(`keep me: ${name}`))
    check.sample()
  }
})

acceptance('HIS-3', 'unreadable files and files of another airport are passed over with a line in the log', { samples: 5 }, async (check) => {
  const disk = createMemoryStorage(), random = randomFrom(6)
  const early = createVirtualClock(BEGIN - 5 * HOUR), before = open(early, disk), good: RecordedFrame[] = []
  for (let hour = 0; hour < 4; hour++) {
    await early.advance(HOUR)
    good.push(randomFrame(early.now(), 6, random, pack(), BEGIN))
    before.add(good.at(-1)!)
    before.flush()
  }
  assert.equal(hourFiles(disk).length, 4)
  // One hour becomes noise, one is cut off in the middle, and one was written for another airport.
  const [noisy, cut] = [hourFile(good[0]!.t), hourFile(good[1]!.t)]
  const noise = Uint8Array.from({ length: 900 }, () => Math.floor(random() * 256)), half = disk.read(cut)!.slice(0, disk.read(cut)!.length >> 1)
  disk.write(noisy, noise)
  disk.write(cut, half)
  const elsewhere = createMemoryStorage(), foreignAt = BEGIN - 9 * HOUR, foreign = open(createVirtualClock(foreignAt), elsewhere, 150, testPack('kmsp'))
  foreign.add(randomFrame(foreignAt, 6, random, testPack('kmsp'), BEGIN))
  foreign.flush()
  const foreignName = hourFiles(elsewhere)[0]!, foreignBytes = elsewhere.read(foreignName)!
  disk.write(foreignName, foreignBytes)

  const log: string[] = [], clock = createVirtualClock(BEGIN), store = open(clock, disk, 150, pack(), log)
  const found = all(store, BEGIN)
  // The lines before the cut may be saved or not; the whole hours must be there and the foreign one must not.
  assert.deepEqual(comparable(found.filter((f) => f.t !== good[1]!.t)), comparable(good.slice(2)))
  check.sample()
  for (const name of [noisy, foreignName]) { assert.ok(log.some((line) => line.includes(name)), `no word about ${name}: ${log.join(' | ')}`); check.sample() }
  const next = randomFrame(BEGIN, 6, random, pack(), BEGIN)
  store.add(next)
  store.flush()
  sameBytes(disk, foreignName, foreignBytes)
  check.sample()
  assert.deepEqual(comparable(all(open(clock, disk), BEGIN).filter((f) => f.t !== good[1]!.t)), comparable([...good.slice(2), next]))
  check.sample()
})

acceptance('HIS-3', 'which files are its own', { samples: 15 }, (check) => {
  for (const name of [hourFile(BEGIN), `${hourFile(BEGIN)}.tmp`, 'engine-state.json', 'engine-state.json.tmp', 'request-counts.json', 'request-counts.json.tmp']) {
    assert.equal(isOwnFile(name), true, name)
    check.sample()
  }
  for (const name of STRANGERS) { assert.equal(isOwnFile(name), false, name); check.sample() }
})

acceptance('HIS-3', 'a frame at most every 5 s, taken only when one is due', { samples: 4 }, async (check) => {
  // The cadence check of the old scripts/history-test.mjs, with the spacing of docs/DECISIONS.md, 32.
  for (const [every, spacing] of [[1000, 5000], [2000, 6000], [2300, 6900], [5000, 5000]] as const) {
    const clock = createVirtualClock(BEGIN), store = open(clock, createMemoryStorage())
    let made = 0, taken = 0
    for (let t = 0; t <= 5 * MIN; t += every) {
      if (store.offer(() => { made++; return randomFrame(clock.now(), 2, randomFrom(t), pack(), BEGIN) })) taken++
      await clock.advance(every)
    }
    const times = store.range(BEGIN, BEGIN + 5 * MIN).map((f) => f.t)
    assert.equal(times.length, Math.floor((Math.floor((5 * MIN) / every) * every) / spacing) + 1, `an update each ${every} ms`)
    assert.ok(times.every((t, i) => i === 0 || t - times[i - 1]! === spacing), `an update each ${every} ms`)
    assert.deepEqual([made, taken, store.index().frames], [times.length, times.length, times.length], 'a frame was made for nothing')
    check.sample()
  }
})

acceptance('HIS-3', 'recorded: within 40 nm, up to 18,000 ft or on the ground, with a report under 30 s old', { samples: 34 }, async (check) => {
  const airport = pack(), quietFrom = BEGIN + 20 * SEC
  const { historyNm, historyMaxAltFt } = airport.range
  assert.deepEqual([historyNm, historyMaxAltFt], [40, 18_000])
  // Sixty nautical miles to a degree, as the old rule counts them.
  const north = (nm: number) => ({ lat: airport.center.lat + nm / 60, lon: airport.center.lon })
  const flying = (id: PositionReport['aircraftId'], now: Ms, nm: number, altBaroFt: number): PositionReport => orbitReport(id, now, airport, { ...north(nm), altBaroFt })
  const app = await createTestApp({ sources: [feed((now) => [
    flying('icao:c00001', now, 39.9, 9000), flying('icao:c00002', now, 40.1, 9000), flying('icao:c00003', now, 10, 18_000), flying('icao:c00004', now, 10, 18_025),
    parkedReport('icao:c00005', now, airport), { ...parkedReport('icao:c00006', now, airport), ...north(41) }, { ...flying('icao:c00007', Math.min(now, quietFrom), 12, 9000) },
  ]).source] })
  check.after(() => app.close())
  await app.advance(MIN)
  const frames = app.history!.range(BEGIN, BEGIN + MIN)
  assert.ok(frames.length >= 10)
  for (const frame of frames) {
    const ids = frame.aircraft.map((a) => a.aircraftId).sort()
    const quietFor = frame.t - quietFrom
    assert.deepEqual(ids, ['icao:c00001', 'icao:c00003', 'icao:c00005', ...(quietFor < 30 * SEC ? ['icao:c00007'] : [])], `${(frame.t - BEGIN) / SEC} s`)
    check.sample(ids.length)
  }
  assert.ok(frames.some((f) => f.t - quietFrom >= 30 * SEC) && app.flights().some((f) => f.aircraftId === 'icao:c00007'), 'the quiet one must still be on screen')
})

// ---------------------------------------------------------------- the running server

const traffic = () => feed((now) => [orbitReport('icao:c00001', now, pack(), { callsign: 'TST1' }), parkedReport('icao:c00002', now, pack(), { callsign: 'TST2' })])
const recorded = (app: TestApp): Ms[] => app.history!.range(BEGIN, app.clock.now()).map((f) => f.t)

acceptance('HIS-3', 'a server that is killed loses at most 60 s, wherever it was, and starts cleanly', { samples: 10, timeoutMs: 120_000 }, async (check) => {
  const run = async (killAt: number, forMs: number) => {
    const disk = createMemoryStorage(), machine = stoppable(disk, killAt, isOwnFile)
    let app = await createTestApp({ sources: [traffic().source], storage: machine.storage })
    check.after(() => app.close())
    let before = recorded(app)
    try {
      for (let t = 0; t < forMs && !machine.dead; t += SEC) { before = recorded(app); await app.advance(SEC) }
    } catch (error) { if (!machine.dead) throw error }
    if (!machine.dead) before = recorded(app)
    const diedAt = app.clock.now(), changes = machine.changes.length
    app = await app.crash({ storage: disk })
    const after = new Set(recorded(app)), what = killAt === Infinity ? `killed after ${forMs / SEC} s` : `stopped at change ${killAt}`
    assert.ok(before.length > 0)
    // The second is the step of the loop above: the end may have come that much before diedAt.
    for (const t of before) assert.ok(after.has(t) || t >= diedAt - MIN - (machine.dead ? SEC : 0), `${what}: a frame ${(diedAt - t) / SEC} s old is lost`)
    assert.equal(app.flights().length, 2, `${what}: no traffic after the restart`)
    // It goes on: the old and the new are saved together, and no half-written file stays.
    await app.advance(70 * SEC)
    await app.close()
    const store = open(app.clock, disk), saved = store.range(BEGIN, app.clock.now()).map((f) => f.t)
    for (const t of after) assert.ok(saved.includes(t), `${what}: a frame was lost after the restart`)
    assert.ok(saved.filter((t) => t > diedAt).length >= 10, `${what}: nothing new was saved`)
    assert.deepEqual(disk.list().map((f) => f.name).filter((n) => n.endsWith('.tmp')), [], what)
    check.sample()
    return changes
  }
  for (const seconds of [30, 59, 61, 119, 150]) await run(Infinity, seconds * SEC)
  const changes = await run(Infinity, 130 * SEC)
  assert.ok(changes >= 6, `only ${changes} changes on disk in two saves`) // two saves of an hour file and the engine's state
  for (let at = 1; at <= changes; at++) await run(at, 130 * SEC)
})

acceptance('HIS-3', 'a normal stop writes what the last save had not', { samples: 3 }, async (check) => {
  await check.row('P-J03', async () => {
    // 25 s in, so no minute's save has run yet: what is on disk was written by the stop.
    const killed = await createTestApp({ sources: [traffic().source] })
    await killed.advance(25 * SEC)
    assert.deepEqual(hourFiles(killed.storage), [])
    const stopped = await createTestApp({ sources: [traffic().source] })
    await stopped.advance(25 * SEC)
    const frames = stopped.history!.range(BEGIN, stopped.clock.now())
    assert.ok(frames.length >= 4)
    await stopped.close()
    assert.deepEqual(hourFiles(stopped.storage), [hourFile(BEGIN)])
    assert.ok(stopped.storage.list().some((f) => f.name === 'engine-state.json'), 'the engine state was not saved')
    same(open(stopped.clock, stopped.storage).range(BEGIN, stopped.clock.now()), frames, 'after a stop')
    check.sample()
    await stopped.close() // twice is allowed, and changes nothing
    same(open(stopped.clock, stopped.storage).range(BEGIN, stopped.clock.now()), frames, 'after a second stop')
    check.sample()
    // The next start has it, and the aircraft with it.
    const next = await stopped.restart()
    check.after(() => next.close())
    assert.deepEqual(recorded(next).slice(0, frames.length), frames.map((f) => f.t))
    check.sample()
    await killed.close()
  })
})
