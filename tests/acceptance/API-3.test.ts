// API-3: "A rush with sample schedule, route and weather plugins. Every fact has source, basis and age; every UnknownReason
// occurs at least once across the suite." The suite's reasons are gathered here, in one part, each in the case that
// SPEC.md sections 6 and 7 and the table "Agreements" in docs/ARCHITECTURE.md give it to.
import assert from 'node:assert/strict'
import { airlineOf } from '@msp-live/engine'
import { decodeHistoryFrame } from '@msp-live/model'
import type { AirportInfoReply, Fact, Flight, FlightDetail, FlightsReply, HistoryRange, Ms, Resolved, RouteInfo, ScheduleRow, SourcesReply, UnknownReason } from '@msp-live/model'
import simulator, { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, bulletinSource, createFakeFetch, createTestApp, routeSource, scenarioSource, testPack, weatherSource } from '../harness/index.ts'
import type { Check, TestApp, TestAppOptions } from '../harness/index.ts'
import { FEED, HOUR, LISTING, MIN, SEC, START, feed, listed, listing, orbitReport, parkedReport, reasonOf } from '../fixtures/resolving.ts'

const PACK = testPack('testfield')
const open = async (check: Check, options: TestAppOptions): Promise<TestApp> => {
  const app = await createTestApp(options)
  check.after(() => app.close())
  return app
}

const NAMES = ['callsign', 'registration', 'typeCode', 'category', 'squawk', 'description', 'operator'] as const
const FACTS = ['runway', 'route', 'schedule', 'gate'] as const
// Written out again, so that a reason added to the contract without a test is noticed: the type refuses a missing key.
const REASONS: Record<UnknownReason, true> = {
  pending: true, 'not-found': true, 'no-callsign': true, 'not-applicable': true, ambiguous: true, stale: true, 'source-down': true, 'source-off': true, historical: true, simulated: true,
}

interface Known { now: Ms; since: Ms; sources: string[] } // `sources`: the ids that exist; 'engine' besides
// Gives the number of facts looked at.
function checkFacts(flight: Flight, { now, since, sources }: Known): number {
  let facts = 0
  const fact = (value: unknown, where: string): Fact<unknown> => {
    const what = `${flight.aircraftId} ${where}`, f = value as Fact<unknown>
    assert.ok(typeof f === 'object' && f !== null, `${what} is not a fact: ${JSON.stringify(value)}`)
    assert.ok(f.value !== undefined && f.value !== null && f.value !== '', `${what} has no value`)
    assert.ok(f.source === 'engine' || sources.includes(f.source), `${what} comes from "${f.source}"`)
    assert.ok(['observed', 'reported', 'inferred'].includes(f.basis), `${what} has the basis "${f.basis}"`)
    assert.ok(typeof f.asOf === 'number' && f.asOf <= now && f.asOf >= since, `${what} is of ${f.asOf}, now is ${now}`)
    facts++
    return f
  }
  for (const name of NAMES) if (name in flight) assert.deepEqual([fact(flight[name], name).basis, flight[name]!.source === 'engine'], ['reported', false], name)
  const role = fact(flight.role, 'role') as Flight['role'], phase = fact(flight.phase, 'phase') as Flight['phase']
  assert.equal(phase.source, 'engine')
  assert.equal(phase.basis, phase.value === 'uncertain' ? 'inferred' : 'observed')
  if (role.value === 'ground' || role.value === 'vehicle' || flight.landedHere || flight.liftedOffHere) assert.equal(role.basis, 'observed', `${flight.aircraftId} was seen to be ${role.value}`)
  else if (role.source !== 'engine') assert.equal(role.basis, 'reported', 'a role from the listing')
  else if (phase.value !== 'takeoff-roll') assert.equal(role.basis, 'inferred', `${flight.aircraftId}: ${role.value} is a conclusion`)
  for (const name of FACTS) {
    const about: Resolved<unknown> = flight[name], what = `${flight.aircraftId} ${name}`
    if (about.state === 'known') {
      const { source, basis } = fact(about, name)
      if (name === 'runway') assert.deepEqual([source, basis], ['engine', flight.runway.state === 'known' && flight.runway.value.relation === 'likely' ? 'inferred' : 'observed'], what)
      else if (name !== 'route') assert.deepEqual([source, basis], [LISTING, 'reported'], what)
      else assert.equal(basis === 'reported', source !== 'engine', what)
    } else {
      assert.equal(about.state, 'unknown', what)
      assert.ok(REASONS[about.reason], `${what}: ${about.reason}`)
      assert.ok(!('value' in about), `${what} is unknown and has a value`)
      for (const candidate of about.candidates ?? []) fact(candidate, `${name} candidate`)
    }
  }
  const { position } = flight
  assert.ok(sources.includes(position.source), `${flight.aircraftId}: a position from "${position.source}"`)
  assert.ok(position.observedAt <= position.receivedAt && position.receivedAt <= now && position.movedAt <= position.observedAt, `${flight.aircraftId}: the age of the position`)
  for (const conflict of flight.conflicts) assert.ok(conflict.sources.length > 0 && conflict.sources.every((id) => id === 'engine' || sources.includes(id)), `${flight.aircraftId}: a conflict between nobody`)
  return facts
}

// Rows and routes made from the traffic's own callsigns, so that they fit it. DAL numbers are listed under DL.
const CODES: Record<string, string> = { DAL: 'DL', UAL: 'UA', AAL: 'AA', ASA: 'AS', SWA: 'WN' }

acceptance('API-3', 'a rush: each fact says where it comes from, how it is known and since when', { samples: 15_000, timeoutMs: 120_000 }, async (check) => {
  const traffic = createScenario('rush', 11, PACK, { startMs: START }), first = createScenario('rush', 11, PACK, { startMs: START }).batch(START).positions!
  const rows: ScheduleRow[] = [], routes: Record<string, RouteInfo> = {}
  first.forEach(({ callsign = '', ground }, i) => {
    const [, prefix, number] = /^([A-Z]{3})(\d+)$/.exec(callsign) ?? [], code = prefix && CODES[prefix]
    if (code && i % 2 === 0) rows.push(listed({ rowId: callsign, direction: ground === 'ground' ? 'departure' : 'arrival', airlineCode: code, flightNumber: Number(number), scheduledAt: START + 0.4 * HOUR, gate: `S${i}` }))
    if (i % 3 !== 0) routes[callsign] = { callsign, airline: 'Sample Air', origin: { iata: 'BBB' }, destination: { iata: PACK.iata! } }
  })
  const { source: lookups } = routeSource(routes)
  const app = await open(check, { sources: [scenarioSource(traffic, { id: 'traffic' }), listing(() => ({ schedule: rows }), { intervalMs: 30 * SEC, idleIntervalMs: 30 * SEC }).source,
    weatherSource(() => ({ observedAt: START - 5 * MIN, qnhHpa: 1003.4 })).source, lookups] })
  const viewer = app.viewer()
  const known = { since: START - MIN, sources: ['traffic', LISTING, 'routes'] }
  const established = new Map<string, string>(), byGate = new Map(rows.map((row) => [row.rowId, row]))
  let gates = 0, routed = 0, overruled = 0
  for (let second = 0; second <= 120; second += 4) {
    if (second > 0) await app.advance(4 * SEC)
    const { flights, counts, runwaysInUse } = (await app.get<FlightsReply>('/api/v1/flights')).body, now = app.clock.now()
    assert.ok(flights.length >= 90, `${flights.length} aircraft`)
    assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), flights.length)
    for (const use of runwaysInUse) assert.ok(use.basis === 'inferred' && use.lastEvidenceAt <= now && use.lastEvidenceAt >= START - MIN && PACK.runwayEnds.some((end) => end.name === use.name), JSON.stringify(use))
    for (const flight of flights) {
      check.sample(checkFacts(flight, { ...known, now }))
      // The age is that of the value: it moves only when the value does.
      for (const name of NAMES) {
        const fact = flight[name], key = `${flight.aircraftId} ${name}`
        if (!fact) continue
        const said = JSON.stringify(fact), before = established.get(key)
        if (before !== undefined && (JSON.parse(before) as Fact<string>).value === fact.value) assert.equal(said, before, `${key} was established once`)
        established.set(key, said)
      }
      // What the listing and the route database said is passed on as they said it.
      if (flight.schedule.state === 'known') {
        const { row } = flight.schedule.value
        assert.deepEqual(row, byGate.get(row.rowId))
        // By number: a partner airline flies under the same ticket code, so SKW7393 may match the row of DAL7393.
        assert.ok(flight.callsign?.value.endsWith(String(row.flightNumber)), `${flight.callsign?.value} has the row of ${row.rowId}`)
        assert.ok(flight.gate.state === 'known' && flight.gate.value === row.gate)
        assert.ok(now - flight.schedule.asOf <= 30 * SEC, 'as old as the last reading of the listing')
        gates++
      }
      if (flight.route.state === 'known' && flight.route.source === 'routes') { assert.ok(routes[flight.callsign!.value], 'a route nobody gave'); routed++ }
      // A route that what the aircraft does proves wrong is the engine's conclusion, not the database's word.
      if (flight.route.state === 'known' && flight.route.value.shows !== 'route') { assert.deepEqual([flight.route.source, flight.route.basis], ['engine', 'inferred'], `${flight.aircraftId} route`); overruled++ }
    }
    // Someone looks at a few of them, and at those that have just left: their routes all end here, which is wrong.
    for (const { aircraftId } of [...flights.slice(second % 60, second % 60 + 3), ...flights.filter((f) => f.liftedOffHere)]) {
      const { status, body } = await app.get<FlightDetail>(`/api/v1/flights/${encodeURIComponent(aircraftId)}`)
      assert.equal(status, 200)
      assert.ok(body.track.length >= 1 && body.track.every((p) => p.t <= now))
    }
  }
  // The same for what the engine concludes, message by message: between two looks a phase may go and come back.
  const concluded = new Map<string, Fact<unknown>>()
  let again = 0
  for (const message of viewer.messages) {
    for (const flight of message.type === 'snapshot' ? message.flights : message.type === 'delta' ? message.upsert : []) {
      for (const name of ['role', 'phase', 'runway'] as const) {
        const about = flight[name], key = `${flight.aircraftId} ${name}`, before = concluded.get(key)
        if (('state' in about && about.state === 'unknown') || !('source' in about) || about.source !== 'engine') { concluded.delete(key); continue }
        const { value, basis, source, asOf } = about
        if (before && JSON.stringify([before.value, before.basis]) === JSON.stringify([value, basis])) { assert.equal(asOf, before.asOf, `${key} was established once`); again++ }
        concluded.set(key, { value, basis, source, asOf })
      }
    }
  }
  assert.ok(again >= 1000, `${again} facts seen again`)
  assert.ok(gates >= 300 && routed >= 30 && overruled >= 5, `${gates} gates, ${routed} routes and ${overruled} routes proved wrong seen`)
  const { flights } = (await app.get<FlightsReply>('/api/v1/flights')).body
  const low = flights.filter((f) => f.position.altBaroFt !== undefined && f.position.ground === 'air' && f.position.altBaroFt < 18_000)
  assert.ok(low.length >= 10 && low.every((f) => f.position.altCorrectedFt !== undefined), 'the weather reached the heights')
  const { weather } = (await app.get<AirportInfoReply>('/api/v1/airport/info')).body
  assert.ok(weather.state === 'known')
  assert.deepEqual([weather.value, weather.source, weather.basis], [{ observedAt: START - 5 * MIN, qnhHpa: 1003.4 }, 'weather', 'reported'])
  assert.ok(weather.asOf <= app.clock.now() && weather.asOf >= START - 5 * MIN)
  for (const source of (await app.get<SourcesReply>('/api/v1/sources')).body.sources) {
    assert.deepEqual([source.state, source.lastOkAt! <= app.clock.now() && app.clock.now() - source.lastOkAt! <= 3 * MIN], ['ok', true], `the age of ${source.id}`)
  }
})

acceptance('API-3', 'every reason for not knowing, each where it belongs', { samples: 25, timeoutMs: 60_000 }, async (check) => {
  assert.equal(airlineOf('DAL100') !== undefined, true, 'DAL is an airline the engine knows') // or all below would be "not-found"
  const met = new Set<UnknownReason>()
  const is = (fact: Resolved<unknown>, reason: UnknownReason, what: string): void => {
    assert.equal(reasonOf(fact), reason, what)
    assert.ok(!('value' in fact), what)
    met.add(reason); check.sample()
  }
  const traffic = (now: Ms) => [
    parkedReport('icao:a00100', now, PACK, { callsign: 'DAL100' }), parkedReport('icao:a00101', now, PACK),
    orbitReport('icao:a00200', now, PACK, { callsign: 'DAL200' }), orbitReport('icao:a00300', now + 60_000, PACK, { callsign: 'TST300', observedAt: now }),
  ]
  const row = (direction: 'arrival' | 'departure', gate: string, state: ScheduleRow['state']) => listed({ direction, flightNumber: 100, scheduledAt: START, gate, state })
  const both = listing((now) => ({ readAt: now, schedule: [row('arrival', 'A1', 'landed'), row('departure', 'B2', 'boarding')] }))
  const { source: lookups } = routeSource({ DAL200: { callsign: 'DAL200', origin: { iata: 'BBB' }, destination: { iata: 'CCC' } } })
  const app = await open(check, { sources: [feed(traffic).source, both.source, lookups] })
  const flight = (from: TestApp, id: string): Flight => {
    const found = from.flights().find((f) => f.aircraftId === id)
    assert.ok(found, `${id} is there`)
    return found
  }
  const allFacts = (from: TestApp): void => { for (const f of from.flights()) checkFacts(f, { now: from.clock.now(), since: START - MIN, sources: [FEED, LISTING, 'routes', 'simulator'] }) }
  await app.advance(3 * SEC)
  allFacts(app)
  // Nobody has asked for a route yet, so nobody knows whether there is one.
  is(flight(app, 'icao:a00200').route, 'pending', 'a route not asked for')
  is(flight(app, 'icao:a00200').schedule, 'not-found', 'not in the listing')
  is(flight(app, 'icao:a00200').gate, 'not-found', 'so no gate')
  is(flight(app, 'icao:a00101').route, 'no-callsign', 'nothing to look up')
  is(flight(app, 'icao:a00101').schedule, 'no-callsign', 'nothing to match')
  is(flight(app, 'icao:a00101').gate, 'no-callsign', 'so no gate')
  is(flight(app, 'icao:a00100').schedule, 'ambiguous', 'listed both ways')
  is(flight(app, 'icao:a00100').gate, 'ambiguous', 'two gates')
  const { gate, schedule } = flight(app, 'icao:a00100')
  assert.ok(gate.state === 'unknown' && schedule.state === 'unknown')
  assert.deepEqual([gate.candidates?.map((c) => c.value).sort(), schedule.candidates?.length], [['A1', 'B2'], 2], 'a reader can see both')
  is(flight(app, 'icao:a00200').runway, 'not-applicable', 'level, 15 nm out')

  for (const id of ['icao:a00200', 'icao:a00300']) await app.get(`/api/v1/flights/${encodeURIComponent(id)}`)
  await app.advance(2 * SEC)
  assert.equal(flight(app, 'icao:a00200').route.state, 'known')
  is(flight(app, 'icao:a00300').route, 'not-found', 'the database does not know it')

  // Recorded traffic: whatever was known then, today's listing and lookups say nothing about it.
  const { body } = await app.get<HistoryRange>(`/api/v1/history?from=${START}&to=${app.clock.now()}`)
  const replayed = decodeHistoryFrame(body, 0).flights
  assert.ok(replayed.length >= 3)
  for (const name of ['route', 'schedule', 'gate'] as const) is(replayed.find((f) => f.aircraftId === 'icao:a00100')![name], 'historical', `${name} in a replay`)

  // The listing stops answering: its last copy serves for 15 minutes.
  both.fail = new Error('made to fail')
  await app.advance(16 * MIN)
  is(flight(app, 'icao:a00100').schedule, 'stale', 'a listing 16 min old')
  is(flight(app, 'icao:a00100').gate, 'stale', 'and its gate')

  const never = listing(() => ({ schedule: [] })), deaf = routeSource({}, { url: 'https://routes.example/ask' })
  never.fail = new Error('made to fail')
  const down = await open(check, { sources: [feed(traffic).source, never.source, deaf.source], fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, { status: 503 }); return web } })
  await down.get(`/api/v1/flights/${encodeURIComponent('icao:a00200')}`)
  await down.advance(3 * SEC)
  is(flight(down, 'icao:a00200').schedule, 'source-down', 'a listing never read')
  is(flight(down, 'icao:a00200').gate, 'source-down', 'and its gate')
  is(flight(down, 'icao:a00200').route, 'source-down', 'a route database that does not answer')

  const off = await open(check, { sources: [feed(traffic).source] })
  for (const name of ['route', 'schedule', 'gate'] as const) is(flight(off, 'icao:a00200')[name], 'source-off', `${name} without a source`)
  const info = (await off.get<AirportInfoReply>('/api/v1/airport/info')).body
  is(info.weather, 'source-off', 'no weather source')

  // Made-up callsigns are given no route, gate or row, though the sources for them are there.
  const made = await open(check, { sources: [simulator, listing(() => ({ schedule: [] })).source, routeSource({}).source], settings: { sources: { simulator: { enabled: true, scenario: 'arrival' } } } })
  await made.advance(3 * SEC)
  allFacts(made)
  const [only] = made.flights()
  assert.ok(only)
  for (const name of ['route', 'schedule', 'gate'] as const) is(only[name], 'simulated', `${name} of made-up traffic`)

  assert.deepEqual([...met].sort(), Object.keys(REASONS).sort(), 'every reason was met')
})

acceptance('API-3', 'weather and broadcasts carry their source and age too, and go when they are old', { samples: 5 }, async (check) => {
  const bulletin = { channel: 'combined' as const, code: 'K', issuedAt: START - 80 * MIN, updatedAt: START - 80 * MIN, text: 'SAMPLE INFORMATION KILO' }
  const weather = weatherSource(() => ({ observedAt: START, qnhHpa: 1003.4 })), broadcast = bulletinSource(() => [bulletin])
  const app = await open(check, { sources: [weather.source, broadcast.source] })
  const info = async (): Promise<AirportInfoReply> => (await app.get<AirportInfoReply>('/api/v1/airport/info')).body
  const early = await info()
  assert.equal(early.bulletinsState, 'ok')
  assert.deepEqual(early.bulletins.map(({ asOf, ...rest }) => [rest, asOf <= START && asOf >= bulletin.issuedAt]), [[{ value: bulletin, basis: 'reported', source: 'bulletins' }, true]]); check.sample()
  assert.ok(early.weather.state === 'known' && early.weather.source === 'weather' && early.weather.basis === 'reported'); check.sample()
  await app.advance(11 * MIN)          // the broadcast is now 91 min old
  const later = await info()
  assert.deepEqual([later.bulletins, later.bulletinsState, later.weather.state], [[], 'none-current', 'known'])
  assert.deepEqual(later.weather, early.weather, 'the same report read again is not a newer one'); check.sample()
  await app.advance(78 * MIN)
  assert.equal((await info()).weather.state, 'known', '89 min old'); check.sample()
  await app.advance(2 * MIN)
  const old = (await info()).weather
  assert.deepEqual([old.state, reasonOf(old)], ['unknown', 'stale'], '91 min old'); check.sample()
})
