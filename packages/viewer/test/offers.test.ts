// What is offered when it is quiet, and what the replay button does when there is nothing to play. Invented numbers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HistoryIndex, Ms } from '@msp-live/model'
import type { StoreState } from '@msp-live/viewer'
import { chipButtonWords, createReplayActions, offerNow } from '../src/replay/offers.ts'

const MIN = 60_000, NOON = Date.UTC(2026, 0, 15, 18), pack = { timeZone: 'America/Chicago', quietHours: { from: '22:00', to: '06:30' } }
const index = (simulatedFrames = 0): HistoryIndex => ({
  apiVersion: 1, airport: 'kxyz', mode: 'live', serverNow: NOON, enabled: true, from: NOON - 150 * MIN, to: NOON - 70 * MIN, frames: 9, simulatedFrames, movements3h: 5,
  buckets: [{ t: NOON - 120 * MIN, arrivals: 3, departures: 2 }],
})
const state = (more: object): StoreState => ({ pack, live: { positions: { ok: true, lastOkAt: NOON }, counts: { arriving: 0, departing: 0 } }, ...more }) as unknown as StoreState

test('the chip has the times of the busiest hour at the airport, and says when it was made up', () => {
  const real = state({ history: index() }), offer = offerNow(real, NOON)!
  assert.equal(chipButtonWords(offer, real), 'Replay 10:00–10:50 (5 movements)') // the recording ends within that hour
  const made = state({ history: index(9) })
  assert.equal(chipButtonWords(offer, made), 'Replay 10:00–10:50 (5 movements) · simulated')
  const night = state({}), rush = offerNow(night, NOON + 10 * 60 * MIN)!
  assert.deepEqual([rush.kind, chipButtonWords(rush, night)], ['simulated-rush', 'Simulated rush (synthetic)'])
})

test('nothing is offered during a replay, before the first data, by day without a recording, or while anything moves', () => {
  const night: Ms = NOON + 12 * 60 * MIN
  assert.ok(offerNow(state({}), night))
  for (const [more, now] of [[{ replay: {} }, night], [{ live: undefined }, night], [{ live: { positions: { ok: false }, counts: { arriving: 0, departing: 0 } } }, night], [{}, NOON],
    [{ live: { positions: { lastOkAt: NOON }, counts: { arriving: 0, departing: 1 } } }, night]] as const) assert.equal(offerNow(state(more), now), undefined, JSON.stringify(more))
})

function make({ opens, frames = 0, enabled = true }: { opens: () => Promise<boolean>; frames?: number; enabled?: boolean }) {
  const said: [string, string[]][] = [], did: string[] = [], store: { state: StoreState } = { state: state({}) }
  const actions = createReplayActions({
    store, api: { historyIndex: async () => ({ ...index(), frames, enabled }) },
    replay: { open: () => { did.push('open'); return opens() }, close: () => { did.push('close') } },
    say: (message, offers) => said.push([message, offers.map(({ id }) => id)]),
  })
  return { said, did, store, actions }
}

test('it says why nothing plays, and offers the rush only when nothing is recorded', async () => {
  const none = make({ opens: async () => false })
  await none.actions.toggle()
  assert.deepEqual(none.said, [['No traffic has been recorded yet. The server records while it runs.', ['simulated-rush']]])
  const off = make({ opens: async () => false, enabled: false })
  await off.actions.toggle()
  assert.match(off.said[0]![0], /^No traffic has been recorded yet\. Recording is switched off/)
  const overtaken = make({ opens: async () => false, frames: 9 })
  await overtaken.actions.toggle()
  assert.deepEqual(overtaken.said, [], 'a clip was opened meanwhile')
  const gone = make({ opens: async () => { throw new Error('gone') } })
  await gone.actions.toggle()
  assert.deepEqual(gone.said, [['Flight history unavailable. Check that the server is running.', []]])
})

test('pressed twice it opens once; pressed in a replay it closes', async () => {
  let opened = (_: boolean): void => {}
  const one = make({ opens: () => new Promise((resolve) => { opened = resolve }) }), first = one.actions.toggle()
  await one.actions.toggle()
  assert.equal(one.actions.opening, true, 'a rush takes the server seconds to make')
  opened(true)
  await first
  assert.equal(one.actions.opening, false)
  one.store.state = state({ replay: {} })
  await one.actions.toggle()
  assert.deepEqual([one.did, one.said], [['open', 'close'], []])
})
