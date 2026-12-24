import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Movement } from '@msp-live/model'
import { exampleMessages, messagesFor, messagesUpTo, readMessages } from '@msp-live/viewer'

const T = Date.UTC(2026, 0, 15, 18), SEC = 1000, MIN = 60 * SEC
const row = (more: Record<string, unknown> = {}) => ({ time: new Date(T).toISOString(), kind: 'atc', source: 'Tower', text: 'Wind calm', callsign: 'DAL1', ...more })
const read = (...rows: unknown[]) => readMessages(JSON.stringify(rows))
const landing: Movement = { id: 'a', aircraftId: 'icao:c00101', direction: 'arrival', partial: false, t: T, notBefore: T, since: T - 30 * SEC, end: T + 5 * SEC, callsign: 'DAL1', aliases: ['DAL1'], simulated: false }

test('names are compared in one spelling, and what is cut to the same is a repeat', () => {
  assert.deepEqual(read(row({ hex: ' C00101 ', callsign: ' dal1 ' })), [{ t: T, aircraftId: 'icao:c00101', callsign: 'DAL1', source: 'Tower', kind: 'atc', text: 'Wind calm' }])
  assert.equal(read(row({ text: `${'x'.repeat(500)}a` }), row({ text: `${'x'.repeat(500)}b` })).length, 1)
})

test('no message without a time zone, not even among good ones', () => {
  assert.throws(() => read(row(), row({ time: '2026-01-15T18:00:00' })))
  assert.throws(() => read(row({ time: [new Date(T).toISOString()] })), 'a list is no time')
})

test('the example stays inside a short clip, and counts as made up', () => {
  const lines = exampleMessages(landing)
  assert.deepEqual(lines.map(({ t }) => t - T), [-30 * SEC, -30 * SEC, 5 * SEC])
  assert.ok(lines.every(({ example, source }) => example && source === 'Illustrative text'))
})

test('a rival counts from the beginning of its own clip', () => {
  const rival: Movement = { ...landing, id: 'b', aircraftId: 'icao:c00102', t: T + 6 * MIN, since: T - 60 * MIN, end: T + 9 * MIN }
  const [message] = read(row())
  assert.equal(messagesFor([message!], landing, [landing, rival]).length, 1)
  assert.equal(messagesFor([message!], landing, [landing, { ...rival, t: T + 5 * MIN }]).length, 0)
  assert.deepEqual(messagesUpTo([message!], T - 1), [])
})
