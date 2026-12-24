import assert from 'node:assert/strict'
import { test } from 'node:test'
import { airlineOf, indexSchedule, matchSchedule, parseCallsign } from '@msp-live/engine'
import type { ScheduleQuery } from '@msp-live/engine'
import type { ScheduleRow } from '@msp-live/model'

const NOW = Date.UTC(2026, 0, 15, 18), HOUR = 3_600_000
const row = (rowId: string, more: Partial<ScheduleRow> = {}): ScheduleRow =>
  ({ rowId, direction: 'departure', airlineCode: 'DL', flightNumber: 100, place: { iata: 'SEA' }, scheduledAt: NOW, state: 'scheduled', ...more })
const ask = (rows: ScheduleRow[], more: Partial<ScheduleQuery> = {}) =>
  matchSchedule(indexSchedule(rows), { callsign: 'DAL100', onGround: false, nmFromField: 1, liftedOffHere: false, landedHere: false, role: 'passing', callsignShared: false, ...more }, NOW)

test('an airline is named from its prefix, never from letters that only look like one', () => {
  assert.equal(airlineOf('EDV5198'), 'Endeavor Air')
  assert.equal(airlineOf('KLM65K'), 'KLM')        // letters after the number are common on the radio
  assert.equal(airlineOf('UPS2000'), 'UPS')       // no ticket code, but a name
  for (const callsign of ['ICEMAN', 'N123AB', 'ZZZ12', '', undefined]) assert.equal(airlineOf(callsign), undefined)
  assert.equal(parseCallsign('DAL000')?.flightNumber, 0)
})

test('one flight read on two pages of a listing is one row, the later copy', () => {
  const match = ask([row('page 1', { gate: 'A1' }), row('page 2', { gate: 'A2' })])
  assert.equal(match.state === 'matched' && match.row.gate, 'A2')
  assert.equal(ask([row('morning'), row('later', { scheduledAt: NOW - HOUR })]).state, 'ambiguous')
})

test('a shared callsign is ambiguous as soon as the listing has it, believable for this aircraft or not', () => {
  assert.equal(ask([row('a')], { callsignShared: true }).state, 'ambiguous')
  assert.deepEqual(ask([row('far off', { scheduledAt: NOW + 4 * HOUR })], { callsignShared: true, onGround: true, role: 'ground' }), { state: 'ambiguous', rows: [], bothWays: false })
  assert.equal(ask([row('far off', { scheduledAt: NOW + 4 * HOUR })], { onGround: true, role: 'ground' }).state, 'none')
  assert.equal(ask([], { callsignShared: true }).state, 'none')
})

test('one that taxis keeps the flight that is listed as departed, unless another row fits', () => {
  const taxis = { onGround: true, role: 'ground' } as const, found = (rows: ScheduleRow[]) => { const match = ask(rows, taxis); return match.state === 'matched' ? match.row.rowId : match.state }
  const gone = row('gone', { state: 'departed', scheduledAt: NOW - 0.2 * HOUR })
  assert.equal(found([gone]), 'gone')
  assert.equal(found([gone, row('in', { direction: 'arrival', state: 'at-gate' })]), 'in')
  assert.equal(found([gone, row('next', { scheduledAt: NOW + 2 * HOUR })]), 'next')
})

test('listed both ways is said in the air only, and not once the flight path has settled the direction', () => {
  const rows = [row('out'), row('out UA', { airlineCode: 'UA' }), row('in', { direction: 'arrival' })]
  const both = (more: Partial<ScheduleQuery>): [string, number, boolean] | string => {
    const match = ask(rows, { callsign: 'SKW100', ...more })
    return match.state === 'ambiguous' ? ['ambiguous', match.rows.length, match.bothWays] : match.state
  }
  assert.deepEqual(both({}), ['ambiguous', 3, true])
  assert.deepEqual(both({ role: 'departing' }), ['ambiguous', 2, false])
  assert.equal(both({ role: 'arriving' }), 'matched')
  assert.deepEqual(both({ onGround: true, role: 'ground' }), ['ambiguous', 3, false])
})

test('an aircraft that landed here earlier and now takes off again is not matched to its arrival', () => {
  const rows = [row('in', { direction: 'arrival', scheduledAt: NOW - HOUR, state: 'landed', gate: 'A1' }), row('out')]
  const landed = { landedHere: true, onGround: true, role: 'ground' } as const
  const found = (more: Partial<ScheduleQuery>): string => { const match = ask(rows, { ...landed, ...more }); return match.state === 'matched' ? match.row.rowId : match.state }
  assert.equal(found({}), 'in')
  assert.equal(found({ role: 'departing' }), 'ambiguous')              // rolling, wheels down: C-06 withholds both
  assert.equal(found({ role: 'departing', onGround: false }), 'out')   // rolling, the ground flag already clear
})
