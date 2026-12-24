import assert from 'node:assert/strict'
import { indexSchedule, matchSchedule } from '@msp-live/engine'
import type { ScheduleQuery } from '@msp-live/engine'
import type { Direction, ScheduleRow } from '@msp-live/model'
import { acceptance, createTestApp, testPack } from '../harness/index.ts'
import { HOUR, LISTING, SEC, START, cites, feed, listed, listing, orbitReport, parkedReport, reasonOf } from '../fixtures/resolving.ts'

const NOW = START
type State = ScheduleRow['state']
const STATES: State[] = ['scheduled', 'boarding', 'departed', 'landed', 'at-gate', 'cancelled', 'diverted', 'unknown']
type Situation = 'air' | 'lifted' | 'ground' | 'landed'
const SITUATIONS: Record<Situation, Partial<ScheduleQuery>> = {
  air: { onGround: false }, lifted: { onGround: false, liftedOffHere: true }, ground: { onGround: true, role: 'ground' }, landed: { onGround: true, landedHere: true, role: 'ground' },
}
const query = (situation: Situation, more: Partial<ScheduleQuery> = {}): ScheduleQuery =>
  ({ callsign: 'DAL100', onGround: false, nmFromField: 1, liftedOffHere: false, landedHere: false, role: 'passing', callsignShared: false, ...SITUATIONS[situation], ...more })
// `past`: how long ago the row's scheduled time was; negative: still to come.
const matched = (direction: Direction, state: State, situation: Situation, past: number, more: Partial<ScheduleRow> = {}): boolean =>
  matchSchedule(indexSchedule([listed({ direction, state, flightNumber: 100, scheduledAt: NOW - past, ...more })]), query(situation), NOW).state === 'matched'

acceptance('RES-3', 'time windows, one second inside and outside each end', { samples: 40 }, (check) => {
  // Old board.js:27-37 and 62-66, in hours past the scheduled time. `undefined`: never.
  const windows: [Direction, Situation, State[], [from: number, to: number] | undefined][] = [
    ['arrival', 'air', ['scheduled', 'boarding', 'departed', 'unknown'], [-1.5, 8]],
    ['arrival', 'air', ['landed', 'at-gate'], undefined],
    ['arrival', 'ground', ['landed', 'at-gate'], [-1.5, 10]],
    ['arrival', 'ground', ['scheduled', 'boarding', 'departed', 'unknown'], [-1, 10]],
    ['arrival', 'landed', ['landed', 'at-gate'], [-1.5, 10]],
    ['arrival', 'landed', ['scheduled', 'unknown'], [-1, 10]],
    ['arrival', 'lifted', ['scheduled', 'landed'], undefined],
    ['departure', 'air', ['scheduled', 'boarding', 'departed', 'unknown'], [-0.5, 8]],
    ['departure', 'lifted', ['scheduled', 'boarding', 'departed', 'unknown'], [-1, 8]],
    // C-116: the airport writes 'Departed' at pushback, so an aircraft still taxiing keeps its flight. The old app dropped it.
    ['departure', 'ground', ['scheduled', 'boarding', 'departed', 'unknown'], [-3, 8]],
    ['departure', 'landed', ['scheduled', 'boarding', 'departed'], undefined],
  ]
  for (const [direction, situation, states, window] of windows) for (const state of states) {
    const what = `${direction}, ${state}, ${situation}`
    if (!window) {
      for (const past of [-0.4, 0, 0.5, 3]) assert.equal(matched(direction, state, situation, past * HOUR), false, `${what}, ${past} h`)
      check.sample()
      continue
    }
    const [from, to] = window
    assert.equal(matched(direction, state, situation, from * HOUR - SEC), false, `${what}: just before the window`)
    assert.equal(matched(direction, state, situation, from * HOUR + SEC), true, `${what}: just after it opens`)
    assert.equal(matched(direction, state, situation, 0), true, `${what}: on time`)
    assert.equal(matched(direction, state, situation, to * HOUR - SEC), true, `${what}: just before it closes`)
    assert.equal(matched(direction, state, situation, to * HOUR + SEC), false, `${what}: just after it closes`)
    check.sample(4)
  }
  // The estimate moves no window: a flight nine hours late stays out, one expected tomorrow stays in.
  assert.equal(matched('arrival', 'scheduled', 'air', 9 * HOUR, { estimatedAt: NOW }), false)
  assert.equal(matched('arrival', 'scheduled', 'air', 0, { estimatedAt: NOW + 20 * HOUR }), true)
  assert.equal(matched('departure', 'boarding', 'ground', -4 * HOUR, { estimatedAt: NOW }), false)
  check.sample(3)
})

acceptance('RES-3', 'on the ground a departure that has left counts only when nothing else fits', { samples: 8 }, (check) => {
  const left = listed({ rowId: 'left', direction: 'departure', state: 'departed', flightNumber: 100, scheduledAt: NOW - 0.3 * HOUR })
  const others = [
    listed({ rowId: 'other', direction: 'arrival', state: 'at-gate', flightNumber: 100, scheduledAt: NOW - 0.5 * HOUR }),
    listed({ rowId: 'other', direction: 'arrival', flightNumber: 100, scheduledAt: NOW }),
    listed({ rowId: 'other', direction: 'departure', flightNumber: 100, scheduledAt: NOW + 2 * HOUR }),
  ]
  for (const other of others) for (const rows of [[left, other], [other, left]]) {
    const match = matchSchedule(indexSchedule(rows), query('ground'), NOW)
    assert.equal(match.state === 'matched' && match.row.rowId, 'other')
    check.sample()
  }
  // One that is out of its own window does not count as something else.
  const late = listed({ rowId: 'other', direction: 'departure', flightNumber: 100, scheduledAt: NOW + 4 * HOUR })
  for (const rows of [[left, late], [late, left]]) {
    const match = matchSchedule(indexSchedule(rows), query('ground'), NOW)
    assert.equal(match.state === 'matched' && match.row.rowId, 'left')
    check.sample()
  }
})

acceptance('RES-3', 'cancelled and diverted rows are never matched, in any situation', { samples: 35 }, (check) => {
  for (const state of ['cancelled', 'diverted'] as const) for (const direction of ['arrival', 'departure'] as const) for (const situation of Object.keys(SITUATIONS) as Situation[]) {
    for (const past of [-0.4, 0, 0.5, 5]) assert.equal(matched(direction, state, situation, past * HOUR), false, `${direction}, ${state}, ${situation}, ${past} h`)
    check.sample()
    // Nor does one make a good row doubtful. The good row here suits the situation, the bad one is nearer in time.
    const suits: Direction = situation === 'landed' ? 'arrival' : 'departure'
    const good = listed({ rowId: 'good', direction: suits, flightNumber: 100, scheduledAt: NOW - 0.2 * HOUR })
    const bad = listed({ rowId: 'bad', direction, state, flightNumber: 100, scheduledAt: NOW })
    for (const rows of [[good, bad], [bad, good]]) {
      const match = matchSchedule(indexSchedule(rows), query(situation), NOW)
      assert.equal(match.state === 'matched' && match.row.rowId, 'good', `${direction}, ${state}, ${situation}`)
      if (match.state === 'matched') assert.equal(match.matchedBy, situation === 'lifted' || situation === 'landed' ? 'track' : 'only')
      check.sample()
    }
  }
  assert.equal(STATES.length, 8) // every state of the contract is used above or in the windows
})

acceptance('RES-3', 'on the ground only an aircraft within 3 nm is matched, and a shared or missing callsign never', { samples: 7 }, (check) => {
  const index = indexSchedule([listed({ direction: 'departure', flightNumber: 100, scheduledAt: NOW })])
  const state = (situation: Situation, more: Partial<ScheduleQuery>): string => matchSchedule(index, query(situation, more), NOW).state
  assert.equal(state('ground', { nmFromField: 2.99 }), 'matched')
  assert.equal(state('ground', { nmFromField: 3.01 }), 'none')
  assert.equal(state('air', { nmFromField: 3.01 }), 'matched')
  assert.equal(state('air', { nmFromField: 40 }), 'matched')
  assert.notEqual(state('air', { callsignShared: true }), 'matched')
  assert.notEqual(state('lifted', { callsignShared: true }), 'matched')
  const { callsign: _, ...unnamed } = query('air')
  assert.equal(matchSchedule(index, unnamed, NOW).state, 'none')
  check.sample(7)
})

acceptance('RES-3', 'a flight that is cancelled while we watch loses its gate in the same update', { samples: 8 }, async (check) => {
  const pack = testPack('kmsp')
  let state: State = 'boarding'
  const app = await createTestApp({ pack: 'kmsp', sources: [
    feed((now) => [parkedReport('icao:a00100', now, pack, { callsign: 'DAL100' }), orbitReport('icao:a00300', now, pack, { callsign: 'DAL300' })]).source,
    listing(() => ({ schedule: [listed({ direction: 'departure', flightNumber: 100, scheduledAt: START, state }), listed({ direction: 'departure', flightNumber: 300, scheduledAt: START, state })] })).source,
  ] })
  check.after(() => app.close())
  for (const next of ['boarding', 'cancelled', 'boarding', 'diverted'] as const) {
    state = next
    await app.advance(2000)
    const flights = app.flights()
    assert.equal(flights.length, 2)
    for (const flight of flights) {
      const good = next === 'boarding'
      assert.deepEqual([reasonOf(flight.schedule), reasonOf(flight.gate)], good ? ['known', 'known'] : ['not-found', 'not-found'], `${flight.aircraftId}, ${next}`)
      assert.equal(flight.route.state, good ? 'known' : 'unknown')
      assert.equal(cites(flight, LISTING), good)
      check.sample()
    }
  }
})
