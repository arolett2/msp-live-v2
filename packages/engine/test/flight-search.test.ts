import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Movement } from '@msp-live/model'
import { clipBounds, createCatalog, describeMovement, matchFlight } from '@msp-live/engine/shared'

const t = Date.UTC(2026, 0, 15, 17, 5, 9), catalog = createCatalog(), MIN = 60_000
const movement = (more: Partial<Movement> = {}): Movement =>
  ({ id: 'x', aircraftId: 'icao:c00101', direction: 'arrival', partial: false, t, notBefore: t, since: t - 20 * MIN, end: t + 2 * MIN, aliases: [], simulated: false, ...more })
const describe = (more: Partial<Movement>) => describeMovement(movement(more), catalog, 'America/Chicago')

test('a ticket number may be typed with a space, also when the airline code has a digit', () => {
  const frontier = describe({ callsign: 'FFT123' })
  for (const query of ['F9123', 'F9 123', 'f9 123 11:05']) assert.equal(matchFlight(frontier, query), 'possible', query)
  assert.deepEqual(frontier.ticketHints, ['F9123'])
  assert.equal(matchFlight(frontier, 'NK 123'), undefined)
})

test('an airline and a time stay two words', () => {
  const delta = describe({ callsign: 'DAL101', aliases: ['DAL101', 'DAL7'] })
  assert.equal(matchFlight(delta, 'DAL 11:05'), 'match')
  assert.equal(matchFlight(delta, 'DAL 101'), 'match')
  assert.equal(matchFlight(delta, 'DL 7'), 'possible', 'by an earlier callsign')
})

test('who it is without a callsign, also without an ICAO address', () => {
  assert.equal(describe({}).title, 'C00101')
  assert.equal(describe({ aircraftId: 'local:adsb:~2ab' }).title, '~2AB')
  assert.equal(matchFlight(describe({}), 'icao'), undefined, 'the kind of address is no name')
  assert.equal(matchFlight(describe({ typeCode: 'ZZZZ' }), 'unknown'), undefined)
  assert.equal(matchFlight(describe({ typeCode: 'ZZZZ' }), 'zzzz'), 'match')
})

test('one side of a gap is found by what was recorded', () => {
  assert.equal(matchFlight(describe({ partial: true, direction: 'departure' }), 'climb'), 'match')
  assert.equal(matchFlight(describe({ partial: true }), 'approach'), 'match')
  assert.equal(matchFlight(describe({}), 'approach'), undefined)
})

test('a clip never begins before the recording of the aircraft', () => {
  assert.deepEqual(clipBounds(movement()), { from: t - 5 * MIN, to: t + 2 * MIN })
  assert.deepEqual(clipBounds(movement({ direction: 'departure' })), { from: t - 2 * MIN, to: t + 2 * MIN })
  assert.deepEqual(clipBounds(movement({ since: t - MIN })), { from: t - MIN, to: t + 2 * MIN })
})
