// RES-1 on the page: what the details, the row and the counts say of an aircraft. The words are old js/flight.js:25-126.
import assert from 'node:assert/strict'
import { resolveFlight } from '@msp-live/engine'
import type { AircraftId, Flight, Ms, PositionReport, RunwayFact, ScheduleRow } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import { advance, circling, detailsOf, eventually, fields, injected, kmsp, openGroup, openViewer, rolling, rows, select, setBox, skySources, text, until } from '../fixtures/page.ts'
import { HOUR, MIN, NM, SEC, START, accepted, engineSays, listed, listingClaim, move, named, onCentreline, question, seen } from '../fixtures/resolving.ts'

const EDV = 'icao:a38237', DAL = 'icao:a00100'
// The case of tests/acceptance/RES-1.test.ts: climbing away while the listing still says Boarding.
const T = Date.parse('2026-12-12T16:13:13.503Z'), READ = Date.parse('2026-12-12T16:11:25.812Z')
const boarding: ScheduleRow = {
  rowId: 'd-DL5282', direction: 'departure', airlineCode: 'DL', flightNumber: 5282, place: { iata: 'ORD', city: 'Chicago' },
  scheduledAt: Date.parse('2026-12-12T16:00:00Z'), gate: 'T1A14', statusText: 'Boarding', state: 'boarding',
}
const climbing = (now: Ms): PositionReport => ({
  aircraftId: EDV, observedAt: now, ...move({ lat: 44.95, lon: -93.4 }, 300, (259 * 0.514444 * (now - T)) / 1000), ground: 'air',
  altBaroFt: Math.round(9400 + (3421 * (now - T)) / MIN), baroRateFpm: 3421, groundSpeedKt: 259, trackDeg: 300, method: 'adsb', callsign: 'EDV5282', category: 'A3', typeCode: 'CRJ9',
})

acceptance('RES-1', 'the page: EDV5282 is departing to ORD from T1A14, and the listing is not yet updated', { samples: 6, step: 5, browser: true }, async (check) => {
  let row = boarding
  const { sources, listing } = skySources((now) => [climbing(now)])
  listing.answer = () => ({ schedule: [row], readAt: READ })
  const { page } = await openViewer(check, { startMs: T - 20 * SEC, sources })
  await check.row('P-B13', async () => {
    await select(page, EDV)
    // Read 108 s before T. From 90 s on it is given in minutes.
    await until(page, 'its line of the listing', async () => (await fields(page))['schedule'], 'Boarding · gate T1A14 · read 2 min ago · not yet updated', 6000)
    const it = await fields(page)
    assert.deepEqual([it['status'], it['gate']], ['Airborne · climbing', 'T1A14'])
    assert.match(it['role']!, /^Departing MSP.*per the MSP flight schedule$/)
    assert.equal(it['note'], undefined, 'a listing that is merely late is no conflict')
    assert.match((await text(page, '#pRoute')) ?? '', /^MSP → ORD.*to Chicago/)
    assert.deepEqual((await rows(page)).map(({ name, role }) => [name, role]), [['↑ EDV5282', 'departing']])
    assert.deepEqual([await text(page, '#n-arr'), await text(page, '#n-dep')], ['0', '1'])
    check.sample(5)
    // The listing catches up: the words go.
    row = { ...boarding, state: 'departed', statusText: 'Departed' }
    await eventually(page, 'the listing catches up', async () => (await fields(page))['schedule'], (words) => /^Departed · gate T1A14 · read \d+ min ago$/.test(words ?? ''), 5000)
    check.sample()
  })
})

const flightOf = (id: AircraftId, callsign: string, more: Parameters<typeof question>[2]): Flight => resolveFlight(question(kmsp(), START, { aircraftId: id, identity: named(callsign, START), ...more }))
const onField = (groundSpeedKt: number) => accepted(START, move(kmsp().center, 40, 900), { ground: 'ground', groundSpeedKt })
const runway = (name: string, relation: RunwayFact['relation']) => ({ runway: { state: 'known' as const, ...seen<RunwayFact>({ name, relation }, START, relation === 'likely' ? 'inferred' : 'observed') } })

acceptance('RES-1', 'the page: the words for what an aircraft does, and where its direction comes from', { samples: 27, step: 5, browser: true, timeoutMs: 170_000 }, async (check) => {
  await check.row('P-B06', async () => {
    // Real reports through the engine, on both sides of each limit: 300 fpm, 3 kt.
    const air = (i: number, baroRateFpm: number) => (now: Ms) => circling(now, { aircraftId: `icao:a0010${i}`, nm: 10 + i, bearing: 40 * i, altBaroFt: 9000, baroRateFpm, callsign: `TST10${i}` })
    const ground = (i: number, groundSpeedKt: number) => (now: Ms) => rolling(now, { aircraftId: `icao:a0010${i}`, nm: 0.4, bearing: 40 * i, heading: 90, groundSpeedKt, callsign: `TST10${i}` })
    const cases: [(now: Ms) => PositionReport, string][] = [
      [air(0, 310), 'Airborne · climbing'], [air(1, 290), 'Airborne · level'], [air(2, -290), 'Airborne · level'], [air(3, -310), 'Airborne · descending'], [air(4, 0), 'Airborne · level'],
      [ground(5, 3.1), 'On the ground · taxiing'], [ground(6, 2.9), 'On the ground · stopped'], [ground(7, 0), 'On the ground · stopped'],
    ]
    const live = await openViewer(check, { sources: skySources((now) => cases.map(([report]) => report(now)), () => []).sources })
    await until(live.page, 'eight rows', async () => (await rows(live.page)).length, 8)
    for (const [i, [, words]] of cases.entries()) {
      assert.equal((await detailsOf(live.page, `icao:a0010${i}`))['status'], words, `case ${i}`)
      check.sample()
    }
    await live.page.context().close()

    // The rest, as the resolver gives them.
    const says = (i: number, status: ReturnType<typeof engineSays>, kt: number, kind: Flight['kind'] = 'jet') => flightOf(`icao:a0020${i}`, `TST20${i}`, { kind, status, position: status.phase.value === 'takeoff-roll' ? accepted(START, move(kmsp().center, 225, 900), { altBaroFt: 975, groundSpeedKt: kt }) : onField(kt) })
    const words: [Flight, string][] = [
      [says(0, engineSays('departing', 'takeoff-roll', START, { role: seen('departing', START), ...runway('17', 'rolling'), takeoff: { phase: 'roll', runway: '17', why: 'accelerating' } }), 119), 'Take-off roll · Rwy 17 · 119 kt'],
      [says(1, engineSays('ground', 'uncertain', START), 60), 'Ground flag unclear · awaiting movement'],
      [says(2, engineSays('ground', 'on-runway', START, { landedHere: true, ...runway('30L', 'landed') }), 95), 'On runway 30L · rolling out'],
      [says(3, engineSays('ground', 'on-runway', START, runway('30L', 'on')), 45), 'On runway 30L · 45 kt'],
      [says(4, engineSays('ground', 'on-runway', START, runway('30L', 'on')), 29), 'On runway 30L'],
      [says(5, engineSays('vehicle', 'vehicle', START), 12, 'vehicle'), 'Ground vehicle'],
    ]
    const made = await openViewer(check, { sources: skySources(() => [], () => []).sources }, injected(words.map(([flight]) => flight)))
    await openGroup(made.page, 'filters')
    await setBox(made.page, '#f-veh', true)
    await until(made.page, 'six rows', async () => (await rows(made.page)).length, 6)
    for (const [flight, expected] of words) {
      assert.equal((await detailsOf(made.page, flight.aircraftId))['status'], expected)
      check.sample()
    }
    await made.page.context().close()
  })

  await check.row('P-B07', async () => {
    const schedule = listingClaim([listed({ direction: 'departure', flightNumber: 200, scheduledAt: START - 0.3 * HOUR, state: 'departed', statusText: 'Departed', place: { iata: 'MEX' } })], START - MIN)
    const of = (i: number, status: ReturnType<typeof engineSays>, more: Parameters<typeof question>[2] = {}) => flightOf(`icao:a0030${i}`, `TST30${i}`, { status, ...more })
    const cases: [Flight, string, RegExp | undefined][] = [
      [of(0, engineSays('arriving', 'descending', START)), 'arriving', /^Arriving at MSP\b.*estimated from its flight path$/],
      [of(1, engineSays('departing', 'climbing', START)), 'departing', /^Departing MSP\b.*estimated from its flight path$/],
      [of(2, engineSays('departing', 'climbing', START, { role: seen('departing', START), liftedOffHere: true })), 'departing', /^Departing MSP\b.*observed$/],
      [of(3, engineSays('passing', 'level', START), { identity: named('DAL200', START), schedule }), 'departing', /^Departing MSP\b.*per the MSP flight schedule$/],
      [of(4, engineSays('passing', 'level', START)), 'passing', /^Passing or local\b.*estimated from its flight path$/],
      [of(5, engineSays('ground', 'taxiing', START), { position: onField(12) }), 'ground', undefined], // said once, in the status line
    ]
    const { page } = await openViewer(check, { sources: skySources(() => [], () => []).sources }, injected(cases.map(([flight]) => flight)))
    for (const [flight, role, words] of cases) {
      const got = (await detailsOf(page, flight.aircraftId))['role']
      if (words) assert.match(got ?? '', words)
      else assert.equal(got, undefined)
      assert.equal((await rows(page)).find(({ id }) => id === flight.aircraftId)?.role, role)
      check.sample()
    }
    assert.deepEqual(await Promise.all(['#n-arr', '#n-dep', '#n-gnd', '#n-air'].map((id) => text(page, id))), ['1', '3', '1', '1'])
    check.sample()
    await page.context().close()
  })

  await check.row('P-B16', async () => {
    const row = (direction: ScheduleRow['direction']) => listingClaim([listed({ direction, flightNumber: 100, scheduledAt: START, ...(direction === 'departure' ? { state: 'departed' as const } : {}) })], START - MIN)
    const cases: [Flight, RegExp, string | undefined][] = [
      [flightOf(DAL, 'DAL100', { status: engineSays('arriving', 'descending', START), schedule: row('departure') }), /^Departing MSP/, 'Its flight path looks like an arrival; the flight schedule lists a departure'],
      [flightOf('icao:a00101', 'EDV100', { status: engineSays('departing', 'climbing', START), schedule: row('arrival') }), /^Arriving at MSP/, 'Its flight path looks like a departure; the flight schedule lists an arrival'],
      [flightOf('icao:a00102', 'SKW100', { status: engineSays('departing', 'climbing', START), schedule: row('departure') }), /^Departing MSP/, undefined],
      [flightOf('icao:a00103', 'RPA100', { status: engineSays('passing', 'level', START), schedule: row('arrival') }), /^Arriving at MSP/, undefined],
    ]
    const { page } = await openViewer(check, { sources: skySources(() => [], () => []).sources }, injected(cases.map(([flight]) => flight)))
    for (const [flight, role, note] of cases) {
      const it = await detailsOf(page, flight.aircraftId)
      assert.match(it['role'] ?? '', role)
      assert.equal(it['note'], note)
      check.sample()
    }
  })
  check.sample(2)
})

// Old js/runways.js:66-90 and js/flight.js:116-122, with the role as shown in place of the classifier's.
acceptance('RES-1', 'the page: a runway it only points at is shown for an arriving aircraft and for no other', { samples: 13, step: 5, browser: true, timeoutMs: 170_000 }, async (check) => {
  await check.row('P-B21', async () => {
    // Through the server: four alike, high up and 1,500 m to the right of the way in to 30R, on which 30R is only likely.
    // On their own they pass over. The listing makes one an arrival and one a departure. The last is on the centreline.
    const end = kmsp().runwayEnds.find(({ name }) => name === '30R')!
    const toward = (aircraftId: AircraftId, callsign: string, behindNm: number, asideM: number) => (now: Ms): PositionReport => ({
      aircraftId, callsign, observedAt: now, ...onCentreline(end, (15 + behindNm) * NM - (250 * 0.514444 * (now - START)) / SEC, asideM), ground: 'air',
      altBaroFt: 17_000, baroRateFpm: 0, groundSpeedKt: 250, trackDeg: end.trueBearingDeg, method: 'adsb', category: 'A3', typeCode: 'A320',
    })
    const ARRIVES = 'icao:a00401', LEAVES = 'icao:a00402', PASSES = 'icao:a00403', LINED = 'icao:a00404'
    const { sources } = skySources((now) => [
      toward(ARRIVES, 'DAL401', 0, 1500)(now), toward(LEAVES, 'DAL402', 2, 1500)(now), toward(PASSES, 'TST403', 4, 1500)(now), toward(LINED, 'DAL404', 6, 0)(now),
    ], () => [
      listed({ direction: 'arrival', flightNumber: 401, scheduledAt: START + 10 * MIN }), listed({ direction: 'arrival', flightNumber: 404, scheduledAt: START + 12 * MIN }),
      listed({ direction: 'departure', flightNumber: 402, scheduledAt: START - 15 * MIN, state: 'departed', statusText: 'Departed' }),
    ])
    const live = await openViewer(check, { sources })
    await until(live.page, 'the listing gives the roles', async () => Object.fromEntries((await rows(live.page)).map(({ id, role }) => [id, role])), { [ARRIVES]: 'arriving', [LEAVES]: 'departing', [PASSES]: 'passing', [LINED]: 'arriving' }, 6000)
    for (const [id, words] of [[ARRIVES, 'likely Rwy 30R · estimated from its track'], [LEAVES, undefined], [PASSES, undefined], [LINED, 'Rwy 30R · lined up']] as const) {
      const it = await detailsOf(live.page, id)
      assert.equal(it['runway'], words, `${it.name}, ${it['role']}`)
      check.sample()
    }
    await live.page.context().close()

    // The rest, as the resolver gives them: what the engine itself says, and a listing that says otherwise.
    const guess = runway('30R', 'likely')
    const row = (direction: ScheduleRow['direction'], flightNumber: number) => listingClaim([listed({ direction, flightNumber, scheduledAt: START, ...(direction === 'departure' ? { state: 'departed' as const } : {}) })], START - MIN)
    const of = (i: number, status: ReturnType<typeof engineSays>, more: Parameters<typeof question>[2] = {}) => flightOf(`icao:a0050${i}`, `DAL50${i}`, { status, ...more })
    const cases: [what: string, Flight, role: string, words: string | undefined][] = [
      ['the engine says arriving', of(0, engineSays('arriving', 'descending', START, guess)), 'arriving', 'likely Rwy 30R · estimated from its track'],
      ['the engine says departing', of(1, engineSays('departing', 'climbing', START, guess)), 'departing', undefined],
      ['the engine says passing', of(2, engineSays('passing', 'level', START, guess)), 'passing', undefined],
      ['on the ground', of(3, engineSays('ground', 'taxiing', START, guess), { position: onField(12) }), 'ground', undefined],
      ['the engine says arriving, the listing departing', of(4, engineSays('arriving', 'descending', START, guess), { schedule: row('departure', 504) }), 'departing', undefined],
      ['the engine says departing, the listing arriving', of(5, engineSays('departing', 'climbing', START, guess), { schedule: row('arrival', 505) }), 'arriving', 'likely Rwy 30R · estimated from its track'],
      // Only the guess is for arrivals. A runway it is lined up with is a fact.
      ['departing and lined up', of(6, engineSays('departing', 'climbing', START, runway('30R', 'aligned'))), 'departing', 'Rwy 30R · lined up'],
    ]
    const { page } = await openViewer(check, { sources: skySources(() => [], () => []).sources }, injected(cases.map(([, flight]) => flight)))
    for (const [what, flight, role, words] of cases) {
      const it = await detailsOf(page, flight.aircraftId)
      assert.deepEqual([(await rows(page)).find(({ id }) => id === flight.aircraftId)?.role, it['runway']], [role, words], what)
      check.sample()
    }
    // Two more looks: the arrival keeps its line, and the lost guess does not come back with the next update.
    for (const i of [0, 1]) {
      const [what, flight, , words] = cases[i]!
      await detailsOf(page, flight.aircraftId)
      await advance(page, 3000)
      assert.equal((await fields(page))['runway'], words, `${what}, 3 s later`)
      check.sample()
    }
  })
})
