import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceHealth } from '@msp-live/model'
import { createRecoveryWatch, feedStatus, isWaiting } from '@msp-live/viewer'
import type { StoreState } from '@msp-live/viewer'

const NOW = 1_800_000_000_000, S = 1000, MIN = 60 * S
const source = (name: string, more: Partial<SourceHealth> = {}): SourceHealth => ({
  id: name.toLowerCase(), name, provides: ['positions'], state: 'ok', lastOkAt: NOW, consecutiveFailures: 0, requestsToday: 1, clockSuspect: false, attribution: name, ...more,
})
const failed = (name: string, more: Partial<SourceHealth> = {}) => source(name, { state: 'failing', lastError: 'timeout', ...more })
// As the server puts it together: one good source is enough.
const stateWith = (sources: SourceHealth[], more: Partial<Record<'connection' | 'replay' | 'simulated', unknown>> = {}): StoreState => {
  const givers = sources.filter(({ provides }) => provides.includes('positions')), good = givers.flatMap(({ lastOkAt }) => lastOkAt ?? []), retry = givers.flatMap(({ retryAt }) => retryAt ?? [])
  const positions = { ok: givers.some(({ state }) => state === 'ok'), ...(good.length ? { lastOkAt: Math.max(...good) } : {}), ...(retry.length ? { retryAt: Math.min(...retry) } : {}) }
  return { connection: { state: 'open' }, live: { sources, positions, simulated: false, ...('simulated' in more ? { simulated: true } : {}) }, ...more } as unknown as StoreState
}
const line = (state: StoreState, now = NOW) => { const { level, text } = feedStatus(state, now); return [level, text] }

test('live under 6 s, delayed under 20 s, then no update, in seconds up to 90', () => {
  const state = stateWith([source('North'), source('Gone', { lastOkAt: NOW - 21 * S }), source('South', { lastOkAt: NOW - 19 * S })])
  assert.deepEqual(line(state, NOW + 200), ['live', 'Live · updated 0.2s ago · North + South'])
  assert.deepEqual(line(state, NOW + 5999)[0], 'live')
  assert.deepEqual(line(state, NOW + 6 * S), ['delayed', 'Delayed · last update 6s ago'])
  assert.deepEqual(line(stateWith([failed('North')]), NOW + 20 * S), ['old', 'No update for 20 s'])
  assert.deepEqual(line(stateWith([failed('North')]), NOW + 89 * S), ['old', 'No update for 89 s'])
  assert.deepEqual(line(stateWith([failed('North')]), NOW + 150 * S), ['old', 'No update for 3 min'])
  assert.deepEqual(line(stateWith([source('Scenario')], { simulated: true }), NOW + 40), ['live', 'Simulated · updated 0.0s ago'])
  assert.deepEqual(line(stateWith([source('North')]), NOW - 300), ['live', 'Live · updated 0.0s ago · North'], 'never a negative age')
})

test('before the first answer: connecting, then no data yet', () => {
  assert.deepEqual(line({ connection: { state: 'connecting' } } as StoreState), ['connecting', 'Connecting…'])
  const { lastOkAt: _, ...never } = source('North', { state: 'starting' })
  assert.deepEqual(line(stateWith([never])), ['connecting', 'Connecting…'])
  const { text, banner, failing } = feedStatus(stateWith([{ ...never, state: 'failing', lastError: 'timeout', retryAt: NOW + 4200 }]), NOW)
  assert.equal(text, 'No data yet')
  assert.deepEqual(banner, { kind: 'sources-failing', text: 'Live feeds not responding – no data yet · retrying in 5s', tooltip: 'Details: North timed out' })
  assert.equal(failing, false, 'there is nothing to hold')
})

test('the banner comes after 10 s, counts down, and keeps the kind of error in its tooltip', () => {
  const state = stateWith([failed('North', { retryAt: NOW + 25 * S }), failed('South', { lastOkAt: NOW - 5 * S, retryAt: NOW + 40 * S, lastError: 'network' })])
  assert.equal(feedStatus(state, NOW + 10 * S).banner, undefined)
  const { banner, failing } = feedStatus(state, NOW + 12 * S)
  assert.equal(failing, true)
  assert.equal(banner?.text, 'Live feeds not responding – showing last known positions · retrying in 13s')
  assert.equal(banner.tooltip, 'Details: North timed out, South could not be reached · last good data 12 s ago')
  assert.match(feedStatus(state, NOW + 26 * S).banner!.text, /retrying in 0s$/, 'the attempt is under way')
  // A source that is asked every 15 s has not failed after 10.
  assert.deepEqual([feedStatus(stateWith([source('Slow')]), NOW + 12 * S).banner, feedStatus(stateWith([source('Slow')]), NOW + 12 * S).failing], [undefined, false])
})

test('a lost server is not blamed on the sources', () => {
  const lost = (state: string) => stateWith([source('North')], { connection: { state, lastMessageAt: NOW, retryAt: NOW + 20 * S } })
  assert.equal(feedStatus(lost('lost'), NOW + 9 * S).banner, undefined)
  const { banner, failing } = feedStatus(lost('lost'), NOW + 13 * S)
  assert.deepEqual([banner?.kind, banner?.text, failing], ['server-lost', 'Lost contact with the server – showing last known positions · retrying in 7s', true])
  // Its sources were failing before: what is wrong now is the server.
  assert.equal(feedStatus({ ...stateWith([failed('North')]), connection: { state: 'lost' } }, NOW + MIN).banner?.kind, 'server-lost')
  const never = feedStatus({ connection: { state: 'lost', retryAt: NOW + 2 * S } } as StoreState, NOW)
  assert.deepEqual([never.text, never.banner?.text], ['No data yet', 'Lost contact with the server – no data yet · retrying in 2s'])
})

test('a tab that is shown again has not lost its server while the stream opens', () => {
  const state = stateWith([source('North')], { connection: { state: 'connecting', lastMessageAt: NOW } })
  const { banner, failing, text } = feedStatus(state, NOW + 25 * S)
  assert.deepEqual([banner, failing, text], [undefined, false, 'No update for 25 s'])
})

test('bad rows are said for 15 s, the newest, and only while positions come in', () => {
  const rejected = (count: number, at: number) => ({ rejectedRows: { count, at, sample: `row ${count}` } })
  const state = stateWith([source('North', rejected(3, NOW - 5 * S)), source('South', rejected(1, NOW)), source('Listing', { provides: ['schedule'], ...rejected(9, NOW + 1) })])
  assert.deepEqual(feedStatus(state, NOW + 100).banner, { kind: 'bad-rows', text: 'Bad data from feed – 1 entry skipped', tooltip: 'Details: South: row 1' })
  assert.equal(feedStatus(stateWith([source('North', rejected(3, NOW))]), NOW + S).banner?.text, 'Bad data from feed – 3 entries skipped')
  assert.equal(feedStatus(state, NOW + 15 * S).banner, undefined)
  assert.equal(feedStatus(stateWith([failed('North', rejected(3, NOW + 5 * S))]), NOW + 12 * S).banner?.kind, 'sources-failing')
})

test('the schedule is missed when it is switched on and has no copy under 15 min old', () => {
  const NOTE = ' · flight schedule unavailable, routes are estimates'
  const { lastOkAt: _, ...listing } = source('Listing', { provides: ['schedule'] })
  const noted = (more: Partial<SourceHealth>, now = NOW) => feedStatus(stateWith([source('North'), { ...listing, ...more }]), now).text.endsWith(NOTE)
  assert.equal(noted({ dataAt: NOW - 14 * MIN }), false)
  assert.equal(noted({ dataAt: NOW - 14 * MIN, state: 'failing' }), false, 'the last copy still serves')
  assert.equal(noted({ dataAt: NOW - 15 * MIN - 1 }), true)
  assert.equal(noted({ state: 'failing' }), true)
  for (const state of ['off', 'standby', 'starting'] as const) assert.equal(noted({ state }), false, state)
  assert.equal(noted({ state: 'failing' }, NOW + 21 * S), false, 'only beside a live line')
  assert.equal(feedStatus(stateWith([source('North'), { ...listing, state: 'failing' }], { simulated: true }), NOW).text, 'Simulated · updated 0.0s ago')
})

test('the tooltip of the line has what is wrong with a source, also while another one works', () => {
  const tooltip = (...sources: SourceHealth[]) => feedStatus(stateWith(sources), NOW).tooltip
  assert.equal(tooltip(source('North')), 'Flight data feed status')
  assert.equal(tooltip(source('North', { clockSuspect: true }), failed('South')), 'Last error: South timed out · the clock of North seems wrong')
  assert.equal(tooltip(source('North', { lastError: 'timeout' })), 'Flight data feed status', 'an error that is over')
})

test('a replay is never failing', () => {
  const state = { ...stateWith([failed('North')]), replay: {} } as StoreState
  assert.deepEqual(feedStatus(state, NOW + 5 * MIN), { level: 'replay', text: 'Replay · recorded traffic, not live', tooltip: 'Flight data feed status', failing: false })
})

test('it waits until the first good positions and after 10 s without, but never in a replay', () => {
  const { lastOkAt: _, ...never } = failed('North')
  assert.deepEqual([{} as StoreState, stateWith([never]), stateWith([failed('North', { lastOkAt: NOW - 11 * S })])].map((state) => isWaiting(state, NOW)), [true, true, true])
  assert.deepEqual([stateWith([source('North')]), stateWith([never], { replay: {} })].map((state) => isWaiting(state, NOW)), [false, false])
})

test('recovery: once, for the first good positions after more than 10 s without', () => {
  const at = (lastOkAt: number, replay?: object) => stateWith([source('North', { lastOkAt })], replay ? { replay } : {})
  const watch = createRecoveryWatch(), next = (state: StoreState, jump = false) => watch.next(state, NOW, jump)
  assert.equal(next(at(NOW)), false, 'the first picture of all')
  assert.equal(next(at(NOW + 10 * S)), false)
  assert.deepEqual([next(at(NOW + 21 * S)), next(at(NOW + 21 * S)), next(at(NOW + 23 * S))], [true, false, false])
  assert.equal(next(at(NOW + 60 * S), true), false, 'a hidden tab jumps')
  assert.equal(next(at(NOW + 62 * S)), false, 'and that was it')
  assert.equal(next(at(NOW + 90 * S, {})), false, 'not in a replay')
  assert.equal(next(at(NOW + 92 * S)), false)
})
