import assert from 'node:assert/strict'
import type { Batch, Flight, ScheduleRow } from '@msp-live/model'
import { acceptance, createTestApp, testPack } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, LISTING, MIN, SEC, START, cites, feed, finalReport, listed, listing, orbitReport, parkedReport, reasonOf, recount } from '../fixtures/resolving.ts'

const pack = () => testPack('kmsp')
// Three aircraft that show the difference. DAL200 flies an approach while the listing has only a departure for its
// number, so role and counts change with the listing. DAL300 circles and is listed as an arrival. DAL100 is parked.
const ROWS: ScheduleRow[] = [
  listed({ direction: 'departure', flightNumber: 200, scheduledAt: START - 0.3 * HOUR, state: 'departed' }),
  listed({ direction: 'arrival', flightNumber: 300, scheduledAt: START + 0.2 * HOUR }),
  listed({ direction: 'departure', flightNumber: 100, scheduledAt: START + 0.5 * HOUR, state: 'boarding' }),
]
const FINAL_MS = 280 * SEC // from about 12 nm
const traffic = () => feed((now) => [
  finalReport('icao:a00200', now, Math.max(5 * SEC, FINAL_MS - (now - START)), pack(), { callsign: 'DAL200' }),
  orbitReport('icao:a00300', now, pack(), { callsign: 'DAL300' }),
  parkedReport('icao:a00100', now, pack(), { callsign: 'DAL100' }),
])
const byId = (app: TestApp): Record<string, Flight> => Object.fromEntries(app.flights().map((f) => [f.aircraftId, f]))
const IDS = ['icao:a00100', 'icao:a00200', 'icao:a00300']

// All of it or none of it: in one update, everything from the listing is there, or nothing is.
const usesListing = (app: TestApp): boolean => {
  const flights = app.flights()
  assert.equal(flights.length, 3)
  assert.deepEqual(app.state().counts, recount(flights), 'the counts and the flights disagree')
  const known = flights.map((f) => f.schedule.state === 'known')
  assert.equal(new Set(known).size, 1, 'the listing is used for some aircraft only')
  for (const flight of flights) {
    assert.equal(cites(flight, LISTING), known[0], `${flight.aircraftId}: a fact still names the listing, or none does`)
    assert.equal(flight.gate.state === 'known', known[0], `${flight.aircraftId}: gate`)
    assert.equal(flight.route.state === 'known' && flight.route.source === LISTING, known[0], `${flight.aircraftId}: route`)
  }
  return known[0]!
}
const used = (app: TestApp): void => {
  assert.equal(usesListing(app), true)
  const flights = byId(app)
  assert.deepEqual([flights['icao:a00200']!.role.value, flights['icao:a00300']!.role.value, flights['icao:a00100']!.role.value], ['departing', 'arriving', 'ground'])
  assert.deepEqual([flights['icao:a00200']!.role.source, flights['icao:a00300']!.role.source], [LISTING, LISTING])
  assert.deepEqual(app.state().counts, { arriving: 1, departing: 1, ground: 1, passing: 0, vehicle: 0 })
}
// `twin` is the same traffic on a server that never had a listing.
const fallenBack = (app: TestApp, twin: TestApp, reason: string): void => {
  assert.equal(usesListing(app), false)
  const flights = byId(app), plain = byId(twin)
  for (const id of IDS) {
    assert.equal(reasonOf(flights[id]!.schedule), reason, id)
    assert.equal(reasonOf(flights[id]!.gate), reason, id)
    assert.equal(flights[id]!.route.state, 'unknown', id)
    assert.deepEqual(flights[id]!.role, plain[id]!.role, id)
    assert.deepEqual(flights[id]!.conflicts, plain[id]!.conflicts, id)
  }
  assert.equal(flights['icao:a00200']!.role.value, 'arriving')
  assert.equal(flights['icao:a00200']!.role.source, 'engine')
  assert.equal(flights['icao:a00300']!.role.value, 'passing')
  assert.deepEqual(app.state().counts, { arriving: 1, departing: 0, ground: 1, passing: 1, vehicle: 0 })
  assert.deepEqual(app.state().counts, twin.state().counts)
}
const settled = 30 * SEC // the flight path is judged by then

acceptance('RES-4', 'a listing 14 minutes old is used, one 16 minutes old is not: stale', { samples: 6 }, async (check) => {
  const twin = await createTestApp({ pack: 'kmsp', sources: [traffic().source] })
  check.after(() => twin.close())
  await twin.advance(settled)
  // Its age counts from when it was read, not from when it reached us.
  for (const [age, good] of [[14 * MIN, true], [16 * MIN, false]] as const) {
    const app = await createTestApp({ pack: 'kmsp', sources: [traffic().source, listing((now) => ({ schedule: ROWS, readAt: now - age })).source] })
    check.after(() => app.close())
    assert.equal(usesListing(app), good)
    check.sample()
    await app.advance(settled)
    if (good) used(app)
    else fallenBack(app, twin, 'stale')
    check.sample()
    const listed = byId(app)['icao:a00100']!.schedule
    if (good) assert.equal(listed.state === 'known' && listed.asOf, app.clock.now() - age)
    check.sample()
  }
})

acceptance('RES-4', 'at 15 minutes everything that came from the listing goes in one update, and comes back with a new copy', { samples: 200 }, async (check) => {
  const app0 = START, readAt = app0 - 13 * MIN // so it is 15 minutes old two minutes from now
  let copy: Batch = { schedule: ROWS, readAt }
  const app = await createTestApp({ pack: 'kmsp', sources: [traffic().source, listing(() => copy).source] })
  const twin = await createTestApp({ pack: 'kmsp', sources: [traffic().source] })
  check.after(() => app.close())
  check.after(() => twin.close())
  await app.advance(settled)
  await twin.advance(settled)
  used(app)
  let endedAt: number | undefined
  for (let i = 0; i < 200; i++) { // 100 s in half seconds, so an update of only some of it is seen
    await app.advance(500)
    const good = usesListing(app)
    if (!good) endedAt ??= app.clock.now()
    if (endedAt !== undefined) assert.equal(good, false, 'an expired copy came back')
    check.sample()
  }
  assert.ok(endedAt !== undefined, 'the copy never expired')
  assert.ok(endedAt > readAt + 15 * MIN && endedAt <= readAt + 15 * MIN + 2 * SEC, `expired at ${(endedAt - readAt) / MIN} min`)
  await twin.advance(100 * SEC)
  fallenBack(app, twin, 'stale')
  copy = { schedule: ROWS, readAt: app.clock.now() }
  await app.advance(2 * SEC)
  used(app)
})

acceptance('RES-4', 'a source that fails after a good copy: the copy is used until it is stale', { samples: 3 }, async (check) => {
  const board = listing(() => ({ schedule: ROWS }))
  const still = () => feed((now) => [parkedReport('icao:a00100', now, pack(), { callsign: 'DAL100' })])
  const app = await createTestApp({ pack: 'kmsp', sources: [still().source, board.source] })
  check.after(() => app.close())
  await app.advance(2 * SEC)
  board.fail = new Error('the airport page is down')
  const reason = (): string => { const flights = app.flights(); assert.equal(flights.length, 1); return reasonOf(flights[0]!.gate) }
  await app.advance(14 * MIN)
  assert.ok(board.polls.length > 3, 'it was not tried again')
  assert.equal(reason(), 'known')
  check.sample()
  await app.advance(2 * MIN)
  assert.equal(reason(), 'stale')
  assert.equal(cites(app.flights()[0]!, LISTING), false)
  check.sample()
  board.fail = undefined
  await app.advance(6 * MIN) // longer than the longest wait between attempts
  assert.equal(reason(), 'known')
  check.sample()
})

acceptance('RES-4', 'down from the start, not yet answered, switched off, and none at all', { samples: 6 }, async (check) => {
  const twin = await createTestApp({ pack: 'kmsp', sources: [traffic().source] })
  check.after(() => twin.close())
  await twin.advance(settled)
  fallenBack(twin, twin, 'source-off')
  check.sample()

  const down = listing(() => ({ schedule: ROWS }))
  down.fail = new Error('no page')
  const failing = await createTestApp({ pack: 'kmsp', sources: [traffic().source, down.source] })
  check.after(() => failing.close())
  await failing.advance(settled)
  fallenBack(failing, twin, 'source-down')
  check.sample()

  const off = listing(() => ({ schedule: ROWS }))
  const disabled = await createTestApp({ pack: 'kmsp', sources: [traffic().source, off.source], settings: { sources: { [LISTING]: { enabled: false } } } })
  check.after(() => disabled.close())
  await disabled.advance(settled)
  fallenBack(disabled, twin, 'source-off')
  assert.equal(off.polls.length, 0)
  check.sample()

  // Asked, no answer yet: pending. After its time-out it is down.
  const slow = listing(() => new Promise<Batch>(() => {}), { limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 45 * SEC } })
  const waiting = await createTestApp({ pack: 'kmsp', sources: [traffic().source, slow.source] })
  check.after(() => waiting.close())
  await waiting.advance(settled)
  fallenBack(waiting, twin, 'pending')
  check.sample()
  await waiting.advance(20 * SEC)
  await twin.advance(20 * SEC)
  fallenBack(waiting, twin, 'source-down')
  check.sample()

  // An empty listing is an answer: nothing found.
  const empty = await createTestApp({ pack: 'kmsp', sources: [traffic().source, listing(() => ({ schedule: [] })).source] })
  check.after(() => empty.close())
  await empty.advance(settled + 20 * SEC)
  fallenBack(empty, twin, 'not-found')
  check.sample()
})

acceptance('RES-4', 'a row that is withdrawn or becomes ambiguous takes role, route, gate, conflicts and counts with it', { samples: 40 }, async (check) => {
  // SkyWest: a second believable row of another airline can make its own row doubtful.
  const leaving = (code: string): ScheduleRow => listed({ rowId: code, airlineCode: code, direction: 'departure', flightNumber: 200, scheduledAt: START, state: 'departed' })
  let rows = [leaving('DL')]
  const approach = () => feed((now) => [finalReport('icao:a00200', now, FINAL_MS - (now - START), pack(), { callsign: 'SKW200' })])
  const app = await createTestApp({ pack: 'kmsp', sources: [approach().source, listing(() => ({ schedule: rows })).source] })
  check.after(() => app.close())
  await app.advance(settled)
  const flight = (): Flight => { const flights = app.flights(); assert.equal(flights.length, 1); return flights[0]! }
  for (const [next, reason] of [[[leaving('DL')], 'known'], [[], 'not-found'], [[leaving('DL')], 'known'], [[leaving('DL'), leaving('UA')], 'ambiguous'], [[leaving('UA')], 'known']] as [ScheduleRow[], string][]) {
    rows = next
    for (let i = 0; i < 8; i++) {
      await app.advance(250)
      const it = flight(), good = it.schedule.state === 'known'
      assert.deepEqual([it.gate.state === 'known', it.route.state === 'known', it.role.source === LISTING], [good, good, good])
      assert.equal(it.role.value, good ? 'departing' : 'arriving')
      assert.deepEqual(it.conflicts.map((c) => c.code), good ? ['path-against-schedule'] : [])
      assert.deepEqual(app.state().counts, { arriving: good ? 0 : 1, departing: good ? 1 : 0, ground: 0, passing: 0, vehicle: 0 })
      check.sample()
    }
    assert.deepEqual([reasonOf(flight().schedule), reasonOf(flight().gate)], [reason, reason])
  }
})
