import assert from 'node:assert/strict'
import { createCatalog, describeMovement, matchFlight } from '@msp-live/engine'
import { decodeHistoryFrame } from '@msp-live/model'
import type { HistoryRange, Movement, Ms } from '@msp-live/model'
import { createMemoryStorage, isPlayable } from '@msp-live/server'
import type { Storage } from '@msp-live/server'
import { acceptance, createTestApp, movementProblems, testPack } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, MIN, SEC, feed } from '../fixtures/resolving.ts'
import { copyOf, contentOf, flightsOf, gapsBetween, indexOf, rangeOf, scenarios, timeless } from '../fixtures/replay.ts'

// A saved link is '#flight=<id>'. The page looks the id up in /history/flights and plays the movement's clip from
// /history. So an equal list, equal clips and equal counts are what makes a link work after a restart. What the page
// says and does with it is in HIS-5.browser.test.ts.
const START = Date.UTC(2026, 0, 15, 18, 50) // the run goes over the hour, so over two files
const steady = { intervalMs: 2000, idleIntervalMs: 2000 }
const SMALL = [['touch-and-go', 7], ['gap-arrival', 5], ['gap-departure', 5], ['callsign-change', 5]] as [name: 'touch-and-go' | 'gap-arrival' | 'gap-departure' | 'callsign-change', seed: number][]
// What a server finds that has only the hour files.
const historyAlone = (disk: Storage): Storage => {
  const names = disk.list().map((f) => f.name)
  assert.ok(names.includes('engine-state.json'), 'the state was not saved, so leaving it out proves nothing')
  return copyOf(disk, (name) => name !== 'engine-state.json')
}
const withoutTime = async (app: TestApp) => ({ flights: timeless(await flightsOf(app)), index: timeless(await indexOf(app)) })
const clipOf = (app: TestApp, m: Movement): Promise<HistoryRange> => rangeOf(app, Math.max(m.since, m.t - 5 * MIN), m.end)

acceptance('HIS-5', 'after a restart every saved link opens the same flight: ids, clips and counts', { samples: 60, timeoutMs: 180_000 }, async (check) => {
  const pack = testPack('kmsp'), traffic = scenarios([['rush', 7], ...SMALL], pack, START)
  const app = await createTestApp({ pack: 'kmsp', startMs: START, storage: createMemoryStorage(), sources: [feed((now) => traffic.rows(now), steady).source] })
  check.after(() => app.close())
  await app.advance(13 * MIN + SEC)
  const before = await withoutTime(app), { flights } = before.flights
  // Worth keeping: the four small cases are all there, right, and the rush gives many more.
  const small = SMALL.flatMap(([name]) => traffic.truth(START + 13 * MIN, name)), ids = new Set(small.map((m) => m.aircraftId))
  assert.deepEqual(small.map((m) => [m.direction, m.record]), [['arrival', 'movement'], ['departure', 'movement'], ['arrival', 'partial'], ['departure', 'partial'], ['arrival', 'movement']])
  assert.deepEqual(movementProblems(flights.filter((m) => ids.has(m.aircraftId)), small), [])
  assert.ok(flights.length >= 30, `${flights.length} flights`)
  assert.equal(new Set(flights.map((m) => m.id)).size, flights.length, 'two flights with one link')
  for (const m of flights) assert.equal(m.id, `${m.aircraftId}.${m.t}.${m.direction}${m.partial ? '.partial' : ''}`)
  assert.ok(gapsBetween(flights.map((m) => m.t)).every((gap) => gap <= 0), 'newest first')
  const counted = before.index.buckets.reduce((sum, b) => sum + b.arrivals + b.departures, 0)
  assert.equal(counted, flights.filter((m) => !m.partial).length)
  assert.ok(before.index.buckets.length === 2 && before.index.buckets.every((b) => b.arrivals > 0 && b.departures > 0))
  const clips = new Map<string, HistoryRange>()
  for (const m of flights) clips.set(m.id, await clipOf(app, m))
  await app.close()

  const disks: [string, Storage][] = [['with its state', copyOf(app.storage)], ['from history alone', historyAlone(app.storage)]]
  for (const [how, storage] of disks) {
    const saved = contentOf(historyAlone(app.storage))
    let again = await app.restart({ sources: [], storage })
    for (const time of ['first', 'second']) {
      assert.deepEqual(await withoutTime(again), before, `the ${time} restart ${how}`)
      check.sample()
      if (time === 'second') break
      await again.close()
      again = await again.restart()
    }
    check.after(() => again.close())
    for (const m of flights) {
      const clip = await clipOf(again, m)
      assert.deepEqual(timeless(clip), timeless(clips.get(m.id)!), `the clip of ${m.id} ${how}`)
      if (how === 'from history alone') check.sample()
    }
    assert.deepEqual(contentOf(copyOf(storage, (name) => name !== 'engine-state.json')), saved, 'a restart without traffic changed the files')
  }

  // The clips show what they are for. The old qa-flights.mjs: an arrival and a departure under one callsign, each with a
  // link of its own that shows that aircraft, that callsign and its own runway.
  const [arrival, departure] = (['arrival', 'departure'] as const).map((direction) => flights.find((m) => m.aircraftId === small[0]!.aircraftId && m.direction === direction)!) as [Movement, Movement]
  assert.ok(arrival.callsign !== undefined && arrival.callsign === departure.callsign && arrival.id !== departure.id)
  assert.deepEqual([arrival.runway, departure.runway], [small[0]!.runway, small[1]!.runway])
  assert.ok(isPlayable(arrival))
  for (const m of flights.filter((f) => ids.has(f.aircraftId))) {
    const clip = clips.get(m.id)!, seen = clip.frames.flatMap((frame, i) => decodeHistoryFrame(clip, i).flights.filter((f) => f.aircraftId === m.aircraftId).map((flight) => ({ t: frame.t, flight })))
    assert.ok(seen.length >= 3, `${m.id} is in ${seen.length} frames of its own clip`)
    assert.ok(seen.every((s) => s.t >= m.since && s.t <= m.end))
    const names = new Set(seen.flatMap((s) => s.flight.callsign?.value ?? []))
    assert.ok(names.has(m.callsign!) && [...names].every((name) => m.aliases.includes(name)), `${[...names].join()} in the clip, ${m.aliases.join()} in the list`)
    const [first, last] = m.direction === 'arrival' ? ['air', 'ground'] : ['ground', 'air']
    if (!m.partial) assert.ok(seen.some((s) => s.t < m.t && s.flight.position.ground === first) && seen.some((s) => s.t >= m.t && s.flight.position.ground === last), `${m.id} does not show it`)
    check.sample()
  }
})

acceptance('HIS-5', 'traffic goes on through a restart: no flight twice, none lost, no two frames within 5 s', { samples: 40, timeoutMs: 180_000 }, async (check) => {
  for (const how of ['with its state', 'from history alone', 'killed'] as const) {
    const pack = testPack('testfield'), traffic = scenarios([['rush', 9], ...SMALL], pack, START)
    // 7 min 2 s: a frame was taken 2 s ago, so the first answer after the restart comes too soon for another.
    const app = await createTestApp({ startMs: START, storage: createMemoryStorage(), sources: [feed((now) => traffic.rows(now), steady).source] })
    check.after(() => app.close())
    await app.advance(7 * MIN + 2 * SEC)
    const known = (await flightsOf(app)).flights
    const seen = new Set<string>(app.flights().map((f) => f.aircraftId))
    let again: TestApp
    if (how === 'killed') again = await app.crash()
    else { await app.close(); again = await app.restart({ storage: how === 'with its state' ? app.storage : historyAlone(app.storage) }) }
    check.after(() => again.close())
    const restarted = app.clock.now(), before = known.filter((m) => how !== 'killed' || m.t < restarted - MIN)
    assert.ok(before.length >= 10)
    await again.advance(5 * MIN)
    const { flights } = await flightsOf(again), byId = new Map(flights.map((m) => [m.id, m]))
    for (const m of before) {
      const now = byId.get(m.id)
      assert.ok(now, `${how}: ${m.id} is lost`)
      assert.ok(now.end >= m.end || how === 'killed', `${how}: the clip of ${m.id} got shorter`)
      const { end: _, aliases: _a, ...rest } = m, { end: _e, aliases: _b, ...restNow } = now
      if (how !== 'killed') assert.deepEqual(restNow, rest, `${how}: ${m.id} changed`)
      check.sample()
    }
    assert.ok(flights.some((m) => m.t > restarted), 'nothing new after the restart')
    // An aircraft that was in sight before the restart and lands within the next minute: its clip begins before the
    // restart (SPEC section 7, "Restarting"), or its link would show nothing but the touchdown.
    if (how !== 'killed') {
      const soon = flights.filter((m) => m.direction === 'arrival' && !m.partial && m.t > restarted && m.t <= restarted + MIN && seen.has(m.aircraftId))
      assert.ok(soon.length > 0, 'nobody landed in the minute after the restart')
      for (const m of soon) assert.ok(m.since < restarted - 30 * SEC, `${how}: the clip of ${m.id} begins at the restart`)
    }
    // Movements found while the engine reads recorded frames are in the history already.
    const truth = traffic.truth(again.clock.now()), count = (list: { aircraftId: string; direction: string }[]) => {
      const counts = new Map<string, number>()
      for (const { aircraftId, direction } of list) counts.set(`${aircraftId} ${direction}`, (counts.get(`${aircraftId} ${direction}`) ?? 0) + 1)
      return counts
    }
    const allowed = count(truth)
    for (const [flight, n] of count(flights)) assert.ok(n <= (allowed.get(flight) ?? 0), `${how}: ${flight} is there ${n} times and happened ${allowed.get(flight) ?? 0} times`)
    const index = await indexOf(again)
    assert.equal(index.buckets.reduce((sum, b) => sum + b.arrivals + b.departures, 0), flights.filter((m) => !m.partial).length)
    const times = (await rangeOf(again, START, again.clock.now())).frames.map((f) => f.t)
    assert.deepEqual(gapsBetween(times).filter((gap) => gap < 5000), [], `${how}: frames too close together`)
    assert.deepEqual(gapsBetween(times).filter((gap) => gap > (how === 'killed' ? 68 : 8) * SEC), [], `${how}: a hole`)
  }
})

acceptance('HIS-5', 'a restart in the seconds around a landing or lift-off leaves one flight with one link', { samples: 24, timeoutMs: 120_000 }, async (check) => {
  // From history alone the engine has seen only the frames, one each 6 s, and may come to its conclusion a second time.
  const pack = testPack('testfield')
  for (const name of ['arrival', 'departure'] as const) {
    const traffic = scenarios([[name, 7]], pack, START), steps = 12
    let t = START, event: Ms | undefined
    while (event === undefined) { t += SEC; assert.ok(t < START + 10 * MIN, `no ${name} in ten minutes`); event = traffic.truth(t)[0]?.wheelsAt }
    for (let step = 0; step < steps; step++) {
      const own = scenarios([[name, 7]], pack, START)
      const app = await createTestApp({ startMs: START, sources: [feed((now) => own.rows(now), steady).source] })
      await app.advance(event - 4 * SEC + step * 2 * SEC - START)
      const before = (await flightsOf(app)).flights
      await app.close()
      const again = await app.restart({ storage: historyAlone(app.storage) })
      check.after(() => again.close())
      await again.advance(90 * SEC)
      const { flights } = await flightsOf(again), what = `${name}, stopped ${step * 2 - 4} s after it`
      assert.deepEqual(flights.map((m) => [m.direction, m.partial]), [[name, false]], what)
      if (before[0]) assert.equal(flights[0]!.id, before[0].id, `${what}: another link`)
      check.sample()
    }
  }
})

acceptance('HIS-5', 'a link to a flight of more than 24 hours ago: gone, and the page can tell why', { samples: 6 }, async (check) => {
  // Three arrivals, at about 5, 10 and 16 minutes. A day later the first has expired and the second only just has not.
  const pack = testPack('testfield'), traffic = scenarios([['arrival', 7]], pack, START)
  const app = await createTestApp({ startMs: START, sources: [feed((now) => traffic.rows(now), steady).source] })
  await app.advance(17 * MIN)
  const { flights: [third, second, first, ...more] } = await flightsOf(app)
  await app.close()
  assert.ok(first && second && third && more.length === 0)
  const cutoff = START + 7 * MIN + 30 * SEC
  assert.ok(first.end < cutoff && second.since < cutoff && second.t - cutoff > 2 * MIN, 'the case needs a clip that has lost its beginning')
  await app.advance(cutoff + 24 * HOUR - app.clock.now())
  const day = await app.restart({ sources: [] })
  check.after(() => day.close())
  const check24 = async (): Promise<void> => {
    const { flights } = await flightsOf(day), index = await indexOf(day)
    assert.deepEqual(flights.map((m) => m.id), [third.id, second.id])
    assert.ok(index.enabled && index.from !== undefined && index.from >= day.clock.now() - 24 * HOUR && index.from < cutoff + 2 * MIN)
    // The id holds the time of the flight, and `from` says how far back the record goes: enough for a clear message.
    const linkTime: Ms = Number(first.id.split('.').at(-2))
    assert.ok(linkTime === first.t && linkTime < index.from)
    // The clip of the second begins where the record does, and it can still be played.
    assert.deepEqual([flights[1]!.since, flights[1]!.t, flights[1]!.end], [index.from, second.t, second.end])
    assert.deepEqual(flights[0], third)
    assert.ok(isPlayable(flights[1]!))
    assert.equal(index.buckets.reduce((sum, b) => sum + b.arrivals, 0), 2)
    const expired = await rangeOf(day, first.since, first.end)
    assert.deepEqual([expired.frames, expired.identities], [[], []])
    check.sample()
  }
  await check24()
  await day.advance(61 * SEC) // and after the next save, which clears up
  await check24()
  // Then the rest goes too, in a server that keeps running.
  await day.advance(START + 10 * MIN + 25 * HOUR + 2 * MIN - day.clock.now()) // 24 hours after the end of its hour
  const index = await indexOf(day)
  assert.deepEqual((await flightsOf(day)).flights, []); check.sample()
  assert.deepEqual([index.enabled, index.frames, index.from, index.to, index.buckets, index.lastPlayableArrival, index.movements3h], [true, 0, undefined, undefined, [], undefined, 0]); check.sample()
  assert.deepEqual((await rangeOf(day, third.since, third.end)).frames, []); check.sample()
  assert.deepEqual(day.storage.list().filter((f) => f.name.startsWith('traffic-')), []); check.sample()
})

// The words of a flight and what finds it. Expected answers from the old js/flightbook.js:16-39, run in a copy on this
// invented flight; the old words were compared without spaces and signs.
acceptance('HIS-5', 'which words find a recorded flight', { samples: 65, step: 6 }, (check) => {
  const t = Date.UTC(2026, 0, 15, 17, 5, 9), catalog = createCatalog(), zone = 'America/Chicago'
  const flight: Movement = {
    id: `icao:c00101.${t}.arrival`, aircraftId: 'icao:c00101', direction: 'arrival', partial: false, t, notBefore: t - 5 * SEC, since: t - 5 * MIN, end: t + 5 * MIN,
    callsign: 'SKW5511', aliases: ['SKW5511', 'SKW5844'], registration: 'N551SY', typeCode: 'E75L', runway: '30L', simulated: false,
  }
  const it = describeMovement(flight, catalog, zone)
  assert.deepEqual([it.title, it.date, it.time, it.movement.id], ['SKW5511', 'Jan 15, 2026', '11:05:09 CST', flight.id]); check.sample()
  const found = {
    match: ['', '  ', 'skw 5511', '5511', '5844', 'SKW5844', 'n551', 'N551SY 30L', 'E75L 30L', 'rwy30L', 'rwy 30l', 'c00101', 'Embraer', 'ejet', 'E-Jet', '175', 'arrival', '(arrival)', 'Jan 15', 'jan', '2026', '11:05', '11:05:09', 'CST', 'n-551-sy', '5844 embraer 11:05 30l'],
    possible: ['DL 5511', 'DL5511', 'dl5844', 'UA5511', 'AA 5511', 'AS5511', 'embraer dl5511 11:05', 'DL 5511 N551'],
    none: ['30R', 'NK5511', 'B6 5511', 'departure', '17:05', 'SKW5512', 'DL', 'DL 551', 'dl5511 30R', 'DELTA', 'SKW5511 30R', 'embraer boeing'],
  }
  for (const [want, queries] of Object.entries(found)) for (const query of queries) { assert.equal(matchFlight(it, query) ?? 'none', want, `"${query}"`); check.sample() }
  // A callsign that says its airline is never only possible; and no partner flies for this one.
  const delta = describeMovement({ ...flight, callsign: 'DAL1234', aliases: ['DAL1234'], registration: 'N123DX', typeCode: 'A321' }, catalog, zone)
  for (const [query, want] of [['DAL1234', 'match'], ['1234', 'match'], ['UA1234', undefined], ['airbus', 'match'], ['embraer', undefined]] as const) { assert.equal(matchFlight(delta, query), want, query); check.sample() }
  // Without a callsign, then without a registration as well: something that names it.
  const { callsign: _c, ...unnamed } = flight, { registration: _r, ...bare } = unnamed
  assert.equal(describeMovement({ ...unnamed, aliases: [] }, catalog, zone).title, 'N551SY'); assert.match(describeMovement({ ...bare, aliases: [] }, catalog, zone).title, /C00101$/); check.sample(2)
  // A climb after a gap, in summer, late in the evening: local date and time, and no runway.
  const { runway: _w, ...noRunway } = flight
  const climb = describeMovement({ ...noRunway, direction: 'departure', partial: true, gapMs: 60 * SEC, t: Date.UTC(2026, 6, 15, 4, 5, 9) }, catalog, zone)
  assert.deepEqual([climb.date, climb.time], ['Jul 14, 2026', '23:05:09 CDT']); check.sample()
  for (const [query, want] of [['departure', 'match'], ['Jul 14', 'match'], ['23:05', 'match'], ['CDT', 'match'], ['Jul 15', undefined], ['04:05', undefined], ['30L', undefined], ['arrival', undefined]] as const) { assert.equal(matchFlight(climb, query), want, query); check.sample() }
  for (const airport of ['Asia/Tokyo', 'UTC'] as const) { assert.equal(describeMovement(flight, catalog, airport).time.slice(0, 8), airport === 'UTC' ? '17:05:09' : '02:05:09', 'the airport, not this computer'); check.sample() }
})
