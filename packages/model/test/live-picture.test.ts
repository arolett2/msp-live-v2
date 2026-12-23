import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyStreamMessage } from '@msp-live/model'
import type { Counts, Flight, LivePicture, StreamMessage } from '@msp-live/model'

const envelope = { apiVersion: 1, airport: 'test', mode: 'live' } as const
const counts: Counts = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
const flight = (id: string): Flight => ({ aircraftId: `icao:${id}` }) as Flight
const snapshot: StreamMessage = { type: 'snapshot', ...envelope, serverNow: 1, epoch: 'e1', seq: 4, counts, runwaysInUse: [], positions: { ok: true }, sources: [], clockHeld: true, flights: [flight('a'), flight('b')] }
const delta = (seq: number, more: object = {}): StreamMessage => ({ type: 'delta', ...envelope, serverNow: 2, epoch: 'e1', seq, upsert: [], remove: [], ...more })
const start = (): LivePicture => applyStreamMessage(undefined, snapshot).picture!

test('a picture holds no part of the message that is not state', () => {
  const after = applyStreamMessage(start(), delta(5, { upsert: [flight('c')], remove: ['icao:a'] })).picture!
  for (const picture of [start(), after]) for (const name of ['type', 'upsert', 'remove']) assert.ok(!(name in picture), name)
  assert.deepEqual([...after.flights.keys()], ['icao:b', 'icao:c'])
  assert.equal(after.clockHeld, true) // no delta can say otherwise
})

test('flights that did not change keep their map and their objects', () => {
  const before = start()
  assert.equal(applyStreamMessage(before, delta(5, { counts: { ...counts, ground: 1 } })).picture!.flights, before.flights)
  const after = applyStreamMessage(before, delta(5, { remove: ['icao:a'] })).picture!
  assert.notEqual(after.flights, before.flights)
  assert.equal(after.flights.get('icao:b'), before.flights.get('icao:b'))
  assert.equal(before.flights.size, 2)
})

test('only the next number of the same run is applied; an older one is ignored, anything else asks for a snapshot', () => {
  const before = start()
  for (const [message, needSnapshot] of [[delta(4), false], [delta(1), false], [delta(6), true], [delta(5, { epoch: 'e2' }), true], [delta(1, { epoch: 'e2' }), true]] as const) {
    const applied = applyStreamMessage(before, message)
    assert.deepEqual([applied.picture === before, applied.needSnapshot], [true, needSnapshot])
  }
  assert.deepEqual(applyStreamMessage(undefined, delta(1)), { picture: undefined, needSnapshot: true })
})
