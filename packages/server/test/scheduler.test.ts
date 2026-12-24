// What the acceptance tests SRC-2, SRC-3, SRC-5 and SRC-7 leave out: the corners where one of our requests could go out
// too early, uncounted or twice. Times are on the virtual clock; the web is invented.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { RequestListener, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import { createMemoryStorage, createRequestCounts, createScheduler, createVirtualClock, retryAfterMs, systemClock } from '@msp-live/server'
import type { ConfiguredSource, LookupOutcome } from '@msp-live/server'
import type { Batch, Clock, LookupSource, PollSource, SourceContext } from '@msp-live/model'
import { MINUTE, SECOND, START, TERMS, ask, configured, gaps, runScheduler, streamSource, urlOf, webSource } from '../../../tests/fixtures/scheduler.ts'
import type { Run, RunOptions } from '../../../tests/fixtures/scheduler.ts'
import { createFakeFetch } from '../../../tests/harness/fake-fetch.ts'
import type { FakeReply } from '../../../tests/harness/fake-fetch.ts'
import { testPack } from '../../../tests/harness/test-app.ts'

const good: FakeReply = { body: { positions: [] }, afterMs: 100 }
const refused = (seconds: number, status = 429): FakeReply => ({ status, headers: { 'Retry-After': String(seconds) }, afterMs: 100 })
const times = (run: Run, id: string): number[] => run.web.requests(new RegExp(`//${id}\\.`)).map((r) => r.at - START)
const answers = (reply: FakeReply | ((nth: number) => FakeReply)): Pick<RunOptions, 'web'> =>
  ({ web: (web) => { web.on(/./, (_, nth) => typeof reply === 'function' ? reply(nth) : reply) } })

function lookupSource(limits: Partial<LookupSource['limits']> = {}, lookup?: LookupSource['lookup']): LookupSource {
  return {
    interfaceVersion: 1, id: 'routes', name: 'routes', mode: 'lookup', provides: ['route'], terms: TERMS, cache: { foundMs: 1, unknownMs: 1, errorMs: 1 },
    limits: { minRequestGapMs: 0, maxConcurrent: 2, timeoutMs: 6000, ...limits },
    lookup: lookup ?? (async (ctx, { callsign }) => { const reply = await ctx.fetch(`https://routes.example/${callsign}`); if (!reply.ok) throw new Error('no'); return { unknown: true } }),
  }
}

test('a plugin that asks again after a 429, or hides it, does not get through', async (t) => {
  for (const [name, poll] of Object.entries<PollSource['poll']>({
    'asks again': async (ctx) => { for (;;) { const reply = await ctx.fetch(urlOf('feed')); if (reply.ok) return { positions: [] } } },
    'catches it': async (ctx) => { await ctx.fetch(urlOf('feed')).catch(() => {}); return { positions: [] } },
    'has more pages queued': async (ctx) => { await Promise.all([1, 2, 3, 4].map(() => ctx.fetch(urlOf('feed')))); return { positions: [] } },
  })) await t.test(name, async () => {
    const run = await runScheduler([configured(webSource('feed', { poll, limits: { minRequestGapMs: 0 } }))], answers(refused(600)))
    await run.clock.advance(599 * SECOND)
    assert.deepEqual(times(run, 'feed'), [0])
    assert.deepEqual([run.health('feed').state, run.health('feed').lastError, run.batches.length], ['resting', 'rate-limited', 0])
    run.scheduler.stop()
  })
})

test('new settings and a made-up outage do not shorten a Retry-After or the gap', async () => {
  const run = await runScheduler([configured(webSource('feed', { limits: { minRequestGapMs: 1500 } }))], answers((nth) => nth === 3 ? refused(600) : good))
  await run.clock.advance(100)
  run.scheduler.setConfig('feed', { a: 1 })
  await run.clock.advance(1499 - 100)
  assert.deepEqual(times(run, 'feed'), [0])
  await run.clock.advance(2100)
  assert.deepEqual(times(run, 'feed'), [0, 1500, 3000])
  await run.clock.advance(1000)
  run.scheduler.setConfig('feed', { a: 2 })
  run.scheduler.setOutage({ failing: true }); run.scheduler.setOutage({ failing: false })
  assert.equal(run.health('feed').state, 'resting')
  await run.clock.advance(590 * SECOND)
  assert.equal(times(run, 'feed').length, 3)
  await run.clock.advance(15 * SECOND)
  assert.ok(times(run, 'feed').length > 3)
  run.scheduler.stop()
})

test('setConfig starts over with a new object and gives up what was running', async () => {
  const seen: SourceContext[] = []
  const run = await runScheduler([configured(webSource('feed', { poll: (ctx) => { seen.push(ctx); return seen.length === 1 ? new Promise<Batch>(() => {}) : Promise.resolve({ positions: [] }) } }), { config: { a: 1, b: 2 } })])
  run.scheduler.setConfig('feed', { a: 3 })
  await run.clock.settle()
  assert.deepEqual(seen.map((ctx) => ctx.config), [{ a: 1, b: 2 }, { a: 3, b: 2 }])
  assert.equal(seen[0]!.signal.aborted, true)
  assert.deepEqual([run.health('feed').state, run.batches.length], ['ok', 1])
  assert.throws(() => run.scheduler.setConfig('other', {}), /other/)
  run.scheduler.stop()
})

test('a daily limit reached in the middle of a poll ends it, and no request goes out until the next UTC day', async () => {
  const paged = webSource('feed', { limits: { perDay: 5, minRequestGapMs: 0 }, async poll(ctx) { for (let i = 0; i < 3; i++) await ask(ctx, urlOf('feed')); return { positions: [] } } })
  const run = await runScheduler([configured(paged)], answers(good))
  await run.clock.advance(MINUTE)
  assert.equal(times(run, 'feed').length, 5)
  assert.deepEqual([run.batches.length, run.health('feed').state, run.health('feed').retryAt], [1, 'resting', Date.parse('2026-01-16T00:00:00Z')])
  run.scheduler.stop()
  // Not even the poll at the start of a server that was started again.
  const again = await runScheduler([configured(paged), configured(webSource('spare'), { standby: true })], { ...answers(good), storage: run.storage })
  await again.clock.advance(SECOND)
  assert.equal(times(again, 'feed').length, 0)
  assert.equal(again.health('feed').state, 'resting')
  assert.ok(times(again, 'spare').length > 0, 'and its standby takes over')
  again.scheduler.stop()
})

test('a request that cannot be written down is not made', async () => {
  const storage = { ...createMemoryStorage(), write: () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }) } }
  const run = await runScheduler([configured(webSource('feed', { limits: { perDay: 5 } })), configured(webSource('free'))], { ...answers(good), storage })
  await run.clock.advance(MINUTE)
  assert.deepEqual([times(run, 'feed').length, run.health('feed').state], [0, 'failing'])
  assert.equal(run.health('free').state, 'ok')
  run.scheduler.stop()
})

test('lookups: two at once, and after a failure those that wait are not sent', async () => {
  const run = await runScheduler([configured(lookupSource())], answers({ status: 500, afterMs: 100 }))
  const asked = ['A1', 'A2', 'A3', 'A4', 'A5'].map((c) => run.scheduler.lookup('routes', c))
  await run.clock.advance(SECOND)
  assert.deepEqual(await Promise.all(asked), Array.from({ length: 5 }, () => ({ failed: true })))
  assert.equal(run.web.requests().length, 2)
  assert.deepEqual([run.health('routes').consecutiveFailures, run.health('routes').state], [1, 'failing'], 'one trouble, counted once')
  assert.deepEqual(await run.scheduler.lookup('routes', 'A6'), { failed: true })
  assert.equal(run.web.requests().length, 2, 'nor is a new one within the 5 s')
  await run.clock.advance(5 * SECOND)
  void run.scheduler.lookup('routes', 'A7')
  assert.equal(run.web.requests().length, 3)
  run.scheduler.stop()
})

test('lookups: a Retry-After holds although another answer comes in after it', async () => {
  const run = await runScheduler([configured(lookupSource())], { web(web) { web.on(/A1$/, refused(600)); web.on(/A2$/, { body: {}, afterMs: 300 }); web.on(/A3$/, { body: {} }) } })
  const first = run.scheduler.lookup('routes', 'A1'), second = run.scheduler.lookup('routes', 'A2')
  await run.clock.advance(400)
  assert.deepEqual([await first, await second], [{ failed: true }, { unknown: true }])
  assert.deepEqual([run.health('routes').state, run.scheduler.standings()[0]!.working], ['resting', false])
  await run.clock.advance(599 * SECOND)
  assert.deepEqual(await run.scheduler.lookup('routes', 'A3'), { failed: true })
  await run.clock.advance(SECOND)
  assert.deepEqual(await run.scheduler.lookup('routes', 'A3'), { unknown: true })
  assert.equal(run.health('routes').state, 'ok')
  run.scheduler.stop()
})

test('lookups: an answer to an older question does not end the wait after a failure', async () => {
  const run = await runScheduler([configured(lookupSource())], { web(web) { web.on(/A1$/, { status: 500 }); web.on(/A2$/, { body: {}, afterMs: 300 }) } })
  void run.scheduler.lookup('routes', 'A1')
  const second = run.scheduler.lookup('routes', 'A2')
  await run.clock.advance(400)
  assert.deepEqual([await second, run.health('routes').state, run.health('routes').consecutiveFailures], [{ unknown: true }, 'failing', 1])
  run.scheduler.stop()
})

test('lookups: a route is taken in its own shape only', async () => {
  const say = async (value: unknown): Promise<LookupOutcome> => {
    const run = await runScheduler([configured(lookupSource({}, async () => ({ found: value }) as never))]), answer = await run.scheduler.lookup('routes', 'A1')
    run.scheduler.stop()
    return answer
  }
  const route = { callsign: 'A1', airline: 'Sample Air', origin: { iata: 'BBB', icao: 'XBBB' }, destination: { name: 'Elsewhere' } }
  assert.deepEqual(await say(route), { found: route })
  assert.deepEqual(await say({ callsign: 'A1', airline: 7, origin: 'BBB', destination: { iata: 5, city: 'Town' }, extra: 1 }), { found: { callsign: 'A1', destination: { city: 'Town' } } })
  for (const none of [{}, [], { callsign: 7 }]) assert.deepEqual(await say(none), { failed: true }, JSON.stringify(none))
})

test('lookups: an answer that is none, a hang, and a source that is off', async () => {
  const cases: [LookupSource['lookup'], string][] = [[async () => ({}) as LookupOutcome as never, 'bad-payload'], [() => new Promise(() => {}), 'timeout'], [() => { throw new Error('x') }, 'plugin-error']]
  for (const [lookup, word] of cases) {
    const run = await runScheduler([configured(lookupSource({}, lookup))])
    const answer = run.scheduler.lookup('routes', 'A1')
    await run.clock.advance(6 * SECOND)
    assert.deepEqual([await answer, run.health('routes').lastError], [{ failed: true }, word])
    run.scheduler.stop()
  }
  const off = await runScheduler([configured(lookupSource(), { enabled: false })])
  assert.deepEqual([await off.scheduler.lookup('routes', 'A1'), off.health('routes').state], [{ failed: true }, 'off'])
  await assert.rejects(off.scheduler.lookup('other', 'A1'), /other/)
})

test('an outage: failures without requests, its own countdown, and back at once', async () => {
  const run = await runScheduler([configured(webSource('feed')), configured(streamSource('push', async (ctx, emit) => { emit({ positions: [] }); await new Promise((done) => ctx.signal.addEventListener('abort', done)) }))], answers(good))
  await run.clock.advance(3 * SECOND)
  run.scheduler.setOutage({ failing: true, retryInMs: 30_000 })
  const now = run.clock.now(), before = times(run, 'feed').length
  for (const id of ['feed', 'push']) assert.deepEqual([run.health(id).state, run.health(id).lastError, run.health(id).retryAt], ['failing', 'network', now + 30_000])
  await run.clock.advance(5 * MINUTE)
  assert.equal(times(run, 'feed').length, before)
  run.scheduler.setOutage({ failing: false })
  await run.clock.advance(100)
  assert.deepEqual([run.health('feed').state, run.health('push').state], ['ok', 'ok'])
  run.scheduler.setOutage({ failing: true, retryInMs: 0 }) // must not run for ever at one moment
  run.scheduler.setOutage({ source: 'feed', failing: false })
  assert.equal(run.health('push').state, 'failing')
  assert.throws(() => run.scheduler.setOutage({ source: 'other', failing: true }), /other/)
  run.scheduler.stop()
})

test('standings are told before the batch of the same attempt, and only when they change', async () => {
  const order: string[] = [], clock = createVirtualClock(START), web = createFakeFetch(clock)
  web.on(/./, good)
  const scheduler = createScheduler({
    sources: [configured(webSource('feed'))], pack: testPack('testfield'), clock, fetch: web.fetch, counts: createRequestCounts(undefined, clock), pollWhenIdle: true, log: () => {},
    onStandings: ([feed]) => { order.push(`working ${feed!.working}`) }, onBatch: () => { order.push('batch') },
  })
  scheduler.start(); scheduler.setViewers(1)
  await clock.advance(3 * SECOND)
  assert.deepEqual(order, ['working true', 'batch', 'batch'])
  scheduler.stop(); scheduler.stop()
  assert.equal(clock.pendingTimers(), 0, 'nothing is left behind')
  scheduler.setViewers(1); scheduler.setViewers(0)
  await clock.advance(MINUTE)
  assert.equal(order.length, 3)
})

test('a fault of the app is logged, and is neither blamed on the plugin nor the end of the polling', async () => {
  const clock = createVirtualClock(START), web = createFakeFetch(clock), log: string[] = []
  web.on(/./, good)
  let batches = 0
  const scheduler = createScheduler({
    sources: [configured(webSource('feed'))], pack: testPack('testfield'), clock, fetch: web.fetch, counts: createRequestCounts(undefined, clock), pollWhenIdle: true,
    log: (line) => { log.push(line) }, onStandings: () => {}, onBatch: () => { batches++; throw new Error('ours') },
  })
  scheduler.start(); scheduler.setViewers(1)
  await clock.advance(5 * SECOND)
  assert.deepEqual([batches, scheduler.health()[0]!.state], [3, 'ok'])
  // Its message and its folder stay out: either can say where our files are.
  assert.equal(log.length, 3)
  for (const line of log) assert.match(line, /^the batch of feed could not be used: Error at scheduler\.test\.ts:\d+$/)
  scheduler.stop()
})

test('bad rows and the age of the content are in the health; no secret or address is, nor in the log', async () => {
  const log: string[] = [], clock = createVirtualClock(START), web = createFakeFetch(clock)
  const secrets = ['key', 'key and more']
  let nth = 0
  const source = webSource('feed', { async poll(ctx) {
    ctx.log('with key and more\nat https://user:pw@feed.example/x?y')
    if (++nth === 2) return { positions: [] }
    if (nth === 3) throw new Error('GET https://feed.example/?k=key%20and%20more failed')
    return { readAt: START - 5000, positions: [], rejected: { count: 2, sample: 'row https://feed.example/key' } }
  } })
  const scheduler = createScheduler({ sources: [configured(source, { secrets })], pack: testPack('testfield'), clock, fetch: web.fetch, counts: createRequestCounts(undefined, clock), pollWhenIdle: true, log: (line) => { log.push(line) }, onStandings: () => {}, onBatch: () => {} })
  scheduler.start(); scheduler.setViewers(1)
  await clock.settle()
  const { rejectedRows, dataAt, lastOkAt } = scheduler.health()[0]!
  assert.deepEqual([rejectedRows, dataAt, lastOkAt], [{ count: 2, at: START, sample: 'row [address]' }, START - 5000, START])
  await clock.advance(2 * SECOND)
  assert.deepEqual(scheduler.health()[0]!.rejectedRows, { count: 2, at: START, sample: 'row [address]' }, 'the next reply had none; its age says how old the news is')
  await clock.advance(2 * SECOND)
  assert.equal(log[0], 'feed: with [secret] at [address]')
  assert.match(log.at(-1)!, /^2026-01-15T18:00:04\.000Z feed: plugin-error \(Error: GET \[address\] failed\); failure 1, not asked for 5 s$/)
  scheduler.stop()
})

test('what a plugin says keeps its words in the log, and loses every address and path', async () => {
  const said: [string, string][] = [
    ["ENOENT: no such file, open '/srv/my files/x.json'", "ENOENT: no such file, open '[path]'"], ['read /Users/someone/key.txt, ~/key and C:\\keys\\a.txt', 'read [path], [path] and [path]'],
    ['connect ECONNREFUSED 192.168.7.20:8080', 'connect ECONNREFUSED [address]'], ['connect ECONNREFUSED ::1:30003', 'connect ECONNREFUSED [address]'], ['connect ECONNREFUSED fe80::1c2:3', 'connect ECONNREFUSED [address]'],
    ['no answer from receiver.example:8080', 'no answer from [address]'], ['no answer from localhost:8080', 'no answer from [address]'],
    ['getaddrinfo ENOTFOUND raspberrypi.local', 'getaddrinfo ENOTFOUND [address]'], ['getaddrinfo ENOTFOUND second.example', 'getaddrinfo ENOTFOUND [address]'],
    // Nothing of these is a place.
    ['row 3 of 12: N/A at 18:05:55, 44.88, model.json, 12R/30L', 'row 3 of 12: N/A at 18:05:55, 44.88, model.json, 12R/30L'],
  ]
  const log: string[] = [], clock = createVirtualClock(START), web = createFakeFetch(clock)
  web.on(/second/, () => ({ body: '{}' }))
  const source = webSource('feed', { async poll(ctx) {
    void ctx.fetch('http://second.example/planes')
    for (const [words] of said) ctx.log(words)
    return { positions: [] }
  } })
  const scheduler = createScheduler({ sources: [configured(source, { config: { address: 'http://raspberrypi.local:8080/data' } })], pack: testPack('testfield'), clock, fetch: web.fetch, counts: createRequestCounts(undefined, clock), pollWhenIdle: true, log: (line) => { log.push(line) }, onStandings: () => {}, onBatch: () => {} })
  scheduler.start()
  await clock.settle()
  assert.deepEqual(log.slice(0, said.length), said.map(([, kept]) => `feed: ${kept}`))
  scheduler.stop()
})

test('a stream holds its slot while its connection is open, and starts again when needed', async () => {
  const clock = createVirtualClock(START), controls: ReadableStreamDefaultController<Uint8Array>[] = [], asked: number[] = []
  const source = streamSource('push', async (ctx, emit) => {
    const [first, second] = await Promise.all([ctx.fetch(urlOf('push')), ctx.fetch(urlOf('push'))].map(async (reply) => (await reply).text()))
    emit({ positions: [] }); assert.ok(first !== undefined && second !== undefined)
    await new Promise(() => {})
  })
  const scheduler = createScheduler({
    sources: [configured(source)], pack: testPack('testfield'), clock, counts: createRequestCounts(undefined, clock), pollWhenIdle: true, log: () => {}, onStandings: () => {}, onBatch: () => {},
    fetch: async () => { asked.push(clock.now() - START); return new Response(new ReadableStream<Uint8Array>({ start(c) { controls.push(c) } })) },
  })
  scheduler.start()
  await clock.advance(MINUTE)
  assert.deepEqual(asked, [0], 'the second waits, longer than the time-out')
  assert.equal(scheduler.health()[0]!.state, 'starting', 'and an open stream has no time-out')
  controls[0]!.close()
  await clock.advance(0)
  assert.deepEqual(asked, [0, MINUTE])
  controls[1]!.close()
  await clock.settle()
  assert.equal(scheduler.health()[0]!.state, 'ok')
  scheduler.stop()
  assert.equal(clock.pendingTimers(), 0)
})

test('a standby stream is closed when the normal source is back', async () => {
  let open = 0
  const spare = streamSource('spare', async (ctx) => { open++; await new Promise((done) => ctx.signal.addEventListener('abort', done)); open-- })
  const run = await runScheduler([configured(webSource('feed')), configured(spare, { standby: true })], answers((nth) => nth === 2 || nth === 5 ? { status: 500 } : good))
  await run.clock.advance(SECOND)
  assert.equal(open, 0)
  await run.clock.advance(2 * SECOND)
  assert.deepEqual([open, run.health('spare').state], [1, 'starting'])
  await run.clock.advance(6 * SECOND)
  assert.deepEqual([open, run.health('spare').state, run.health('spare').consecutiveFailures], [0, 'standby', 0])
  run.scheduler.stop()
})

test('a standby poll that worked last time is starting again, not working, until it answers', async () => {
  const run = await runScheduler([configured(webSource('feed')), configured(webSource('spare'), { standby: true })], { web(web) {
    web.on(/feed/, (_, nth) => nth === 2 || nth === 4 ? { status: 500 } : good)
    web.on(/spare/, good)
  } })
  const spare = (): unknown[] => [run.health('spare').state, run.scheduler.standings()[1]!.working]
  await run.clock.advance(2 * SECOND)
  await run.clock.advance(200)
  assert.deepEqual(spare(), ['ok', true])
  await run.clock.advance(4900)
  assert.deepEqual(spare(), ['standby', false])
  await run.clock.advance(1950)
  assert.deepEqual(spare(), ['starting', false])
  run.scheduler.stop()
})

test('after a failure a slow source is tried again in 5 s, not after its interval', async () => {
  const run = await runScheduler([configured(webSource('slow', { intervalMs: 10 * MINUTE }))], answers((nth) => nth === 1 ? { status: 500 } : good))
  await run.clock.advance(12 * MINUTE)
  assert.deepEqual(times(run, 'slow'), [0, 5000, 5000 + 10 * MINUTE])
  run.scheduler.stop()
})

test('a stream that has used up its requests goes on for as long as it is open', async () => {
  const push = streamSource('push', async (ctx, emit) => { await ctx.fetch(urlOf('push')); emit({ positions: [] }); await new Promise((done) => ctx.signal.addEventListener('abort', done)) })
  const run = await runScheduler([configured({ ...push, limits: { ...push.limits, perDay: 1 } })], answers(good))
  await run.clock.advance(MINUTE)
  assert.deepEqual([run.health('push').state, run.scheduler.standings()[0]!.working], ['ok', true])
  run.scheduler.stop()
})

test('stop() also ends a wait for the gap', async () => {
  const run = await runScheduler([configured(webSource('feed', { async poll(ctx) { await ask(ctx, urlOf('feed')); return ask(ctx, urlOf('feed')) } }))], answers(good))
  await run.clock.advance(200)
  run.scheduler.stop()
  assert.equal(run.clock.pendingTimers(), 0)
})

test('a clock that was set back, or a computer that slept, does not stop the polling', async () => {
  const inner = createVirtualClock(START)
  let shift = 0
  const clock: Clock = { now: () => inner.now() + shift, setTimer: inner.setTimer }, web = createFakeFetch(inner)
  web.on(/feed/, good); web.on(/tired/, (_, nth) => nth === 1 ? refused(3600) : good)
  const scheduler = createScheduler({ sources: ['feed', 'tired'].map((id) => configured(webSource(id))), pack: testPack('testfield'), clock, fetch: web.fetch, counts: createRequestCounts(undefined, clock), pollWhenIdle: true, log: () => {}, onStandings: () => {}, onBatch: () => {} })
  scheduler.start(); scheduler.setViewers(1)
  await inner.advance(2050)              // while a request is out
  shift = -3 * 3_600_000
  await inner.advance(MINUTE)
  const feed = web.requests(/feed/).map((r) => r.at)
  assert.ok(feed.length >= 30, `${feed.length} polls`)
  assert.ok(gaps(feed).every((gap) => gap >= 1000 && gap <= 3100), 'at most one gap longer, once')
  // The hour of the other one passes while the computer sleeps: its timers stood still.
  shift = 2 * 3_600_000
  await inner.advance(MINUTE)
  assert.ok(web.requests(/tired/).length > 1)
  scheduler.stop()
})

test('a clock that was set back does not make a long rest longer', async () => {
  const inner = createVirtualClock(START), web = createFakeFetch(inner)
  let shift = 0
  web.on(/./, (_, nth) => nth === 1 ? refused(600) : good)
  const scheduler = createScheduler({ sources: [configured(webSource('feed'))], pack: testPack('testfield'), clock: { now: () => inner.now() + shift, setTimer: inner.setTimer }, fetch: web.fetch, counts: createRequestCounts(undefined, inner), pollWhenIdle: true, log: () => {}, onStandings: () => {}, onBatch: () => {} })
  scheduler.start(); scheduler.setViewers(1)
  await inner.advance(SECOND)
  shift = -3 * 3_600_000
  await inner.advance(601 * SECOND)
  assert.deepEqual(web.requests().map((r) => r.at - START), [0, 601_100], 'its ten minutes, and one gap')
  scheduler.stop()
})

test('the forms of Retry-After', () => {
  const now = START
  for (const [header, expected] of [
    [' 60 ', 60_000], ['1.5', 1500], ['0', 0], ['-5', undefined], ['0x10', undefined], ['1e3', undefined], ['60 s', undefined], ['Thu', undefined],
    ['Thursday, 15-Jan-26 18:20:00 GMT', 20 * MINUTE], ['Thu Jan 15 18:20:00 2026', 20 * MINUTE], ['2026-01-15T18:20:00Z', 20 * MINUTE], ['2026-01-15T18:20:00', 20 * MINUTE],
  ] as const) assert.equal(retryAfterMs(header, now), expected, header)
  assert.ok(new Date(now + retryAfterMs('9'.repeat(400), now)!).getTime() > now, 'still a time that can be shown')
})

test('a plugin that tries again on every error lets go of the processor once its attempt is over', async () => {
  // Without a limit of its own such a loop would never give the event loop back, and this test would never end.
  const stubborn = (count: { asked: number }, url = urlOf('feed')) => async (ctx: SourceContext): Promise<Batch> => {
    while (count.asked < 5000) { count.asked++; try { if ((await ctx.fetch(url)).ok) return { positions: [] } } catch { /* again */ } }
    return { positions: [] }
  }
  const refusedOnce = { asked: 0 }
  const run = await runScheduler([configured(webSource('feed', { poll: stubborn(refusedOnce) }))], answers(refused(60)))
  await run.clock.advance(SECOND)
  assert.deepEqual([refusedOnce.asked, times(run, 'feed'), run.health('feed').state], [1, [0], 'resting'])
  run.scheduler.stop()

  const stopped = { asked: 0 }, quiet = await runScheduler([configured(streamSource('feed', async (ctx) => { await stubborn(stopped)(ctx) }))], answers({ fails: 'never' }))
  quiet.scheduler.stop()
  await quiet.clock.settle()
  assert.ok(stopped.asked <= 2, `asked ${stopped.asked} times`)

  const nonsense = { asked: 0 }, wrong = await runScheduler([configured(webSource('feed', { poll: stubborn(nonsense, 'no address') }))])
  assert.deepEqual([nonsense.asked, wrong.health('feed').lastError, wrong.health('feed').requestsToday], [1, 'plugin-error', 0])
  wrong.scheduler.stop()
})

test('lookups: one that is running makes no further request while the source waits', async () => {
  const twice: LookupSource['lookup'] = async (ctx, { callsign }) => {
    for (const page of [1, 2]) if (!(await ctx.fetch(`https://routes.example/${callsign}/${page}`)).ok) throw new Error('no')
    return { unknown: true }
  }
  for (const [reply, state] of [[refused(600), 'resting'], [{ status: 500, afterMs: 100 }, 'failing']] as const) {
    const run = await runScheduler([configured(lookupSource({}, twice))], { web(web) { web.on(/./, { body: {}, afterMs: 200 }); web.on(/A1/, reply) } })
    const both = ['A1', 'B2'].map((c) => run.scheduler.lookup('routes', c))
    await run.clock.advance(SECOND)
    assert.deepEqual(await Promise.all(both), [{ failed: true }, { failed: true }])
    assert.deepEqual(run.web.requests().map((r) => r.url.slice(-4)), ['A1/1', 'B2/1'])
    assert.deepEqual([run.health('routes').state, run.health('routes').consecutiveFailures], [state, 1])
    run.scheduler.stop()
  }
})

test('a short Retry-After never makes a source be asked more often than usual, and goes on backing off', async () => {
  const every = async (seconds: number, intervalMs: number): Promise<number[]> => {
    const run = await runScheduler([configured(webSource('feed', { intervalMs, limits: { minRequestGapMs: 0 } }))], answers(refused(seconds)))
    await run.clock.advance(MINUTE)
    run.scheduler.stop()
    return gaps(times(run, 'feed'))
  }
  assert.ok((await every(1, 2000)).every((gap) => gap >= 2000))
  assert.ok((await every(0.001, 2000)).every((gap) => gap >= 2000))
  assert.deepEqual(await every(1, 10 * MINUTE), [5100, 10_100, 20_100])
  assert.deepEqual((await every(7, 2000)).slice(0, 2), [7100, 7100], 'the time the provider named, when that is longer')
})

test('a Retry-After date is measured by the clock of the provider that wrote it', async () => {
  const slow = 90 * SECOND, date = (at: number): string => new Date(at).toUTCString()
  for (const [error, wait] of [[-slow, MINUTE], [slow, MINUTE + slow]] as const) {
    const run = await runScheduler([configured(webSource('feed'))], answers((nth) => nth > 1 ? good
      : { status: 429, headers: { Date: date(START + error), 'Retry-After': date(START + error + MINUTE) } }))
    await run.clock.advance(5 * MINUTE)
    assert.equal(times(run, 'feed')[1], wait) // a fast clock looks like a longer wait, which is the safe mistake
    run.scheduler.stop()
  }
})

test('a secret that was cut off at the end of a sample is removed too', async () => {
  const secret = 'SECRET/SECRET/SECRET/SECRET!', log = 'x'.repeat(177)
  for (const text of [secret, encodeURIComponent(secret)]) {
    const run = await runScheduler([configured(webSource('feed', { poll: async () => ({ positions: [], rejected: { count: 1, sample: `${log}${text}`.slice(0, 200) } }) }), { secrets: [secret] })])
    assert.equal(run.health('feed').rejectedRows!.sample, `${log}[secret]`)
    run.scheduler.stop()
  }
})

// ---------------------------------------------------------------- the real fetch, against a server on this computer

async function real(t: TestContext, listener: RequestListener, limits: Partial<PollSource['limits']> = {}, isStream = false) {
  const server = createServer(listener)
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, clock = systemClock()
  let done = (): void => {}
  const settled = new Promise<void>((resolve) => { done = resolve })
  const batches: Batch[] = [], poll = webSource('feed', { poll: (ctx) => ask(ctx, url), limits })
  const stream = streamSource('feed', async (ctx, emit) => { emit(await ask(ctx, url)); await new Promise(() => {}) })
  const setup: ConfiguredSource = configured(isStream ? { ...stream, limits: poll.limits } : poll)
  const scheduler = createScheduler({ sources: [setup], pack: testPack('testfield'), clock, fetch: (to, init) => fetch(to, init), counts: createRequestCounts(undefined, clock), pollWhenIdle: true, log: () => {}, onStandings: () => {}, onBatch: ({ batch }) => { batches.push(batch); done() } })
  t.after(() => { scheduler.stop(); server.closeAllConnections(); server.close() })
  scheduler.start()
  const failing = new Promise<void>((resolve) => { const look = setInterval(() => { if (scheduler.health()[0]!.state !== 'starting') { clearInterval(look); resolve() } }, 5) })
  await Promise.race([settled, failing])
  return { batches, health: scheduler.health()[0]! }
}

test('the real fetch: says who we are, and does not follow a redirect that nobody counted', async (t) => {
  let agent: string | undefined, requests = 0
  const fine = await real(t, (request, reply) => { agent = request.headers['user-agent']; reply.end('{"positions":[]}') })
  assert.deepEqual([fine.health.state, fine.batches.length], ['ok', 1])
  assert.match(agent!, /^msp-live-v2 /)
  const moved = await real(t, (request, reply) => { requests++; if (request.url === '/') { reply.writeHead(302, { location: '/new' }).end() } else reply.end('{"positions":[]}') })
  assert.deepEqual([moved.health.state, moved.health.lastError, requests, moved.health.requestsToday], ['failing', 'http-error', 1, 1])
})

test('the real fetch: a body that stops coming, a dropped connection, and a small reply that unpacks to 21 MB', async (t) => {
  const slow = await real(t, (_, reply) => { reply.writeHead(200).write('{') }, { timeoutMs: 100 })
  assert.equal(slow.health.lastError, 'timeout')
  const dropped = await real(t, (request) => { request.socket.destroy() })
  assert.equal(dropped.health.lastError, 'network')
  const packed = gzipSync(Buffer.concat([Buffer.from('{"positions":[]}'), Buffer.alloc(21 * 1024 * 1024, ' ')]))
  const bomb = await real(t, (_, reply) => { reply.writeHead(200, { 'content-encoding': 'gzip' }).end(packed) }, { timeoutMs: 60_000 }) // a busy computer unpacks slowly
  assert.deepEqual([packed.length < 100_000, bomb.health.lastError], [true, 'bad-payload'])
})

test('the real fetch: a stream may take longer than the time-out once its headers are there', async (t) => {
  const answer = (_: unknown, reply: ServerResponse): void => { reply.writeHead(200).write('{'); setTimeout(() => reply.end('"positions":[]}'), 300) }
  assert.equal((await real(t, answer, { timeoutMs: 100 }, true)).health.state, 'ok')
  assert.equal((await real(t, answer, { timeoutMs: 100 })).health.lastError, 'timeout', 'a poll may not')
})
