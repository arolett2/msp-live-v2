// SRC-6: "Lookups: selected, filmed, unselected, replayed, simulated and odd callsigns; restart near a daily limit. Only
// the first two cause a request; 2 at once; caches as set; the daily count survives." SPEC.md section 6, "Lookups".
// Selecting and filming are the same to the server: the page asks for GET /flights/{id} at once and every 30 s. That the
// page asks for a filmed aircraft and not in a replay is proved with the page. Cases ported from the old app's
// scripts/routes-test.mjs are marked "ported".
import assert from 'node:assert/strict'
import type { AircraftId, Flight, FlightDetail, HistoryIndex, LookupSource, Ms, PositionReport, RouteInfo, SourcesReply } from '@msp-live/model'
import { createRouteBook, createVirtualClock } from '@msp-live/server'
import type { LookupOutcome, SourceStanding } from '@msp-live/server'
import simulator, { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, createFakeFetch, createTestApp, routeSource, scenarioSource, testPack } from '../harness/index.ts'
import type { Check, FakeReply, FakeRequest, TestApp, TestAppOptions } from '../harness/index.ts'
import { configured } from '../fixtures/scheduler.ts'
import { HOUR, MIN, SEC, START, feed, orbitReport, parkedReport, reasonOf } from '../fixtures/resolving.ts'

const PACK = testPack('testfield'), URL_ASKED = 'https://routes.example/ask'
const route = (callsign: string): RouteInfo => ({ callsign, airline: 'Sample Air', origin: { iata: 'BBB' }, destination: { iata: 'CCC' } })
const idOf = (n: number): AircraftId => `icao:a${String(n).padStart(5, '0')}`
// Aircraft 1 to n, high enough and far enough that nothing they do overrules a route.
const fleet = (callsigns: (string | undefined)[], everyMs = SEC) => feed((now) => callsigns.map((callsign, i): PositionReport => orbitReport(idOf(i + 1), now, PACK, callsign === undefined ? {} : { callsign })), { intervalMs: everyMs, idleIntervalMs: everyMs })

type Answer = FakeReply | ((request: FakeRequest, nth: number) => FakeReply)
const limits = { minRequestGapMs: 0, maxConcurrent: 2, timeoutMs: 6000 }
async function open(check: Check, options: TestAppOptions & { answer?: Answer }): Promise<TestApp> {
  const { answer = { body: 'ok' }, ...rest } = options
  const app = await createTestApp({ fetch: (clock) => { const web = createFakeFetch(clock); web.on(URL_ASKED, answer); return web }, ...rest })
  check.after(() => app.close())
  return app
}
const select = async (app: TestApp, id: AircraftId): Promise<number> => (await app.get<FlightDetail>(`/api/v1/flights/${encodeURIComponent(id)}`)).status
const flightOf = (app: TestApp, id: AircraftId): Flight => {
  const found = app.flights().find((f) => f.aircraftId === id)
  assert.ok(found, `${id} is there`)
  return found
}
const asked = (app: TestApp): number => app.web.requests(URL_ASKED).length

acceptance('SRC-6', 'only a selected aircraft is looked up, once, and the answer comes through the stream', { samples: 9 }, async (check) => {
  const callsigns = ['TST1', 'TST2', 'TST3', undefined], lookups = routeSource({ TST1: route('TST1') }, { url: URL_ASKED, limits })
  const { source } = fleet(callsigns), app = await open(check, { sources: [source, lookups.source], answer: { body: 'ok', afterMs: 400 } }), viewer = app.viewer()
  await app.advance(5 * MIN)
  await app.get('/api/v1/flights'); await app.get('/api/v1/history/index'); await app.get('/api/v1/history/flights'); await app.get(`/api/v1/history?from=${START}&to=${START + 5 * MIN}`)
  await app.advance(SEC)
  assert.deepEqual([asked(app), lookups.asked], [0, []], 'watching, listing and replaying ask nobody'); check.sample()
  assert.equal(reasonOf(flightOf(app, idOf(1)).route), 'pending')

  assert.equal(await select(app, idOf(1)), 200)
  await app.clock.settle()
  assert.deepEqual([asked(app), lookups.asked], [1, ['TST1']], 'a selected one is asked for at once'); check.sample()
  const before = viewer.messages.length
  await app.advance(500)
  const shown = viewer.picture()!.flights.get(idOf(1))!
  assert.ok(shown.route.state === 'known' && shown.route.source === 'routes', 'the stream brings the answer without being asked')
  assert.deepEqual([shown.route.value.origin, shown.route.value.destination, shown.route.value.airline, shown.route.value.shows], [{ iata: 'BBB' }, { iata: 'CCC' }, 'Sample Air', 'route'])
  assert.ok(viewer.messages.slice(before).some((m) => m.type === 'delta' && m.upsert.some((f) => f.aircraftId === idOf(1)))); check.sample()
  // Selected, or filmed, for ten minutes: the page asks every 30 s, the server never again.
  for (let i = 0; i < 20; i++) { await app.advance(30 * SEC); await select(app, idOf(1)) }
  await app.clock.settle()
  assert.equal(asked(app), 1); check.sample()
  assert.deepEqual([2, 3].map((n) => reasonOf(flightOf(app, idOf(n)).route)), ['pending', 'pending'], 'the others were never asked for'); check.sample()
  // "Unknown" is an answer too.
  await select(app, idOf(2)); await app.advance(SEC); await select(app, idOf(2)); await app.advance(SEC)
  assert.deepEqual([reasonOf(flightOf(app, idOf(2)).route), lookups.asked], ['not-found', ['TST1', 'TST2']]); check.sample()
  // An aircraft without a callsign, one that is not there, and one that is long gone.
  assert.equal(await select(app, idOf(4)), 200)
  for (const id of ['icao:ffffff', 'local:sample-feed:gone'] as AircraftId[]) assert.equal(await select(app, id), 404)
  await app.advance(SEC)
  assert.equal(asked(app), 2)
  assert.equal(reasonOf(flightOf(app, idOf(4)).route), 'no-callsign'); check.sample()
  // The callsign arrives later: the next look asks.
  callsigns[3] = 'TST4'
  await app.advance(3 * SEC); await select(app, idOf(4)); await app.advance(SEC)
  assert.deepEqual(lookups.asked, ['TST1', 'TST2', 'TST4']); check.sample()
  // A callsign that changes is another question.
  callsigns[0] = 'TST9'
  await app.advance(3 * SEC)
  assert.notEqual(flightOf(app, idOf(1)).route.state, 'known', 'the route of the old callsign is not shown for the new one')
  await select(app, idOf(1)); await app.advance(SEC)
  assert.deepEqual(lookups.asked, ['TST1', 'TST2', 'TST4', 'TST9']); check.sample()
})

acceptance('SRC-6', 'odd callsigns are never sent', { samples: 14 }, async (check) => {
  const good = ['AB', 'A1', 'ABCDEFGH', '12345678', 'N123AB'], odd = ['A', 'ABCDEFGHI', 'TST 12', 'TST-12', 'TST/12', '../etc', 'TST%2F', 'TÉST1', 'A?b=c']
  const lookups = routeSource({}, { url: URL_ASKED, limits }), app = await open(check, { sources: [fleet([...odd, ...good]).source, lookups.source] })
  for (let i = 0; i < odd.length; i++) {
    assert.equal(await select(app, idOf(i + 1)), 200)
    await app.advance(500)
    assert.deepEqual([asked(app), lookups.asked], [0, []], odd[i]); check.sample()
  }
  for (const [i, callsign] of good.entries()) {
    await select(app, idOf(odd.length + i + 1)); await app.advance(500)
    assert.equal(lookups.asked.at(-1), callsign); check.sample()
  }
  assert.equal(asked(app), good.length)
})

acceptance('SRC-6', 'never more than two at once, and one request for one callsign', { samples: 5 }, async (check) => {
  // Six different ones, and four aircraft with the same callsign.
  const callsigns = ['XA1', 'XB2', 'XC3', 'XD4', 'XE5', 'XF6', 'SAME1', 'SAME1', 'SAME1', 'SAME1']
  const lookups = routeSource(Object.fromEntries(callsigns.map((c) => [c, route(c)])), { url: URL_ASKED, limits })
  const app = await open(check, { sources: [fleet(callsigns).source, lookups.source], answer: { body: 'ok', afterMs: 800 } })
  await Promise.all([1, 2, 3, 4, 5, 6].map((n) => select(app, idOf(n))))
  await app.advance(500)
  assert.equal(asked(app), 2, 'the rest wait'); check.sample()
  await app.advance(10 * SEC)
  assert.deepEqual([app.web.mostAtOnce(URL_ASKED), asked(app)], [2, 6], 'ported: six callsigns, six requests'); check.sample()
  assert.deepEqual([...lookups.asked].sort(), callsigns.slice(0, 6)); check.sample()
  for (let n = 1; n <= 6; n++) assert.equal(flightOf(app, idOf(n)).route.state, 'known', callsigns[n - 1])
  // Ported: eight at the same time for one callsign make one request, whichever aircraft they are for.
  await Promise.all([7, 8, 9, 10, 7, 8, 9, 10].map((n) => select(app, idOf(n))))
  await app.advance(400)
  await select(app, idOf(7))           // while the question is still out
  await app.advance(2 * SEC)
  assert.equal(asked(app), 7); check.sample()
  await select(app, idOf(8)); await app.advance(SEC)
  assert.equal(asked(app), 7, 'and then it is known'); check.sample()
})

// The times of adsbdb in SPEC.md section 6: found and unknown 6 h, errors 60 s; and others, so that they are the
// plugin's own and not written into the core.
acceptance('SRC-6', 'an answer is kept as long as the source says', { samples: 24, timeoutMs: 180_000 }, async (check) => {
  const times: LookupSource['cache'][] = [{ foundMs: 6 * HOUR, unknownMs: 6 * HOUR, errorMs: 60 * SEC }, { foundMs: 20 * MIN, unknownMs: 7 * MIN, errorMs: 90 * SEC }]
  for (const cache of times) {
    let broken = false
    const lookups = routeSource({ FOUND1: route('FOUND1') }, { url: URL_ASKED, limits, cache })
    const app = await open(check, { sources: [fleet(['FOUND1', 'UNKNOWN1', 'ERROR1'], 10 * SEC).source, lookups.source], answer: () => broken ? { status: 503 } : { body: 'ok' } })
    for (const [n, ms, state] of [[1, cache.foundMs, 'known'], [2, cache.unknownMs, 'not-found'], [3, cache.errorMs, 'source-down']] as const) {
      broken = n === 3
      const before = asked(app)
      const look = async (): Promise<number> => { await select(app, idOf(n)); await app.clock.settle(); return asked(app) - before }
      assert.equal(await look(), 1)
      assert.equal(reasonOf(flightOf(app, idOf(n)).route), state); check.sample()
      await app.advance(ms - SEC)
      assert.equal(await look(), 1, `${state}: kept for ${ms / SEC} s`); check.sample()
      await app.advance(2 * SEC)
      broken = false                   // ported: after an error the next try can succeed
      assert.equal(await look(), 2, `${state}: and no longer`); check.sample()
      await app.advance(SEC)
      assert.equal(reasonOf(flightOf(app, idOf(n)).route), n === 3 ? 'not-found' : state); check.sample()
    }
  }
})

acceptance('SRC-6', 'every way of failing is an error answer for a minute, and the rest goes on', { samples: 5 }, async (check) => {
  for (const [name, reply] of [['no connection', { fails: 'network' }], ['no answer', { fails: 'never' }], ['429', { status: 429 }], ['500', { status: 500 }]] as [string, FakeReply][]) {
    const lookups = routeSource({}, { url: URL_ASKED, limits }), app = await open(check, { sources: [fleet(['TST1']).source, lookups.source], answer: reply })
    await select(app, idOf(1))
    await app.advance(5900)
    if (name === 'no answer') assert.equal(reasonOf(flightOf(app, idOf(1)).route), 'pending', 'the time-out is 6 s')
    await app.advance(1100)
    assert.equal(reasonOf(flightOf(app, idOf(1)).route), 'source-down', name)
    await select(app, idOf(1)); await app.clock.settle()
    assert.equal(asked(app), 1, `${name}: not asked again within the minute`)
    assert.equal(app.state().positions.ok, true); check.sample()
  }
  // A plugin that throws without asking anyone.
  const { source } = routeSource({})
  const app = await open(check, { sources: [fleet(['TST1']).source, { ...source, lookup: () => { throw new Error('made to fail') } }] })
  await select(app, idOf(1)); await app.advance(SEC)
  assert.equal(reasonOf(flightOf(app, idOf(1)).route), 'source-down', 'ported: an exception is an answer, not a crash'); check.sample()
})

acceptance('SRC-6', 'made-up and replayed traffic is never looked up, and a selected one still counts as wanted', { samples: 9, timeoutMs: 60_000 }, async (check) => {
  // A lookup source that is switched on, beside made-up traffic.
  const lookups = routeSource({}, { url: URL_ASKED, limits })
  const made = await open(check, { sources: [simulator, lookups.source], settings: { sources: { simulator: { enabled: true, scenario: 'thin' }, routes: { enabled: true } } } })
  made.viewer()
  for (let i = 0; i < 4; i++) {
    await made.advance(10 * SEC)
    for (const { aircraftId } of made.flights().slice(0, 5)) assert.equal(await select(made, aircraftId), 200)
  }
  await made.advance(10 * SEC)
  assert.ok(made.flights().every((f) => reasonOf(f.route) === 'simulated'))
  assert.deepEqual([lookups.asked, made.web.requests().length], [[], 0]); check.sample()

  // Live traffic, with a made-up replay beside it, and a recorded one of an aircraft that has left.
  const real = routeSource({}, { url: URL_ASKED, limits })
  let here = true
  const app = await open(check, { sources: [feed((now) => here ? [parkedReport(idOf(1), now, PACK, { callsign: 'TST1' }), parkedReport(idOf(2), now, PACK, { callsign: 'TST2' })] : [parkedReport(idOf(1), now, PACK, { callsign: 'TST1' })]).source, real.source] })
  for (const name of ['rush', 'arrival', 'departure']) {
    const { from, to } = (await app.get<HistoryIndex>(`/api/v1/history/index?simulation=${name}`)).body
    assert.equal((await app.get(`/api/v1/history?from=${Math.max(from!, to! - 10 * MIN)}&to=${to}&simulation=${name}`)).status, 200)
    assert.equal((await app.get(`/api/v1/history/flights?simulation=${name}`)).status, 200)
    await app.advance(SEC)
    assert.deepEqual([asked(app), real.asked], [0, []], `the ${name} replay`); check.sample()
  }
  await app.advance(20 * SEC)
  here = false
  await app.advance(MIN)
  assert.equal(await select(app, idOf(2)), 404, 'it is only in the recording now')
  assert.equal((await app.get(`/api/v1/history?from=${START}&to=${app.clock.now()}`)).status, 200)
  await app.advance(SEC)
  assert.deepEqual(real.asked, []); check.sample()

  // Wanted for 60 s from the last look, with no lookup source at all, as in a simulated run.
  const clock = createVirtualClock(START)
  const book = createRouteBook({ sources: [], priority: [], clock, standings: () => [], lookup: () => assert.fail('nobody is there to ask'), onAnswer: () => {} })
  assert.equal(book.isWanted(idOf(1)), false)
  book.want(idOf(1), 'TST1'); book.want(idOf(2), undefined)
  await clock.advance(59 * SEC)
  assert.deepEqual([1, 2, 3].map((n) => book.isWanted(idOf(n))), [true, true, false]); check.sample()
  book.want(idOf(1), 'TST1')
  await clock.advance(2 * SEC)
  assert.deepEqual([1, 2].map((n) => book.isWanted(idOf(n))), [true, false], '61 s after the only look'); check.sample()
  await clock.advance(57 * SEC)
  assert.equal(book.isWanted(idOf(1)), true, 'each look counts anew'); check.sample()
  await clock.advance(2 * SEC)
  assert.equal(book.isWanted(idOf(1)), false); check.sample()
})

acceptance('SRC-6', 'several sources: the next is asked when one does not know, not when one does', { samples: 5 }, async (check) => {
  const clock = createVirtualClock(START), asked: string[] = [], answered: string[] = []
  const answers: Record<string, (callsign: string) => LookupOutcome> = {
    first: (c) => c === 'BOTH1' || c === 'ONLY1' ? { found: { ...route(c), airline: 'first' } } : { unknown: true },
    second: (c) => c === 'BOTH1' || c === 'ONLY2' ? { found: { ...route(c), airline: 'second' } } : { unknown: true },
  }
  const sources = ['second', 'first'].map((id) => configured(routeSource({}, { id }).source))
  const standings = (): SourceStanding[] => ['second', 'first'].map((id) => ({ id, mode: 'lookup', provides: ['route'], partial: false, active: true, working: true }))
  const book = createRouteBook({ sources, priority: ['first', 'second'], clock, standings, lookup: async (id, callsign) => { asked.push(`${id} ${callsign}`); return answers[id]!(callsign) }, onAnswer: (callsign) => { answered.push(callsign) } })
  assert.equal(book.claim('BOTH1').state, 'pending')
  for (const callsign of ['BOTH1', 'ONLY1', 'ONLY2', 'NONE1']) { book.want(idOf(1), callsign); await clock.settle() }
  assert.deepEqual(asked, ['first BOTH1', 'first ONLY1', 'first ONLY2', 'second ONLY2', 'first NONE1', 'second NONE1']); check.sample()
  const said = (callsign: string): unknown => { const claim = book.claim(callsign); return claim.state === 'found' ? [claim.source, claim.route.airline, claim.asOf] : claim.state }
  assert.deepEqual(['BOTH1', 'ONLY1', 'ONLY2', 'NONE1', 'OTHER1'].map(said), [['first', 'first', START], ['first', 'first', START], ['second', 'second', START], 'not-found', 'pending']); check.sample()
  assert.deepEqual([...new Set(answered)], ['BOTH1', 'ONLY1', 'ONLY2', 'NONE1'], 'each answer is told'); check.sample()
  const before = answered.length
  book.want(idOf(1), 'BOTH1'); await clock.settle()
  assert.deepEqual([asked.length, answered.length], [6, before], 'what is known is neither asked nor told again'); check.sample()
  for (const callsign of ['A', 'ABCDEFGHI', 'TST 1', '']) book.want(idOf(1), callsign)
  await clock.settle()
  assert.equal(asked.length, 6, 'nor are odd ones, whoever calls'); check.sample()
})

acceptance('SRC-6', 'the daily count survives a restart and a crash, and starts again with the UTC day', { samples: 9 }, async (check) => {
  const LATE: Ms = Date.UTC(2026, 0, 15, 23, 30)
  const callsigns = Array.from({ length: 16 }, (_, i) => `DAY${i + 1}`)
  const lookups = routeSource({}, { url: URL_ASKED, limits: { ...limits, perDay: 6 } })
  const first = await open(check, { startMs: LATE, sources: [fleet(callsigns).source, lookups.source] })
  const look = async (app: TestApp, ...numbers: number[]): Promise<void> => { for (const n of numbers) { await select(app, idOf(n)); await app.advance(200) } }
  const health = async (app: TestApp) => (await app.get<SourcesReply>('/api/v1/sources')).body.sources.find((s) => s.id === 'routes')!
  await look(first, 1, 2, 3)
  assert.deepEqual([asked(first), (await health(first)).requestsToday, (await health(first)).dailyLimit], [3, 3, 6]); check.sample()
  const second = await first.restart()
  check.after(() => second.close())
  assert.equal((await health(second)).requestsToday, 3, 'after a normal stop'); check.sample()
  await look(second, 4, 5)
  const third = await second.crash()   // nothing is written on the way out
  check.after(() => third.close())
  assert.equal((await health(third)).requestsToday, 5, 'after a crash'); check.sample()
  await look(third, 6, 7, 8, 9)
  assert.equal(asked(third), 6, 'six in all, and not six more'); check.sample()
  const spent = await health(third)
  assert.deepEqual([spent.requestsToday, spent.state, spent.retryAt], [6, 'resting', Date.UTC(2026, 0, 16)]); check.sample()
  assert.equal(reasonOf(flightOf(third, idOf(8)).route), 'source-down', 'and the page can say so'); check.sample()
  await third.advance(Date.UTC(2026, 0, 16) - third.clock.now() - SEC)
  await look(third, 10)
  assert.equal(asked(third), 6, 'nor in the last second of the day'); check.sample()
  await third.advance(2 * MIN)         // a new day, and the error of the last question is forgotten
  await look(third, 10, 11)
  assert.deepEqual([asked(third), (await health(third)).requestsToday], [8, 2]); check.sample()
  const fourth = await third.restart()
  check.after(() => fourth.close())
  await look(fourth, 12, 13, 14, 15, 16)
  assert.equal(asked(fourth), 12, 'the new day has its own six'); check.sample()
})

acceptance('SRC-6', 'twenty minutes of a rush nobody looks at costs no lookup', { samples: 1, timeoutMs: 120_000 }, async (check) => {
  const lookups = routeSource({}, { url: URL_ASKED, limits })
  const app = await open(check, { sources: [scenarioSource(createScenario('rush', 11, PACK, { startMs: START }), { intervalMs: 10 * SEC }), lookups.source] })
  app.viewer()
  await app.advance(20 * MIN)
  assert.ok(app.flights().length > 50)
  assert.deepEqual([lookups.asked, asked(app)], [[], 0]); check.sample()
})
