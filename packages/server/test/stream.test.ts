import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyStreamMessage } from '@msp-live/model'
import type { Flight, LivePicture, StreamMessage } from '@msp-live/model'
import { createStreamHub, createVirtualClock, decodeEvents, encodeEvent, STREAM } from '@msp-live/server'
import type { LiveContent, StreamSink } from '@msp-live/server'

const T0 = Date.UTC(2026, 0, 15, 18), SEC = 1000
const flight = (id: string): Flight => ({ aircraftId: `icao:${id}` }) as Flight
const content = (...ids: string[]): LiveContent => ({
  flights: new Map(ids.map((id) => [`icao:${id}` as const, flight(id)])),
  state: { counts: { arriving: 0, departing: 0, ground: 0, passing: ids.length, vehicle: 0 }, runwaysInUse: [], positions: { ok: true }, sources: [] },
})
const make = (onViewers: (open: number) => void = () => {}) => {
  const clock = createVirtualClock(T0), now = { content: content('a') }, viewers: number[] = []
  const hub = createStreamHub({
    clock, epoch: 'e1', envelope: () => ({ apiVersion: 1, airport: 'test', mode: 'live', serverNow: clock.now() }), content: () => now.content,
    onViewers(open) { viewers.push(open); onViewers(open) },
  })
  const add = (id: string): void => { now.content = content(...[...now.content.flights.values()].map((f) => f.aircraftId.slice(5)), id); hub.publish({ upsert: [flight(id)], remove: [], state: { counts: now.content.state.counts } }) }
  return { clock, hub, add, viewers }
}
const client = (onSend: () => void = () => {}) => {
  const at = { messages: [] as StreamMessage[], picture: undefined as LivePicture | undefined, behind: 0, closed: 0 }
  const sink: StreamSink = {
    send(text) {
      for (const message of decodeEvents(text).messages) {
        const applied = applyStreamMessage(at.picture, message)
        assert.equal(applied.needSnapshot, false, `${message.type} ${message.seq} after ${at.picture?.seq}`)
        at.messages.push(message); at.picture = applied.picture
      }
      onSend()
    },
    behindBytes: () => at.behind,
    close() { at.closed++ },
  }
  return { at, sink }
}
const said = (messages: StreamMessage[]): string[] => messages.map(({ type, seq }) => `${type} ${seq}`)

test('a snapshot at once with the number of the last message, then the same numbers for everyone', () => {
  const { hub, add } = make(), one = client(), two = client()
  hub.open(one.sink); add('b'); hub.open(two.sink); add('c')
  assert.deepEqual([said(one.at.messages), said(two.at.messages), hub.seq()], [['snapshot 0', 'delta 1', 'delta 2'], ['snapshot 1', 'delta 2'], 2])
  assert.deepEqual([...one.at.picture!.flights.keys()], ['icao:a', 'icao:b', 'icao:c'])
  assert.deepEqual(one.at.picture, two.at.picture)
})

test('a heartbeat 5 s after the last message, whatever it was; a snapshot is not one', async () => {
  const { hub, add, clock } = make(), one = client()
  hub.open(one.sink)
  await clock.advance(4 * SEC); add('b')
  await clock.advance(3 * SEC); hub.open(client().sink)
  await clock.advance(1999)
  assert.deepEqual(said(one.at.messages), ['snapshot 0', 'delta 1'])
  await clock.advance(5001)
  assert.deepEqual(one.at.messages.slice(2).map((m) => [m.type, m.seq, m.serverNow - T0]), [['heartbeat', 2, 9 * SEC], ['heartbeat', 3, 14 * SEC]])
})

test('viewers are counted once each, and closing ends them once and stops the heartbeat', async () => {
  const { hub, add, clock, viewers } = make(), one = client(), two = client()
  const stop = hub.open(one.sink), stopTwo = hub.open(two.sink)
  stop(); stop()
  assert.deepEqual([viewers, hub.viewers(), one.at.closed], [[1, 2, 1], 1, 0])
  hub.close(); hub.close(); stopTwo(); add('b')
  await clock.advance(60 * SEC)
  assert.deepEqual([viewers, two.at.closed, said(two.at.messages), clock.pendingTimers()], [[1, 2, 1, 0], 1, ['snapshot 0'], 0])
  const late = client()
  hub.open(late.sink)()
  assert.deepEqual([late.at.closed, late.at.messages.length, hub.viewers()], [1, 0, 0])
})

test('a client 2 MB behind is let go before more is sent; the others get the message before anything newer', () => {
  // Losing a viewer sets off another message, as a change in the sources could.
  let react = false
  const { hub, add, viewers } = make(() => { if (react) { react = false; add('z') } }), slow = client(), near = client(), well = client()
  const stop = hub.open(slow.sink)
  hub.open(near.sink); hub.open(well.sink)
  slow.at.behind = STREAM.maxBehindBytes; near.at.behind = STREAM.maxBehindBytes - 1
  react = true
  add('b')
  stop()
  assert.deepEqual([slow.at.closed, said(slow.at.messages), near.at.closed, viewers], [1, ['snapshot 0'], 0, [1, 2, 3, 2]])
  for (const { at } of [near, well]) assert.deepEqual(said(at.messages), ['snapshot 0', 'delta 1', 'delta 2'])
})

test('a client that connects or leaves while a message goes out gets each number once', () => {
  const { hub, add } = make(), newcomer = client(), leaving = client()
  let stop = (): void => {}, first = true
  const one = client(() => { if (one.at.messages.length === 2 && first) { first = false; hub.open(newcomer.sink); stop() } })
  hub.open(one.sink)
  stop = hub.open(leaving.sink)
  add('b'); add('c')
  assert.deepEqual([said(newcomer.at.messages), said(leaving.at.messages)], [['snapshot 1', 'delta 2'], ['snapshot 0']])
})

test('an event is one block, and a part of one is kept for later', () => {
  const message = { type: 'delta', epoch: 'e1', seq: 3, remove: ['icao:a'], note: 'two\n\nlines' } as unknown as StreamMessage, text = encodeEvent(message)
  assert.match(text, /^event: message\nid: e1\.3\ndata: \{[^\n]*\}\n\n$/)
  assert.deepEqual(decodeEvents(text + text.slice(0, -1)), { messages: [message], rest: text.slice(0, -1) })
  assert.deepEqual(decodeEvents(''), { messages: [], rest: '' })
})
