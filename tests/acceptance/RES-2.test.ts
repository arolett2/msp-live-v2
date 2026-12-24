import assert from 'node:assert/strict'
import { indexSchedule, matchSchedule, parseCallsign, resolveFlight } from '@msp-live/engine'
import type { ScheduleMatch, ScheduleQuery } from '@msp-live/engine'
import type { Flight, PositionReport, Role, ScheduleRow } from '@msp-live/model'
import { acceptance, createTestApp, testPack } from '../harness/index.ts'
import { HOUR, LISTING, MIN, START, engineSays, feed, listed, listing, listingClaim, named, orbitReport, parkedReport, question, reasonOf, recount } from '../fixtures/resolving.ts'

const NOW = START
const lands = listed({ rowId: 'in', direction: 'arrival', flightNumber: 100, scheduledAt: NOW - 0.4 * HOUR, state: 'landed', statusText: 'Landed', gate: 'A1' })
const leaves = listed({ rowId: 'out', direction: 'departure', flightNumber: 100, scheduledAt: NOW + 0.7 * HOUR, state: 'boarding', statusText: 'Boarding', gate: 'B2' })

const gateOf = (flight: Flight): string | undefined => flight.gate.state === 'known' ? flight.gate.value : undefined
// Nothing that came from the listing may be claimed: no gate, no city, no status. What was found stays readable.
const withheld = (flight: Flight, gates: string[]): void => {
  assert.equal(reasonOf(flight.schedule), 'ambiguous')
  assert.equal(reasonOf(flight.gate), 'ambiguous')
  assert.equal(reasonOf(flight.route), 'ambiguous')
  assert.notEqual(flight.role.source, LISTING)
  if (!gates.length) return
  assert.ok(flight.gate.state === 'unknown' && flight.schedule.state === 'unknown')
  assert.deepEqual(flight.gate.candidates?.map((c) => c.value).sort(), gates)
  assert.deepEqual(flight.schedule.candidates?.map((c) => c.value.row.gate).sort(), gates)
}

acceptance('RES-2', 'DAL100 parked with a believable arrival and departure: neither gate, though one is nearer in time', { samples: 6 }, async (check) => {
  let rows: ScheduleRow[] = [lands, leaves]
  const app = await createTestApp({ pack: 'kmsp', sources: [
    feed((now) => [parkedReport('icao:a00100', now, testPack('kmsp'), { callsign: 'DAL100' })]).source, listing(() => ({ schedule: rows })).source,
  ] })
  check.after(() => app.close())
  await app.advance(4000)
  const only = (): Flight => { const flights = app.flights(); assert.equal(flights.length, 1); return flights[0]! }
  withheld(only(), ['A1', 'B2'])
  assert.deepEqual([only().role.value, only().role.source], ['ground', 'engine'])
  // spec/contracts.examples.ts, ambiguousGate: an aircraft that came and will go again is no conflict.
  assert.deepEqual(only().conflicts, [])
  check.sample()
  // The order of the rows decides nothing.
  rows = [leaves, lands]
  await app.advance(4000)
  withheld(only(), ['A1', 'B2'])
  check.sample()
  // The old page showed the nearer in time; the ground map showed none (C-06). Try each side much nearer.
  for (const near of [[{ ...lands, scheduledAt: NOW - MIN }, leaves], [{ ...lands, scheduledAt: NOW - 9 * HOUR }, { ...leaves, scheduledAt: NOW }]]) {
    rows = near
    await app.advance(4000)
    withheld(only(), ['A1', 'B2'])
    check.sample()
  }
  // With one of them gone the other is believed at once.
  rows = [leaves]
  await app.advance(2000)
  assert.equal(gateOf(only()), 'B2')
  check.sample()
  rows = [lands]
  await app.advance(2000)
  assert.equal(gateOf(only()), 'A1')
  check.sample()
})

acceptance('RES-2', 'two aircraft with one callsign: neither is matched, and one alone is matched again', { samples: 5 }, async (check) => {
  const pack = testPack('kmsp')
  let flying: PositionReport['callsign'] | 'absent' = 'absent'
  const app = await createTestApp({ pack: 'kmsp', sources: [
    feed((now) => [parkedReport('icao:a00100', now, pack, { callsign: 'DAL100' }), ...(flying === 'absent' ? [] : [orbitReport('icao:a00200', now, pack, flying === undefined ? {} : { callsign: flying })])]).source,
    listing(() => ({ schedule: [leaves] })).source,
  ] })
  check.after(() => app.close())
  await app.advance(2000)
  const get = (id: string): Flight => { const it = app.flights().find((f) => f.aircraftId === id); assert.ok(it, `${id} is not there`); return it }
  assert.equal(reasonOf(get('icao:a00100').gate), 'known')
  check.sample()
  flying = 'DAL100'
  await app.advance(1000)
  withheld(get('icao:a00100'), [])
  withheld(get('icao:a00200'), [])
  assert.deepEqual(app.state().counts, recount(app.flights()))
  check.sample(2)
  flying = 'DAL101' // the crew corrects it
  await app.advance(1000)
  assert.equal(reasonOf(get('icao:a00100').gate), 'known')
  assert.equal(reasonOf(get('icao:a00200').gate), 'not-found')
  check.sample(2)
})

const ask = (rows: ScheduleRow[], more: Partial<ScheduleQuery>, now = NOW): ScheduleMatch =>
  matchSchedule(indexSchedule(rows), { callsign: 'DAL400', onGround: false, nmFromField: 0.5, liftedOffHere: false, landedHere: false, role: 'passing' as Role, callsignShared: false, ...more }, now)
const found = (match: ScheduleMatch): string => match.state === 'matched' ? `${match.row.rowId} ${match.matchedBy}` : match.state

acceptance('RES-2', 'two airline codes with one number', { samples: 7 }, async (check) => {
  // SkyWest flies for DL, UA, AA and AS. Old rule: the nearer in time. Now: only when one row alone is believable.
  const united = listed({ rowId: 'ua', airlineCode: 'UA', direction: 'arrival', flightNumber: 5000, scheduledAt: NOW + 0.2 * HOUR, gate: 'E1' })
  const delta = listed({ rowId: 'dl', airlineCode: 'DL', direction: 'arrival', flightNumber: 5000, scheduledAt: NOW + 0.9 * HOUR, gate: 'F2' })
  const later = { ...delta, scheduledAt: NOW + 5.5 * HOUR }
  assert.equal(found(ask([united, later], { callsign: 'SKW5000' })), 'ua only') // board.offline.mjs: 'a regional callsign ...'
  check.sample()
  const both = ask([united, delta], { callsign: 'SKW5000' })
  assert.ok(both.state === 'ambiguous')
  assert.deepEqual(both.rows.map((r) => r.rowId).sort(), ['dl', 'ua'])
  assert.equal(both.bothWays, false) // two flights, one direction
  check.sample()
  // Knowing the direction does not say which airline it is.
  assert.equal(ask([united, delta], { callsign: 'SKW5000', role: 'arriving' }).state, 'ambiguous')
  assert.equal(ask([{ ...united, state: 'landed' }, { ...delta, state: 'landed' }], { callsign: 'SKW5000', onGround: true, landedHere: true, role: 'ground' }).state, 'ambiguous')
  check.sample(2)
  // An airline that never flies as UA is not confused by UA's row.
  assert.equal(found(ask([united, delta], { callsign: 'EDV5000' })), 'dl only')
  assert.equal(found(ask([united, delta], { callsign: 'GJS5000' })), 'ua only')
  check.sample(2)

  const pack = testPack('kmsp')
  const app = await createTestApp({ pack: 'kmsp', sources: [
    feed((now) => [orbitReport('icao:a05000', now, pack, { callsign: 'SKW5000' })]).source, listing(() => ({ schedule: [united, delta] })).source,
  ] })
  check.after(() => app.close())
  await app.advance(4000)
  withheld(app.flights()[0]!, ['E1', 'F2'])
  assert.deepEqual(app.flights()[0]!.conflicts, []) // both say "arriving", so nothing disagrees about the direction
  check.sample()
})

acceptance('RES-2', 'a number listed in and out: settled by the track or by the flight path, else said and not claimed', { samples: 15 }, async (check) => {
  // The cases of board.offline.mjs, with the row states in place of the airport's words.
  const comes = listed({ rowId: 'in', direction: 'arrival', flightNumber: 400, scheduledAt: NOW - HOUR, statusText: 'Delayed', gate: 'F3' })
  const goes = listed({ rowId: 'out', direction: 'departure', flightNumber: 400, scheduledAt: NOW - 0.2 * HOUR, statusText: 'Delayed', gate: 'F5' })
  const rows = [comes, goes]
  const open = ask(rows, {})
  assert.ok(open.state === 'ambiguous')
  assert.equal(open.bothWays, true)
  assert.deepEqual(open.rows.map((r) => r.rowId).sort(), ['in', 'out'])
  assert.equal(ask(rows, { role: 'ground' }).state, 'ambiguous') // ground flag unclear, slow: no direction either
  assert.equal(found(ask(rows, { role: 'arriving' })), 'in class')
  assert.equal(found(ask(rows, { role: 'departing' })), 'out class')
  assert.equal(found(ask(rows, { liftedOffHere: true, role: 'arriving' })), 'out track')
  check.sample(5)

  const only = (row: ScheduleRow, more: Partial<ScheduleQuery> = {}, now = NOW): string => found(ask([row], { callsign: 'DAL400', ...more }, now))
  assert.equal(only({ ...comes, scheduledAt: NOW + 0.5 * HOUR }), 'in only')
  assert.equal(only({ ...goes, scheduledAt: NOW - 0.3 * HOUR, state: 'departed' }), 'out only')
  assert.equal(only({ ...goes, scheduledAt: NOW + 0.1 * HOUR, state: 'boarding' }), 'out only')
  assert.equal(only({ ...goes, scheduledAt: NOW + 0.8 * HOUR }, { liftedOffHere: true }), 'out track')
  // In the air, though its arrival is at the gate and its departure over an hour away: no match.
  const gone = [{ ...comes, scheduledAt: NOW - 0.2 * HOUR, state: 'at-gate' as const }, { ...goes, scheduledAt: NOW + 1.2 * HOUR }]
  assert.equal(found(ask(gone, {})), 'none')
  // On the ground both are believable (the old rule took the nearer): only a landing seen here settles it.
  for (const later of [0, 1.1 * HOUR]) assert.equal(ask(gone, { onGround: true, role: 'ground' }, NOW + later).state, 'ambiguous')
  assert.equal(found(ask(gone, { onGround: true, landedHere: true, role: 'ground' })), 'in track')
  // Nor does a flight path choose for an aircraft on the ground (C-06), not even while it rolls.
  assert.equal(ask(gone, { onGround: true, role: 'departing' }).state, 'ambiguous')
  // Landed here, but only its next departure is listed: that row is not this landing (old matchBoard, landedMsp).
  assert.equal(found(ask([gone[1]!], { onGround: true, landedHere: true, role: 'ground' })), 'none')
  check.sample(8)

  // P-B14 in the resolver: the conflict is stated, and the direction shown is the flight path's own.
  const pack = testPack('kmsp')
  const flight = resolveFlight(question(pack, NOW, { identity: named('DAL400', NOW), schedule: listingClaim(rows, NOW - MIN) }))
  withheld(flight, ['F3', 'F5'])
  assert.deepEqual([flight.role.value, flight.role.source, flight.role.basis], ['passing', 'engine', 'inferred'])
  assert.deepEqual(flight.conflicts.map((c) => c.code), ['listed-both-ways'])
  assert.ok(flight.conflicts[0]!.sources.includes(LISTING))
  check.sample()
  const settled = resolveFlight(question(pack, NOW, { identity: named('DAL400', NOW), schedule: listingClaim(rows, NOW - MIN), status: engineSays('arriving', 'descending', NOW) }))
  assert.equal(settled.gate.state === 'known' && settled.gate.value, 'F3')
  assert.deepEqual([settled.role.value, settled.conflicts], ['arriving', []])
  check.sample()
})

acceptance('RES-2', 'callsign to ticket codes', { samples: 40 }, async (check) => {
  // Old public/js/board.js:7-13, the whole table.
  const CODES: Record<string, string> = {
    DAL: 'DL', EDV: 'DL', SKW: 'DL UA AA AS', RPA: 'DL UA AA', GJS: 'UA', ASH: 'UA', UAL: 'UA', AAL: 'AA', ENY: 'AA', JIA: 'AA', PDT: 'AA', SWA: 'WN', FFT: 'F9',
    SCX: 'SY', ASA: 'AS', QXE: 'AS', WJA: 'WS', ACA: 'AC', JZA: 'AC', LYM: 'KG', AFR: 'AF', KLM: 'KL', ICE: 'FI', OCN: '4Y', JBU: 'B6', NKS: 'NK', AAY: 'G4',
    CFG: 'DE', EIN: 'EI', AMX: 'AM', KAL: 'KE',
  }
  await check.row('P-B11', () => {
    for (const [prefix, codes] of Object.entries(CODES)) {
      const flight = parseCallsign(`${prefix}5198`)
      assert.ok(flight, prefix)
      assert.deepEqual([flight.prefix, flight.flightNumber, [...flight.codes].sort()], [prefix, 5198, codes.split(' ').sort()])
      check.sample()
    }
    for (const [callsign, number] of [['DAL0042', 42], ['DAL42', 42], ['DAL7', 7], ['DAL0007', 7], [' DAL42 ', 42], ['DAL9999', 9999]] as const) {
      assert.equal(parseCallsign(callsign)?.flightNumber, number, callsign)
      check.sample()
    }
    for (const callsign of ['N123AB', 'UPS2000', '', undefined, 'DAL', 'DAL12A', 'DAL12345', 'DL100', 'XDAL100']) {
      assert.equal(parseCallsign(callsign), undefined, String(callsign))
      check.sample()
    }
    // A leading zero on the radio finds the ticket's number, and a regional finds its partner's row.
    const row = listed({ rowId: 'x', direction: 'arrival', flightNumber: 42, scheduledAt: NOW })
    assert.equal(found(ask([row], { callsign: 'DAL0042' })), 'x only')
    assert.equal(found(ask([row], { callsign: 'EDV42' })), 'x only')
    assert.equal(found(ask([row], { callsign: 'UAL42' })), 'none')
    assert.equal(found(ask([row], { callsign: 'DAL999' })), 'none')
    check.sample(4)
  })
})
