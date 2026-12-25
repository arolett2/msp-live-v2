import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Batch, Bulletin, Kind, ScheduleRow, Source } from '@msp-live/model'
import { configureSources, createClaims, createVirtualClock, loadConfig } from '@msp-live/server'
import type { ClaimStanding, Claims, VirtualClock } from '@msp-live/server'
import { controlledSource, pushedSource } from '../../../tests/harness/sources.ts'
import { testPack } from '../../../tests/harness/test-app.ts'

const pack = testPack('testfield'), T0 = Date.UTC(2026, 0, 15, 18), MIN = 60_000
const poll = (id: string, kind: Kind, more: { staleAfterMs?: number } = {}): Source => controlledSource(() => ({}), { id, provides: [kind], ...more }).source
const stream = (id: string, kind: Kind): Source => pushedSource({ id, provides: [kind] }).source
interface Made { claims: Claims; clock: VirtualClock; send(source: string, batch: Batch): void; stand(changes?: Record<string, Partial<ClaimStanding>>): void }
const make = (sources: Source[], settings: object = {}): Made => {
  const { config } = loadConfig(JSON.stringify(settings), {}), clock = createVirtualClock(T0)
  const configured = configureSources(sources.map((source) => ({ folder: source.id, source })), config, {})
  const claims = createClaims({ pack, sources: configured, priority: config.priority, clock })
  const modes = new Map(sources.map((source) => [source.id, source.mode]))
  const stand: Made['stand'] = (changes = {}) => claims.setStandings(configured.map(({ source: { id, mode, provides }, enabled }) => ({ id, mode, provides, partial: false, active: enabled, working: enabled, ...changes[id] })))
  stand()
  return { claims, clock, stand, send: (source, batch) => claims.batch({ source, mode: modes.get(source) as 'poll' | 'stream', receivedAt: clock.now(), batch }) }
}
const row = (rowId: string, more: Partial<ScheduleRow> = {}): ScheduleRow => ({ rowId, direction: 'arrival', airlineCode: 'DL', flightNumber: Number(rowId), place: {}, scheduledAt: T0, state: 'scheduled', ...more })
const listed = ({ claims }: Made): string => {
  const claim = claims.schedule()
  return claim.state === 'ok' ? `${claim.source}: ${[...claim.index.keys()].sort().join(' ')}` : claim.state
}

test('of several listings the first in the priority list is used, then by id; a stale one is passed over', async () => {
  const plain = make([poll('b', 'schedule'), poll('a', 'schedule')])
  plain.send('b', { schedule: [row('1')] })
  assert.equal(listed(plain), 'b: DL1')
  plain.send('a', { schedule: [row('2')] })
  assert.equal(listed(plain), 'a: DL2')
  // A standby that is at rest again gives way to what is being asked.
  plain.stand({ a: { active: false, working: false } })
  assert.equal(listed(plain), 'b: DL1')

  const chosen = make([poll('b', 'schedule'), poll('a', 'schedule')], { priority: { schedule: ['b'] } })
  chosen.send('b', { schedule: [row('1')], readAt: T0 - 14 * MIN })
  chosen.send('a', { schedule: [row('2')] })
  assert.equal(listed(chosen), 'b: DL1')
  await chosen.clock.advance(MIN)
  assert.equal(listed(chosen), 'b: DL1', 'exactly 15 min old')
  await chosen.clock.advance(1)
  assert.equal(listed(chosen), 'a: DL2')
  await chosen.clock.advance(15 * MIN)
  assert.deepEqual(chosen.claims.schedule(), { state: 'stale', source: 'a', asOf: T0 }) // the newer of the two
})

test('why there is no listing: none, not answered yet, failing', () => {
  assert.equal(listed(make([poll('w', 'weather')])), 'source-off')
  assert.equal(listed(make([poll('a', 'schedule')], { sources: { a: { enabled: false } } })), 'source-off')
  const made = make([poll('a', 'schedule'), poll('b', 'schedule')])
  made.stand({ a: { working: false }, b: { working: false, starting: true } })
  assert.equal(listed(made), 'pending')
  made.stand({ a: { working: false }, b: { working: false } })
  assert.equal(listed(made), 'source-down')
})

test('a poll replaces what it said, a stream adds to it, and a batch without the kind says nothing about it', () => {
  const made = make([poll('a', 'schedule'), stream('s', 'schedule')])
  made.send('a', { schedule: [row('1'), row('2')] })
  made.send('a', { schedule: [row('2')] })
  assert.equal(listed(made), 'a: DL2')
  made.send('a', {})
  assert.equal(listed(made), 'a: DL2')
  made.send('a', { schedule: [] })
  assert.equal(listed(made), 'a: ')

  const live = make([stream('s', 'schedule')])
  live.send('s', { schedule: [row('1'), row('2'), row('9', { scheduledAt: T0 - 25 * 60 * MIN })] })
  live.send('s', { schedule: [row('3'), row('2', { state: 'cancelled' })] })
  assert.equal(listed(live), 's: DL1 DL3')
})

test('a plugin that says how long its answer lasts is taken at its word', async () => {
  const made = make([poll('a', 'schedule', { staleAfterMs: MIN }), poll('w', 'weather', { staleAfterMs: MIN })])
  made.send('a', { schedule: [row('1')] })
  made.send('w', { weather: { observedAt: T0, qnhHpa: 1000 } })
  await made.clock.advance(MIN)
  assert.deepEqual([listed(made), made.claims.weather()?.source], ['a: DL1', 'w'])
  await made.clock.advance(1)
  assert.deepEqual([listed(made), made.claims.weather()], ['stale', undefined])
})

test('weather counts from when it was observed, for 90 minutes; a stream does not go back', async () => {
  const report = { observedAt: T0 - 89 * MIN, qnhHpa: 1000 }, made = make([stream('w', 'weather')])
  made.stand({ w: { working: false, starting: true } })
  assert.deepEqual(made.claims.weatherReply(), { state: 'unknown', reason: 'pending' })
  made.send('w', { weather: report })
  made.send('w', { weather: { observedAt: report.observedAt - MIN, qnhHpa: 990 } })
  assert.deepEqual(made.claims.weather(), { source: 'w', report })
  assert.deepEqual(made.claims.weatherReply(), { state: 'known', value: report, basis: 'reported', source: 'w', asOf: report.observedAt })
  await made.clock.advance(MIN + 1)
  assert.equal(made.claims.weather(), undefined)
  assert.deepEqual(made.claims.weatherReply(), { state: 'unknown', reason: 'stale', asOf: report.observedAt })

  // One that answers and has no report is not down.
  const none = make([poll('w', 'weather')]), why = (standing: Partial<ClaimStanding>) => { none.stand({ w: standing }); return none.claims.weatherReply() }
  assert.deepEqual([why({}), why({ working: false }), why({ working: false, starting: true })], ['not-found', 'source-down', 'pending'].map((reason) => ({ state: 'unknown', reason })))
})

test('broadcasts: issued and updated under 90 minutes ago, and not in the future', () => {
  const said = (issued: number, updated = issued, channel: Bulletin['channel'] = 'arrival'): Bulletin => ({ channel, code: 'K', issuedAt: T0 + issued * MIN, updatedAt: T0 + updated * MIN, text: 'SAMPLE' })
  const made = make([poll('b', 'bulletins')])
  const codes = (bulletins: Bulletin[]): number => { made.send('b', { bulletins }); return made.claims.bulletins().bulletins.length }
  assert.deepEqual([[-89], [-90], [-95, -5], [1], [2]].map(([issued, updated]) => codes([said(issued!, updated)])), [1, 0, 0, 1, 0])
  assert.equal(made.claims.bulletins().bulletinsState, 'none-current')
  made.stand({ b: { working: false } })
  assert.equal(made.claims.bulletins().bulletinsState, 'source-down')
  const current = said(-10, -5)
  made.send('b', { bulletins: [current, said(-100)] })
  assert.deepEqual(made.claims.bulletins(), { bulletinsState: 'ok', bulletins: [{ value: current, basis: 'reported', source: 'b', asOf: current.updatedAt }] })
  assert.deepEqual(make([]).claims.bulletins(), { bulletinsState: 'source-off', bulletins: [] })
})

test("links: the airport's, then those of every source, without unsafe ones; and how old each content is", () => {
  const link = (id: string, url = `https://${id}.example/`) => ({ id, label: id, kind: 'page' as const, url, opensIn: 'tab' as const })
  const made = make([poll('b', 'links'), poll('a', 'links')])
  made.send('b', { links: [link('b1')], readAt: T0 - MIN })
  made.send('a', { links: [link('a1'), link('bad', 'javascript:alert(1)')], readAt: T0 + MIN })
  assert.deepEqual(made.claims.links(), [...pack.links, link('a1'), link('b1')])
  // Nothing is newer than its arrival.
  assert.deepEqual([made.claims.dataAt('b'), made.claims.dataAt('a'), made.claims.dataAt('c')], [T0 - MIN, T0, undefined])
})

test('a row of a stream is as old as when it was last sent, not as the last batch', async () => {
  const made = make([stream('s', 'schedule')])
  made.send('s', { schedule: [row('1'), row('2')] })
  await made.clock.advance(10 * MIN)
  made.send('s', { schedule: [row('2')] })
  const claim = made.claims.schedule()
  assert.ok(claim.state === 'ok')
  assert.deepEqual([claim.asOf, [...claim.saidAt!]], [T0 + 10 * MIN, [['1', T0], ['2', T0 + 10 * MIN]]])
  const polled = make([poll('a', 'schedule')])
  polled.send('a', { schedule: [row('1')] })
  assert.ok(!('saidAt' in polled.claims.schedule()))
})
