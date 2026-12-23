import assert from 'node:assert/strict'
import { decodeHistoryFrame, frameIndexAt } from '@msp-live/model'
import type { AircraftId, Flight, FlightDetail, FlightsReply, HistoryRange, Ms, Source } from '@msp-live/model'
import { acceptance, createFakeFetch, createTestApp, routeSource, testPack, weatherSource } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, LISTING, MIN, SEC, listed, listing, orbitReport, parkedReport } from '../fixtures/resolving.ts'
import { FALLS_SILENT, KEPT, LEFT_OUT, flightsOf, gapsBetween, good, indexOf, isKept, oddTraffic, rangeOf, readRange, renamed, sameAircraft, scenarios, shownBy, slowReplies, slowSource } from '../fixtures/replay.ts'
import type { Shown } from '../fixtures/replay.ts'

const HOUR_AT = Date.UTC(2026, 0, 15, 19), START = HOUR_AT - 8 * MIN
interface Moment { t: Ms; flights: Flight[]; runwaysInUse: string[] }

// Every frame of a range against the live picture of its own moment: once as the contract says the wire is to be read, and
// once through the product's own decoder. Returns how many aircraft were compared.
const matches = (range: HistoryRange, moments: Moment[], pack: ReturnType<typeof testPack>, what: string): number => {
  assert.deepEqual([range.apiVersion, range.airport, range.mode, range.scenario], [1, pack.id, 'live', undefined])
  // At most one frame each 5 s, and an update each 2 s: every third one, over the hour too (docs/DECISIONS.md, 32).
  assert.deepEqual(range.frames.map((f) => f.t - HOUR_AT), moments.map((m) => m.t - HOUR_AT), `${what}: which frames`)
  let compared = 0
  readRange(range).forEach((frame, i) => {
    const { t, flights, runwaysInUse } = moments[i]!, at = `${what}, ${(t - HOUR_AT) / SEC} s from the hour`
    const wanted = new Map(flights.filter((f) => isKept(f, t, pack)).map((f) => [f.aircraftId, shownBy(f)]))
    assert.deepEqual([...frame.aircraft.keys()].sort(), [...wanted.keys()].sort(), `${at}: which aircraft`)
    assert.equal(frame.simulated, false)
    assert.deepEqual([...frame.runwaysInUse].sort(), runwaysInUse, `${at}: runways in use`)
    const decoded = decodeHistoryFrame(range, i), byId = new Map(decoded.flights.map((f) => [f.aircraftId, f]))
    assert.equal(decoded.flights.length, wanted.size, `${at}: decoded aircraft`)
    assert.deepEqual([...decoded.runwaysInUse].sort((a, b) => (a.name < b.name ? -1 : 1)), runwaysInUse.map((name) => ({ name, lastEvidenceAt: t, basis: 'inferred' })), at)
    for (const [id, live] of wanted) {
      sameAircraft(frame.aircraft.get(id)!, live, `${at}: ${id}`)
      const flight = byId.get(id)
      assert.ok(flight, `${at}: ${id} is lost in decoding`)
      sameAircraft(shownBy(flight), live, `${at}: ${id}, decoded`)
      assert.ok(flight.position.altCorrectedFt === undefined && flight.position.methodDetail === undefined, `${at}: ${id} has a corrected altitude`)
      const { held, conflicts, route, schedule, gate } = flight
      const unknown = { state: 'unknown', reason: 'historical' }
      assert.deepEqual(JSON.parse(JSON.stringify({ held, conflicts, route, schedule, gate })), { held: false, conflicts: [], route: unknown, schedule: unknown, gate: unknown }, `${at}: ${id}`)
      compared++
    }
  })
  // Equal identities, statuses and sources are written once.
  for (const list of [range.identities, range.statuses, range.sources]) assert.equal(new Set(list.map((x) => JSON.stringify(x))).size, list.length, `${what}: something is written twice`)
  return compared
}
const picture = async (app: TestApp): Promise<Moment> => {
  const reply = good(await app.get<FlightsReply>('/api/v1/flights'), 'flights')
  assert.equal(reply.serverNow, app.clock.now())
  return { t: reply.serverNow, flights: reply.flights, runwaysInUse: reply.runwaysInUse.map((r) => r.name).sort() }
}

acceptance('HIS-1', 'a rush with callsign changes, replayed over an hour boundary: each frame is the live picture of its moment', { samples: 12_000, timeoutMs: 240_000 }, async (check) => {
  const pack = testPack('kmsp'), rush = scenarios([['rush', 7]], pack, START)
  const app = await createTestApp({
    pack: 'kmsp', startMs: START, fetch: (clock) => { const web = createFakeFetch(clock); slowReplies({ 'first-feed': 300, 'second-feed': 700 })(web); return web },
    sources: [slowSource('first-feed', (now) => rush.rows(now).map((row) => renamed(row, now, HOUR_AT))), slowSource('second-feed', oddTraffic(pack, HOUR_AT))],
  })
  check.after(() => app.close())
  // The first batch comes after 300 ms, the next each 2 s; frames after 0, 6, 12 s and so on. 14 minutes.
  await app.advance(300)
  const moments: Moment[] = [await picture(app)]
  while (moments.length < 140) { await app.advance(6 * SEC); moments.push(await picture(app)) }
  const from = moments[0]!.t, to = moments.at(-1)!.t
  assert.ok(from < HOUR_AT && to > HOUR_AT + 5 * MIN)

  const whole = await rangeOf(app, from, to)
  assert.deepEqual([whole.from, whole.to], [from, to])
  check.sample(matches(whole, moments, pack, 'from memory'))
  assert.ok(gapsBetween(whole.frames.map((f) => f.t)).every((gap) => gap >= 5000))

  // The run showed what it is for, or equal pictures would prove little.
  const seen = moments.flatMap((m) => m.flights.filter((f) => isKept(f, m.t, pack)))
  const kinds = (of: (f: Flight) => string | undefined): string[] => [...new Set(seen.map(of).filter((v) => v !== undefined))].sort()
  assert.deepEqual(kinds((f) => f.role.value), ['arriving', 'departing', 'ground', 'passing', 'vehicle'])
  assert.ok(['climbing', 'descending', 'level', 'on-runway', 'stopped', 'takeoff-roll', 'taxiing'].every((phase) => kinds((f) => f.phase.value).includes(phase)), kinds((f) => f.phase.value).join(' '))
  assert.ok(kinds((f) => f.takeoff?.phase).length >= 3 && kinds((f) => (f.runway.state === 'known' ? f.runway.value.relation : undefined)).includes('landed'))
  assert.deepEqual(kinds((f) => f.position.source), ['first-feed', 'second-feed'])
  assert.ok(moments.some((m) => m.flights.some((f) => !isKept(f, m.t, pack))) && moments.some((m) => m.runwaysInUse.length > 0))
  const names = new Map<AircraftId, Set<string | undefined>>()
  for (const { aircraftId, identity } of whole.identities) names.set(aircraftId, (names.get(aircraftId) ?? new Set()).add(identity.callsign?.value))
  assert.ok([...names.values()].filter((set) => set.size > 1).length >= 20, 'too few callsign changes')

  // The odd ones by name, so that a server that loses them on screen too does not pass.
  const frames = readRange(whole)
  for (const frame of frames.slice(1)) { // the second feed answers after the first frame
    for (const id of KEPT) assert.ok(frame.aircraft.has(id), `${id} is missing ${(frame.t - HOUR_AT) / SEC} s from the hour`)
    for (const id of LEFT_OUT) assert.ok(!frame.aircraft.has(id), `${id} should not be recorded`)
    assert.equal(frame.aircraft.has(FALLS_SILENT), frame.t - (HOUR_AT - 90 * SEC) < 30 * SEC, `${FALLS_SILENT} ${(frame.t - HOUR_AT) / SEC} s from the hour`)
  }
  const onScreen = moments.find((m) => m.t > HOUR_AT - 55 * SEC)!
  assert.ok(onScreen.flights.some((f) => f.aircraftId === FALLS_SILENT), 'the silent one left the screen as soon as the record')
  const callsigns = (id: AircraftId, value: (s: Shown) => string | undefined = (s) => s.identity.callsign?.value): (string | undefined)[] => {
    const all = frames.slice(1).map((f) => value(f.aircraft.get(id)!))
    return all.filter((v, i) => i === 0 || v !== all[i - 1])
  }
  assert.deepEqual(callsigns('icao:c0ffee'), ['TEST1', 'TEST2'])
  assert.deepEqual(callsigns('icao:c0ff01'), ['TST10', 'TST20', 'TST10'])
  assert.deepEqual(callsigns('icao:c0ff02'), [undefined, 'LATE1'], 'a callsign that came late must not be put on earlier frames')
  assert.deepEqual([callsigns('icao:c0ff03'), callsigns('icao:c0ff03', (s) => s.identity.registration?.value)], [['KEEP1'], ['N3KEEP']])
  assert.deepEqual([callsigns('icao:c0ff04', (s) => s.identity.squawk?.value), callsigns('icao:c0ff04', (s) => s.identity.registration?.value)], [['1200', '7700', '1200'], [undefined, 'N4LATE']])
  assert.deepEqual(callsigns('local:second-feed:tug-4', (s) => s.kind), ['vehicle'])
  const hovering = frames.at(-1)!.aircraft.get('icao:c0ff05')!.position, bare = frames.at(-1)!.aircraft.get('icao:c0ff06')!.position
  assert.deepEqual([hovering.groundSpeedKt, hovering.trackDeg, hovering.trueHeadingDeg, hovering.verticalRateFpm, hovering.altGeomHaeFt], [0, 0, 0, 0, 0])
  assert.deepEqual([bare.groundSpeedKt, bare.trackDeg, bare.trueHeadingDeg, bare.verticalRateFpm, bare.altGeomHaeFt], [undefined, undefined, undefined, undefined, undefined])
  assert.ok(hovering.observedAt - hovering.movedAt > 10 * MIN, 'it has not moved all the time')

  // In two pieces, cut at the hour: nothing twice, nothing lost, and each piece can be read by itself.
  const cut = moments.findIndex((m) => m.t >= HOUR_AT)
  const pieces = [await rangeOf(app, from, HOUR_AT - 1), await rangeOf(app, HOUR_AT, to)] as const
  matches(pieces[0], moments.slice(0, cut), pack, 'the first hour')
  matches(pieces[1], moments.slice(cut), pack, 'the second hour')

  // From the files: at once after a restart, and when the hours are no longer kept in memory.
  await app.close()
  const again = await app.restart({ sources: [] })
  check.after(() => again.close())
  matches(await rangeOf(again, from, to), moments, pack, 'after a restart')
  await again.close()
  await app.advance(5 * HOUR)
  const later = await again.restart({ sources: [] })
  check.after(() => later.close())
  check.sample(matches(await rangeOf(later, from, to), moments, pack, 'five hours later'))
})

acceptance('HIS-1', 'at another airport the same', { samples: 1500, timeoutMs: 120_000 }, async (check) => {
  const pack = testPack('testfield'), thin = scenarios([['thin', 7], ['touch-and-go', 3], ['go-around', 3]], pack, HOUR_AT - 4 * MIN)
  const app = await createTestApp({
    startMs: HOUR_AT - 4 * MIN, fetch: (clock) => { const web = createFakeFetch(clock); slowReplies({ 'first-feed': 300, 'second-feed': 700 })(web); return web },
    sources: [slowSource('first-feed', thin.rows), slowSource('second-feed', oddTraffic(pack, HOUR_AT))],
  })
  check.after(() => app.close())
  await app.advance(300)
  const moments = [await picture(app)]
  while (moments.length < 80) { await app.advance(6 * SEC); moments.push(await picture(app)) }
  check.sample(matches(await rangeOf(app, moments[0]!.t, moments.at(-1)!.t), moments, pack, 'testfield'))
  assert.ok(moments.some((m) => m.flights.some((f) => f.goAround)) && moments.some((m) => m.flights.some((f) => f.landedHere)))
})

acceptance('HIS-1', 'the callsign of the replayed time, whichever way the replay jumps', { samples: 10 }, async (check) => {
  // The steps of the old scripts/replay-identity.cjs: TEST1 for 15 minutes, TEST2 for 20, a restart, then the jumps.
  const pack = testPack('testfield'), begin = Date.UTC(2026, 0, 15, 17, 50), change = begin + 15 * MIN, end = begin + 35 * MIN
  const app = await createTestApp({ startMs: begin, sources: [slowSource('one-feed', (now) => [orbitReport('icao:c0ffee', now, pack, { callsign: now < change ? 'TEST1' : 'TEST2', registration: 'N123TS', typeCode: 'E75L' })])],
    fetch: (clock) => { const web = createFakeFetch(clock); slowReplies({ 'one-feed': 300 })(web); return web } })
  await app.advance(end - begin)
  const index = await indexOf(app)
  await app.close()
  await app.advance(10 * MIN)
  const again = await app.restart({ sources: [] })
  check.after(() => again.close())
  assert.equal((await indexOf(again)).frames, index.frames)
  assert.equal(index.frames, 350, '35 minutes, one each 6 s')
  const shows = (range: HistoryRange, t: Ms): (string | undefined)[] => {
    const index = frameIndexAt(range, t)
    assert.ok(index >= 0 && index < range.frames.length, `frame ${index} of ${range.frames.length} for ${t}`)
    return decodeHistoryFrame(range, index).flights.map((f) => f.callsign?.value)
  }
  for (const [after, callsign] of [[5 * MIN, 'TEST2'], [-5 * MIN, 'TEST1'], [2 * MIN, 'TEST2'], [-30 * SEC, 'TEST1']] as const) {
    const t = change + after
    // The two minutes before a jump are loaded with it; a half-hour piece holds both callsigns.
    assert.deepEqual(shows(await rangeOf(again, t - 2 * MIN, t), t), [callsign], `${after / SEC} s after the change`); check.sample()
    assert.deepEqual(shows(await rangeOf(again, change - 14 * MIN, change + 16 * MIN), t), [callsign], `${after / SEC} s after the change, in a long piece`); check.sample()
  }
  // The first frame with the new one is the first after the change: 300 ms after an even second, one each 6 s.
  const around = await rangeOf(again, change - 6 * SEC, change + 7 * SEC)
  assert.deepEqual(around.frames.map((f) => [f.t - change, shows(around, f.t)[0]]), [[-5700, 'TEST1'], [300, 'TEST2'], [6300, 'TEST2']]); check.sample()
  assert.deepEqual(around.identities.map((i) => [i.aircraftId, i.kind, i.identity.callsign?.value, i.identity.registration?.value]),
    [['icao:c0ffee', 'jet', 'TEST1', 'N123TS'], ['icao:c0ffee', 'jet', 'TEST2', 'N123TS']]); check.sample()

  // Which frame belongs to a time, and none beyond the ends.
  const times = around.frames.map((f) => f.t)
  assert.deepEqual([times[0]! - 1, times[0]!, times[1]! - 1, times[1]!, times[2]!, times[2]! + HOUR].map((t) => frameIndexAt(around, t)), [-1, 0, 0, 1, 2, 2])
  for (const index of [-1, 3]) assert.throws(() => decodeHistoryFrame(around, index), RangeError)
  const nothing = await rangeOf(again, begin - 20 * MIN, begin - 1)
  assert.deepEqual([nothing.frames, nothing.identities, nothing.statuses, nothing.sources, frameIndexAt(nothing, begin)], [[], [], [], [], -1])
  check.sample(2)
})

acceptance('HIS-1', 'what came from a listing, a weather report or a route lookup is on screen and not in the replay', { samples: 60 }, async (check) => {
  // C-23. The listing turns an aircraft that goes round the airport into an arrival; only the engine's word is recorded.
  const pack = testPack('testfield'), begin = HOUR_AT - MIN, ARRIVAL = 'icao:c00001', LOOKED_UP = 'icao:c00002', PARKED = 'icao:c00003'
  const routes = routeSource({ TST7: { callsign: 'TST7', airline: 'Routefinder Air', origin: { iata: 'ZZA' }, destination: { iata: 'ZZB' } } })
  const extra: Source[] = [
    listing(() => ({ schedule: [listed({ direction: 'arrival', flightNumber: 100, scheduledAt: HOUR_AT + 12 * MIN }), listed({ direction: 'departure', flightNumber: 300, scheduledAt: HOUR_AT + 12 * MIN })] }), { intervalMs: 2000, idleIntervalMs: 2000 }).source,
    weatherSource(() => ({ observedAt: begin - MIN, qnhHpa: 990, rawText: 'SAMPLE REPORT' }), { id: 'sample-weather', idleIntervalMs: 2000 }).source, routes.source,
  ]
  const run = async (more: Source[]) => {
    const app = await createTestApp({ startMs: begin, fetch: (clock) => { const web = createFakeFetch(clock); slowReplies({ 'one-feed': 300 })(web); return web }, sources: [slowSource('one-feed', (now) => [
      orbitReport(ARRIVAL, now, pack, { callsign: 'DAL100' }), orbitReport(LOOKED_UP, now + 5 * MIN, pack, { observedAt: now, callsign: 'TST7' }), parkedReport(PARKED, now, pack, { callsign: 'DAL300' }),
    ]), ...more] })
    check.after(() => app.close())
    await app.advance(5 * SEC)
    await app.get<FlightDetail>(`/api/v1/flights/${LOOKED_UP}`)
    await app.advance(2 * MIN - 5 * SEC)
    return app
  }
  const informed = await run(extra), alone = await run([])
  const live = new Map((await picture(informed)).flights.map((f) => [f.aircraftId, f]))
  const [arrival, lookedUp, parked] = [live.get(ARRIVAL)!, live.get(LOOKED_UP)!, live.get(PARKED)!]
  assert.deepEqual([arrival.role.value, arrival.role.source], ['arriving', LISTING])
  assert.ok(lookedUp.route.state === 'known' && lookedUp.route.source === 'routes' && parked.gate.state === 'known')
  assert.ok(arrival.position.altCorrectedFt !== undefined)
  const range = await rangeOf(informed, begin, begin + 2 * MIN), plain = await rangeOf(alone, begin, begin + 2 * MIN)
  assert.equal(range.frames.length, 20)
  range.frames.forEach((_, i) => {
    for (const flight of decodeHistoryFrame(range, i).flights) {
      if (flight.aircraftId === ARRIVAL) assert.deepEqual([flight.role.value, flight.role.source], ['passing', 'engine'])
      assert.deepEqual([flight.route, flight.schedule, flight.gate].map((f) => f.state === 'unknown' && f.reason), ['historical', 'historical', 'historical'])
      assert.deepEqual([flight.conflicts, flight.position.altCorrectedFt], [[], undefined])
      check.sample()
    }
  })
  // Not a trace: it is the reply of a server that never had those sources.
  assert.deepEqual(range, plain)
  assert.deepEqual([await flightsOf(informed), await indexOf(informed)], [await flightsOf(alone), await indexOf(alone)])
  for (const trace of [LISTING, 'T9Z9', 'Seattle', 'sample-weather', 'Routefinder', 'ZZA', '"routes"']) assert.ok(!JSON.stringify(range).includes(trace), `${trace} is in the replay`)
})
