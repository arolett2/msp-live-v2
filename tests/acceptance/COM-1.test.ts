// COM-1, the rules of imported messages alone. Expected answers: SPEC section 3 (P-G15, P-G16 in spec/PARITY.md) and the old
// js/flightbook.js:43-80, run once in a copy for the cases below. Every message is invented.
import assert from 'node:assert/strict'
import type { AircraftId, Movement, Ms } from '@msp-live/model'
import { exampleMessages, messagesFor, messagesUpTo, readMessages } from '@msp-live/viewer'
import type { Message } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { MIN, SEC, START } from '../fixtures/resolving.ts'

const when = (t: Ms): string => new Date(t).toISOString()
const row = (more: Record<string, unknown> = {}): Record<string, unknown> => ({ time: when(START), kind: 'atc', source: 'Tower recording', text: 'Cleared to land', callsign: 'DAL511', ...more })
const read = (...rows: unknown[]): Message[] => readMessages(JSON.stringify(rows))

acceptance('COM-1', 'what a file of messages may hold', { samples: 43 }, (check) => {
  assert.deepEqual(read(row({ hex: 'c00101' })), [{ t: START, aircraftId: 'icao:c00101', callsign: 'DAL511', source: 'Tower recording', kind: 'atc', text: 'Cleared to land' }]); check.sample()
  assert.deepEqual(readMessages('[]'), []); check.sample()
  // The time says its zone, or the file is refused.
  for (const [time, want] of [['2026-01-15T18:00:00Z', START], ['2026-01-15T12:00:00-06:00', START], ['2026-01-15T23:30:00+05:30', START], ['2026-01-15T18:00:00.250Z', START + 250]] as const) { assert.equal(read(row({ time }))[0]!.t, want, time); check.sample() }
  const refused: [what: string, value: Record<string, unknown>][] = [
    ['no zone', { time: '2026-01-15T18:00:00' }], ['a date', { time: '2026-01-15' }], ['words', { time: 'today' }], ['a word that ends like a zone', { time: 'todayZ' }], ['a number', { time: START }], ['no time', { time: undefined }], ['no such day', { time: '2026-13-45T18:00:00Z' }],
    ['another kind', { kind: 'guess' }], ['ATC', { kind: 'ATC' }], ['no kind', { kind: undefined }], ['no source', { source: '' }], ['a blank source', { source: '   ' }], ['no text', { text: undefined }], ['a blank text', { text: ' \n ' }], ['text that is no text', { text: 7 }],
    ['nobody', { callsign: undefined }], ['blank names', { callsign: ' ', hex: '' }],
  ]
  for (const [what, value] of refused) {
    assert.throws(() => read(row(value)), what)
    assert.throws(() => read(row(), row(value), row({ text: 'another' })), `${what}, between good ones: the whole file is refused`); check.sample()
  }
  for (const text of ['', 'not JSON', '{}', 'null', '"text"', '5', '[null]', '[5]', '[[]]', '[{}]', JSON.stringify({ messages: [row()] }), `[${JSON.stringify(row())},]`]) { assert.throws(() => readMessages(text), text.slice(0, 40)); check.sample() }
  assert.equal(read(row({ callsign: undefined, hex: 'C00101' }))[0]!.aircraftId, 'icao:c00101', 'an address in capitals'); assert.equal(read(row({ callsign: ' dal511 ' }))[0]!.callsign, 'DAL511'); check.sample(2)
  // 2,000 rows are taken, 2,001 are not.
  const many = (n: number) => Array.from({ length: n }, (_, i) => row({ text: `message ${i}` }))
  assert.equal(read(...many(2000)).length, 2000); assert.throws(() => read(...many(2001))); check.sample(2)
  // Cut, not refused.
  const [cut] = read(row({ source: `${'s'.repeat(70)}X`, text: `${'t'.repeat(500)}X`, callsign: 'ABCDEFGHIJKLM' }))
  assert.deepEqual([cut!.source, cut!.text, cut!.callsign], ['s'.repeat(70), 't'.repeat(500), 'ABCDEFGHIJKL']); check.sample(3)
  // Exact repeats once; one that differs in anything stays; oldest first.
  const mixed = read(row({ time: when(START + SEC) }), row(), row(), row({ kind: 'acars' }), row({ source: 'other' }), row({ hex: 'c00101' }), row({ time: when(START - SEC), text: 'first' }), row({ time: '2026-01-15T12:00:00-06:00' }))
  assert.deepEqual(mixed.map(({ t }) => t - START), [-SEC, 0, 0, 0, 0, SEC]); check.sample()
})

const LANDS: AircraftId = 'icao:c00101'
const flight = (id: AircraftId, direction: Movement['direction'], t: Ms, aliases: string[], more: Partial<Movement> = {}): Movement =>
  ({ id: `${id}.${t}.${direction}`, aircraftId: id, direction, partial: false, t, notBefore: t - 5 * SEC, since: t - 20 * MIN, end: t + 5 * MIN, aliases, ...(aliases[0] === undefined ? {} : { callsign: aliases[0] }), runway: '30L', simulated: false, ...more })

acceptance('COM-1', 'which messages belong to a flight, and when they show', { samples: 26 }, (check) => {
  const landing = flight(LANDS, 'arrival', START, ['DAL511']), later = flight(LANDS, 'departure', START + 60 * MIN, ['DAL512']), other = flight('icao:c00102', 'arrival', START + MIN, ['SWA612']), all = [landing, later, other]
  const message = (t: Ms, more: Partial<Message>): Message => ({ t, source: 's', kind: 'atc', text: 'x', ...more })
  const fits = (m: Message, movement = landing, among = all): boolean => messagesFor([m], movement, among).length === 1
  for (const [what, m, want] of [
    ['its address', message(START, { aircraftId: LANDS }), true], ['its callsign', message(START, { callsign: 'DAL511' }), true], ['both', message(START, { aircraftId: LANDS, callsign: 'DAL511' }), true],
    ['its address with another callsign', message(START, { aircraftId: LANDS, callsign: 'DAL999' }), false], ['its callsign with another address', message(START, { aircraftId: 'icao:c00102', callsign: 'DAL511' }), false],
    ['another flight', message(START, { callsign: 'SWA612' }), false], ['part of its callsign', message(START, { callsign: 'DAL51' }), false], ['the callsign of its later flight', message(START, { callsign: 'DAL512' }), false],
    // From 5 min before a landing to the end of the recording of it.
    ['5 min before', message(START - 5 * MIN, { callsign: 'DAL511' }), true], ['a moment earlier', message(START - 5 * MIN - 1, { callsign: 'DAL511' }), false], ['at the end', message(START + 5 * MIN, { callsign: 'DAL511' }), true], ['a moment later', message(START + 5 * MIN + 1, { callsign: 'DAL511' }), false],
  ] as const) { assert.equal(fits(m), want, what); check.sample() }
  assert.equal(fits(message(START + 58 * MIN, { aircraftId: LANDS }), later), true, '2 min before a take-off'); assert.equal(fits(message(START + 58 * MIN - 1, { aircraftId: LANDS }), later), false); check.sample(2)
  assert.equal(fits(message(START, { callsign: 'NWA511' }), { ...landing, aliases: ['DAL511', 'NWA511'] }), true, 'a callsign it had earlier'); check.sample()
  // Two flights that it could belong to: withheld from both.
  const twin = flight('icao:c00103', 'arrival', START + 3 * MIN, ['DAL511']), pair = [...all, twin]
  const both = message(START, { callsign: 'DAL511' })
  assert.deepEqual([fits(both, landing, pair), fits(both, twin, pair)], [false, false], 'ambiguous'); check.sample(2)
  assert.equal(fits(message(START - 3 * MIN, { callsign: 'DAL511' }), landing, pair), true, 'before the other one was there'); check.sample()
  assert.equal(fits(message(START, { callsign: 'DAL511', aircraftId: LANDS }), landing, pair), true, 'the address decides'); check.sample()
  assert.equal(fits(both, landing, [...all, { ...twin, simulated: true }]), true, 'a made-up flight is no rival'); check.sample()
  assert.equal(fits(both, { ...landing, simulated: true }, [{ ...landing, simulated: true }]), false, 'nor does a real message fit one'); check.sample()

  const thirty = Array.from({ length: 30 }, (_, i) => message(START + i * SEC, { callsign: 'DAL511', text: `m${i}` }))
  assert.deepEqual(messagesUpTo(thirty, START + 2 * SEC).map(({ text }) => text), ['m2', 'm1', 'm0'], 'newest first, up to and with now'); assert.deepEqual(messagesUpTo(thirty, START - 1), []); check.sample(2)
  const twenty = messagesUpTo(thirty, START + MIN).map(({ text }) => text)
  assert.deepEqual([twenty.length, twenty[0], twenty.at(-1)], [20, 'm29', 'm10']); check.sample()
  // The example is about this flight, inside its clip, and says of each line that it is one.
  for (const [movement, second] of [[landing, START - 80 * SEC], [later, START + 60 * MIN - 30 * SEC]] as const) {
    const example = exampleMessages(movement)
    const begins = movement === landing ? START - 5 * MIN : START + 58 * MIN
    assert.deepEqual(example.map(({ t, kind, example }) => [t, kind, example]), [[begins, 'acars', true], [second, 'atc', true], [movement.t + 10 * SEC, 'acars', true]]); check.sample()
  }
})
