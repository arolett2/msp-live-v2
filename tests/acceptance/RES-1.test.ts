import assert from 'node:assert/strict'
import { isBehind, resolveFlight } from '@msp-live/engine'
import { estimateWords, movementWords, phaseWords, roleWords, routeWords, runwayWords, scheduleWords } from '@msp-live/model'
import type { Flight, Phase, PositionReport, RunwayFact, ScheduleRow } from '@msp-live/model'
import { acceptance, createTestApp, testPack } from '../harness/index.ts'
import { HOUR, LISTING, MIN, NM, accepted, engineSays, feed, listed, listing, listingClaim, move, named, question, recount, seen } from '../fixtures/resolving.ts'

// The case in spec/contracts.examples.ts (airborneWhileBoarding): climbing away while the listing still says Boarding.
const T = Date.parse('2026-12-12T16:13:13.503Z'), READ = Date.parse('2026-12-12T16:11:25.812Z')
const AT_T = { lat: 44.95, lon: -93.4 }
const boarding: ScheduleRow = {
  rowId: 'd-DL5282', direction: 'departure', airlineCode: 'DL', flightNumber: 5282, place: { iata: 'ORD', city: 'Chicago' },
  scheduledAt: Date.parse('2026-12-12T16:00:00Z'), gate: 'T1A14', statusText: 'Boarding', state: 'boarding',
}
// The same number comes back in the evening. It is on the listing too, and must not confuse anything. Invented.
const evening = listed({ direction: 'arrival', flightNumber: 5282, scheduledAt: T + 5 * HOUR, gate: 'T1B7', place: { iata: 'ORD', city: 'Chicago' } })
const climbing = (now: number): PositionReport => ({
  aircraftId: 'icao:a38237', observedAt: now, ...move(AT_T, 300, (259 * 0.514444 * (now - T)) / 1000), ground: 'air',
  altBaroFt: Math.round(9400 + (3421 * (now - T)) / MIN), baroRateFpm: 3421, groundSpeedKt: 259, trackDeg: 300, method: 'adsb', callsign: 'EDV5282', category: 'A3', typeCode: 'CRJ9',
})

acceptance('RES-1', 'EDV5282 climbs away while the listing says Boarding: departing, to ORD, gate T1A14, not yet updated', { samples: 14 }, async (check) => {
  const app = await createTestApp({
    pack: 'kmsp', startMs: T - 20_000,
    sources: [feed((now) => [climbing(now)]).source, listing(() => ({ schedule: [evening, boarding], readAt: READ })).source],
  })
  check.after(() => app.close())
  // At every report of the run, not only at the end.
  for (let t = T - 20_000; t <= T; t += 2000) {
    if (t > T - 20_000) await app.advance(2000)
    const flights = app.flights()
    assert.equal(flights.length, 1)
    const flight = flights[0]!
    assert.equal(flight.phase.value, 'climbing')
    assert.equal(flight.role.value, 'departing')
    assert.equal(flight.gate.state === 'known' && flight.gate.value, 'T1A14')
    check.sample()
  }
  const flight = app.flights()[0]!
  assert.equal(flight.position.observedAt, T)
  assert.equal(flight.position.altBaroFt, 9400)
  assert.deepEqual(flight.role, { value: 'departing', basis: 'reported', source: LISTING, asOf: READ })
  assert.equal(flight.phase.basis, 'observed')
  assert.equal(flight.phase.source, 'engine')
  check.sample()

  assert.ok(flight.schedule.state === 'known')
  assert.deepEqual(flight.schedule.value, { row: boarding, matchedBy: 'only', behind: true })
  assert.deepEqual([flight.schedule.basis, flight.schedule.source, flight.schedule.asOf], ['reported', LISTING, READ])
  assert.deepEqual(flight.gate, { state: 'known', value: 'T1A14', basis: 'reported', source: LISTING, asOf: READ })
  assert.ok(flight.route.state === 'known')
  assert.deepEqual([flight.route.basis, flight.route.source, flight.route.asOf], ['reported', LISTING, READ])
  assert.equal(flight.route.value.shows, 'route')
  assert.equal(flight.route.value.origin?.iata, 'MSP')
  assert.equal(flight.route.value.destination?.iata, 'ORD')
  assert.equal(flight.route.value.destination?.city, 'Chicago')
  assert.equal(flight.route.value.note, 'scheduled')
  check.sample()

  // A listing that is merely late is said once, on its own line. It is not a conflict (old flight.offline.mjs).
  assert.deepEqual(flight.conflicts, [])
  assert.equal(flight.runway.state, 'unknown')
  assert.equal(flight.takeoff, undefined) // absent beyond 6 nm; it is 8.5 nm out
  assert.deepEqual(app.state().counts, { arriving: 0, departing: 1, ground: 0, passing: 0, vehicle: 0 })
  assert.deepEqual(app.state().counts, recount(app.flights()))
  // The wording in packages/model/src/wording.ts and old flight.js:119-120. The listing was read 108 s before.
  assert.equal(scheduleWords(flight, T), 'Boarding · gate T1A14 · read 2 min ago · not yet updated')
  assert.equal(phaseWords(flight), 'Airborne · climbing')
  assert.equal(routeWords(flight, testPack('kmsp')).text, 'MSP → ORD')
  check.sample()
})

acceptance('RES-1', '"not yet updated" only when the aircraft is plainly past what the listing says', { samples: 33 }, (check) => {
  const row = (direction: ScheduleRow['direction'], state: ScheduleRow['state']) => listed({ direction, state, flightNumber: 100, scheduledAt: T })
  // Old flight.js:118. A departure lags when the aircraft flies and the row does not say it left; an arrival when it
  // has landed here, is on the ground, and the row does not say it is in.
  for (const phase of ['climbing', 'descending', 'level'] as Phase[]) {
    for (const state of ['scheduled', 'boarding', 'unknown'] as const) {
      assert.equal(isBehind(row('departure', state), { phase: seen(phase, T), landedHere: false }, false), true, `${phase}, departure ${state}`)
      check.sample()
    }
    assert.equal(isBehind(row('departure', 'departed'), { phase: seen(phase, T), landedHere: false }, false), false, `${phase}, departed`)
    assert.equal(isBehind(row('arrival', 'scheduled'), { phase: seen(phase, T), landedHere: false }, false), false, `${phase}, arrival not here yet`)
    check.sample(2)
  }
  // The feeds clear the ground flag long before the wheels leave: a roll is not yet a flight.
  for (const phase of ['takeoff-roll', 'uncertain'] as Phase[]) {
    assert.equal(isBehind(row('departure', 'boarding'), { phase: seen(phase, T), landedHere: false }, false), false, phase)
    check.sample()
  }
  for (const phase of ['taxiing', 'stopped', 'on-runway'] as Phase[]) {
    assert.equal(isBehind(row('departure', 'boarding'), { phase: seen(phase, T), landedHere: false }, true), false, `${phase}, still here`)
    assert.equal(isBehind(row('arrival', 'scheduled'), { phase: seen(phase, T), landedHere: true }, true), true, `${phase}, landed`)
    assert.equal(isBehind(row('arrival', 'scheduled'), { phase: seen(phase, T), landedHere: false }, true), false, `${phase}, landing not seen`)
    assert.equal(isBehind(row('arrival', 'landed'), { phase: seen(phase, T), landedHere: true }, true), false, `${phase}, listed as landed`)
    assert.equal(isBehind(row('arrival', 'at-gate'), { phase: seen(phase, T), landedHere: true }, true), false, `${phase}, listed at the gate`)
    check.sample(5)
  }
  // The same through the resolver, with its words: rolling out while the listing says On Time (flight.offline.mjs).
  const pack = testPack('kmsp')
  const landed = resolveFlight(question(pack, T, {
    identity: named('DAL100', T), position: accepted(T, move(pack.center, 0, 0.8 * NM), { ground: 'ground', groundSpeedKt: 95 }),
    status: engineSays('ground', 'on-runway', T, { landedHere: true, runway: { state: 'known', ...seen<RunwayFact>({ name: '12L', relation: 'landed' }, T) } }),
    schedule: listingClaim([listed({ direction: 'arrival', flightNumber: 100, scheduledAt: T + 0.1 * HOUR, place: { iata: 'BOS' }, gate: 'T1G20' })], T - MIN),
  }))
  assert.ok(landed.schedule.state === 'known')
  assert.deepEqual([landed.schedule.value.behind, landed.schedule.value.matchedBy, landed.role.value], [true, 'track', 'ground'])
  assert.equal(scheduleWords(landed, T), 'On Time · gate T1G20 · read 60 s ago · not yet updated')
  assert.equal(phaseWords(landed), 'On runway 12L · rolling out')
  assert.equal(routeWords(landed, pack).text, 'BOS → MSP')
  assert.equal(runwayWords(landed.runway), 'Rwy 12L')
  check.sample()
})

acceptance('RES-1', 'role: vehicle, then a take-off roll, then the ground, then the listing, then the flight path', { samples: 11 }, (check) => {
  const pack = testPack('kmsp')
  const leaves = listed({ direction: 'departure', flightNumber: 200, scheduledAt: T - 0.3 * HOUR, state: 'departed', statusText: 'Departed', place: { iata: 'MEX' } })
  const comes = listed({ direction: 'arrival', flightNumber: 200, scheduledAt: T + 0.3 * HOUR })
  const resolve = (more: Parameters<typeof question>[2]): Flight => resolveFlight(question(pack, T, { identity: named('DAL200', T), schedule: listingClaim([leaves], T - MIN), ...more }))
  const onField = accepted(T, move(pack.center, 40, 900), { ground: 'ground', groundSpeedKt: 12 })

  const vehicle = resolve({ kind: 'vehicle', position: onField, status: engineSays('vehicle', 'vehicle', T) })
  assert.deepEqual([vehicle.role.value, vehicle.schedule.state, vehicle.gate.state, vehicle.route.state], ['vehicle', 'unknown', 'unknown', 'unknown'])
  assert.equal(scheduleWords(vehicle, T), '')
  assert.equal(phaseWords(vehicle), 'Ground vehicle')
  check.sample()

  // Accelerating along a runway is a departure even while the listing has only the inbound flight.
  const roll = engineSays('departing', 'takeoff-roll', T, { role: seen('departing', T), runway: { state: 'known', ...seen<RunwayFact>({ name: '17', relation: 'rolling' }, T) }, takeoff: { phase: 'roll', runway: '17', why: 'accelerating' } })
  const rolling = resolve({ schedule: listingClaim([comes], T - MIN), status: roll, position: accepted(T, move(pack.center, 225, 900), { altBaroFt: 975, groundSpeedKt: 119 }) })
  assert.deepEqual([rolling.role.value, rolling.role.basis], ['departing', 'observed'])
  assert.equal(phaseWords(rolling), 'Take-off roll · Rwy 17 · 119 kt')
  assert.equal(runwayWords(rolling.runway), 'Rwy 17')
  check.sample()

  const taxiing = resolve({ position: onField, status: engineSays('ground', 'taxiing', T), schedule: listingClaim([{ ...leaves, state: 'boarding' }], T - MIN) })
  assert.deepEqual(taxiing.role, seen('ground', T))
  assert.equal(taxiing.gate.state, 'known')
  check.sample()

  // The path looks like an arrival, the listing has a departure: the listing is used and the conflict stated.
  const against = resolve({ status: engineSays('arriving', 'descending', T) })
  assert.deepEqual([against.role.value, against.role.basis, against.role.source], ['departing', 'reported', LISTING])
  assert.deepEqual(against.conflicts.map((c) => c.code), ['path-against-schedule'])
  assert.ok(against.conflicts[0]!.sources.includes(LISTING))
  check.sample()
  const theOtherWay = resolve({ status: engineSays('departing', 'climbing', T), schedule: listingClaim([comes], T - MIN) })
  assert.deepEqual([theOtherWay.role.value, theOtherWay.conflicts.map((c) => c.code)], ['arriving', ['path-against-schedule']])
  check.sample()
  // 'passing' is not a claim about MSP, so the listing contradicts nothing.
  const unsure = resolve({})
  assert.deepEqual([unsure.role.value, unsure.conflicts], ['departing', []])
  check.sample()
  const agreed = resolve({ status: engineSays('departing', 'climbing', T) })
  assert.deepEqual([agreed.role.value, agreed.conflicts], ['departing', []])
  check.sample()

  // Seen lifting off: the direction is observed, whatever the classifier thinks.
  const lifted = resolve({ status: engineSays('passing', 'climbing', T, { liftedOffHere: true }) })
  assert.ok(lifted.schedule.state === 'known')
  assert.deepEqual([lifted.role.value, lifted.role.basis, lifted.schedule.value.matchedBy, lifted.conflicts], ['departing', 'observed', 'track', []])
  check.sample()

  // Seen lifting off, that settles it: a path that looks like an approach again is no conflict (old flight.js:80).
  const circuit = resolve({ status: engineSays('arriving', 'level', T, { liftedOffHere: true }) })
  assert.deepEqual([circuit.role.value, circuit.role.basis, circuit.conflicts], ['departing', 'observed', []])
  check.sample()

  const alone = resolve({ schedule: { state: 'source-off' }, status: engineSays('arriving', 'descending', T) })
  assert.deepEqual(alone.role, seen('arriving', T, 'inferred'))
  check.sample()

  // A simulated flight gets neither route nor listing, even when a listing is there (flight.offline.mjs, last case).
  const simulated = resolve({ mode: 'simulated', status: engineSays('arriving', 'descending', T) })
  for (const fact of [simulated.route, simulated.schedule, simulated.gate]) assert.equal(fact.state === 'unknown' && fact.reason, 'simulated')
  assert.deepEqual([simulated.role.value, simulated.role.source, simulated.conflicts], ['arriving', 'engine', []])
  check.sample()
})

acceptance('RES-1', 'the words for what an aircraft is doing', { samples: 25 }, (check) => {
  const pack = testPack('kmsp')
  const flight = (phase: Phase, gs: number, more: Parameters<typeof engineSays>[3] = {}, kind: Flight['kind'] = 'jet'): Flight =>
    resolveFlight(question(pack, T, { kind, position: accepted(T, move(pack.center, 40, 900), { ground: 'ground', groundSpeedKt: gs }), status: engineSays(kind === 'vehicle' ? 'vehicle' : 'ground', phase, T, more) }))
  const on = (relation: RunwayFact['relation']) => ({ runway: { state: 'known' as const, ...seen<RunwayFact>({ name: '30L', relation }, T, relation === 'likely' ? 'inferred' : 'observed') } })
  // Old flight.js:35-55. On a runway its speed is given from 30 kt.
  const phases: [Flight, string][] = [
    [flight('climbing', 160), 'Airborne · climbing'], [flight('descending', 160), 'Airborne · descending'], [flight('level', 160), 'Airborne · level'],
    [flight('climbing', 160, { goAround: true }), 'Airborne · climbing · go-around'],
    [flight('uncertain', 60), 'Ground flag unclear · awaiting movement'],
    [flight('on-runway', 95, { landedHere: true, ...on('landed') }), 'On runway 30L · rolling out'],
    [flight('on-runway', 45, on('on')), 'On runway 30L · 45 kt'], [flight('on-runway', 30, on('on')), 'On runway 30L · 30 kt'], [flight('on-runway', 29, on('on')), 'On runway 30L'],
    [flight('taxiing', 12), 'On the ground · taxiing'], [flight('stopped', 0), 'On the ground · stopped'], [flight('vehicle', 12, {}, 'vehicle'), 'Ground vehicle'],
  ]
  for (const [it, words] of phases) { assert.equal(phaseWords(it), words); check.sample() }
  assert.equal(runwayWords({ state: 'known', ...seen<RunwayFact>({ name: '12L', relation: 'likely' }, T, 'inferred') }), 'likely Rwy 12L')
  assert.equal(runwayWords({ state: 'known', ...seen<RunwayFact>({ name: '12L', relation: 'aligned' }, T) }), 'Rwy 12L')
  assert.equal(runwayWords({ state: 'unknown', reason: 'not-applicable' }), '')
  check.sample(3)
  // Old flight.js:25-26 and 85.
  assert.deepEqual(roleWords(seen('arriving', T, 'inferred'), pack), { text: 'Arriving at MSP', detail: 'estimated from its flight path' })
  assert.deepEqual(roleWords(seen('departing', T), pack), { text: 'Departing MSP', detail: 'observed' })
  assert.deepEqual(roleWords(seen('ground', T), pack), { text: 'On the ground', detail: '' })
  assert.deepEqual(roleWords({ value: 'arriving', basis: 'reported', source: LISTING, asOf: T }, { shortName: 'TST', iata: 'TST', icao: 'KTST' }).text, 'Arriving at TST')
  check.sample(4)
  // Old eventText: an event is claimed only when a report showed it, and a guessed runway stays "likely".
  const sure: RunwayFact = { name: '12L', relation: 'aligned' }, guess: RunwayFact = { name: '12L', relation: 'likely' }
  assert.equal(movementWords('arrival', { observed: true, runway: { name: '12L', relation: 'landed' } }), 'landed 12L')
  assert.equal(movementWords('arrival', { observed: false, runway: sure }), 'touchdown not observed · Rwy 12L')
  assert.equal(movementWords('arrival', { observed: false, runway: guess }), 'touchdown not observed · likely Rwy 12L')
  assert.equal(movementWords('departure', { observed: true, runway: { name: '30L', relation: 'on' } }), 'took off from 30L')
  assert.equal(movementWords('departure', { observed: false, runway: guess }), 'lift-off not observed · likely Rwy 12L')
  check.sample(5)
  assert.equal(estimateWords({ forMs: 22_000, touchdownNotObserved: true }), 'No report for 22 s · position estimated · touchdown not observed')
  check.sample()
})
