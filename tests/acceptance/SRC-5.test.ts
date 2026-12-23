// SRC-5: "One plugin throws, rejects, hangs or floods. Others and the API are unaffected; its health says why."
// The words for each failure are in docs/ARCHITECTURE.md, "Scheduler".
import assert from 'node:assert/strict'
import { BadPayload } from '@msp-live/model'
import type { Batch, FlightsReply, Ms, PollSource, PositionReport, SourceHealth, SourcesReply, StreamSource } from '@msp-live/model'
import { acceptance, controlledSource, createFakeFetch, createTestApp, report } from '../harness/index.ts'
import type { FakeReply } from '../harness/index.ts'
import { MINUTE, SECOND, START, ask, configured, runScheduler, streamSource, urlOf, webSource } from '../fixtures/scheduler.ts'
import type { Run } from '../fixtures/scheduler.ts'

type Word = NonNullable<SourceHealth['lastError']>
const never = new Promise<never>(() => {})
const position = (n: number, observedAt: Ms): PositionReport => report({ aircraftId: `icao:${n.toString(16).padStart(6, '0')}`, observedAt })
const poll = (run: PollSource['poll']): PollSource => webSource('bad', { poll: run, limits: { minRequestGapMs: 100 } })
const viaWeb = poll((ctx) => ask(ctx, urlOf('bad')))

// Good JSON of a given size, so that nothing but the size is wrong with it.
const sized = (bytes: number): string => { const start = '{"positions":[],"pad":"', end = '"}'; return start + 'x'.repeat(bytes - start.length - end.length) + end }
const MB = 1024 * 1024

interface Case { name: string; source: PollSource; reply?: FakeReply; says: Word; afterMs?: Ms }
const CASES: Case[] = [
  { name: 'throws before it returns a promise', source: poll(() => { throw new Error('at once') }), says: 'plugin-error' },
  { name: 'rejects', source: poll(async () => { throw new TypeError('later') }), says: 'plugin-error' },
  { name: 'rejects with nothing', source: poll(() => Promise.reject()), says: 'plugin-error' },
  { name: 'says itself that the reply is unusable', source: poll(async () => { throw new BadPayload('columns changed') }), says: 'bad-payload' },
  { name: 'returns nothing', source: poll(async () => undefined as unknown as Batch), says: 'bad-payload' },
  { name: 'returns a list that is no list', source: poll(async () => ({ positions: 5 }) as unknown as Batch), says: 'bad-payload' },
  { name: 'hangs without a request', source: poll(() => never), says: 'timeout', afterMs: 3000 },
  { name: 'hangs after its request', source: poll(async (ctx) => { await ask(ctx, urlOf('bad')); return never }), says: 'timeout', afterMs: 3200 },
  { name: 'gets no answer', source: viaWeb, reply: { fails: 'never' }, says: 'timeout', afterMs: 3000 },
  { name: 'gets an answer too late', source: viaWeb, reply: { body: { positions: [] }, afterMs: 3500 }, says: 'timeout', afterMs: 3000 },
  { name: 'cannot connect', source: viaWeb, reply: { fails: 'network' }, says: 'network' },
  { name: 'is told 500', source: viaWeb, reply: { status: 500, body: { positions: [] } }, says: 'http-error' },
  { name: 'is told 429', source: viaWeb, reply: { status: 429, body: 'slow down' }, says: 'rate-limited' },
  { name: 'gets a page in place of JSON', source: viaWeb, reply: { body: '<!doctype html><title>Sorry</title>' }, says: 'bad-payload' },
  { name: 'gets 21 MB', source: viaWeb, reply: { body: sized(21 * MB) }, says: 'bad-payload' },
]

// Two others beside it: they must not notice.
const neighbours = () => [webSource('good', { intervalMs: 2000 }), webSource('other', { intervalMs: 5000, provides: ['links'] })]
const rules = (reply?: FakeReply) => (web: Run['web'], clock: Run['clock']): void => {
  web.on(/good\.example/, () => ({ body: { positions: [position(1, clock.now())] }, afterMs: 100 }))
  web.on(/other\.example/, { body: { links: [] }, afterMs: 100 })
  web.on(/bad\.example/, reply ?? { body: { positions: [] }, afterMs: 100 })
}
const seen = (run: Run, ids = ['good', 'other']): string[] => run.batches.filter((b) => ids.includes(b.source)).map((b) => `${b.receivedAt - START} ${b.source}`)

acceptance('SRC-5', 'a poll that fails in any way fails alone, and health says why', { samples: CASES.length }, async (check) => {
  const alone = await runScheduler(neighbours().map((s) => configured(s)), { web: rules() })
  await alone.clock.advance(MINUTE)
  assert.ok(seen(alone).length >= 38, 'the others deliver')
  alone.scheduler.stop()
  for (const { name, source, reply, says, afterMs = 0 } of CASES) {
    const run = await runScheduler([configured(source), ...neighbours().map((s) => configured(s))], { web: rules(reply) })
    await run.clock.advance(afterMs)
    const health = run.health('bad')
    assert.deepEqual([health.state, health.lastError, health.consecutiveFailures, health.lastOkAt], ['failing', says, 1, undefined], name)
    const retry = health.retryAt! - run.clock.now()
    assert.ok(retry > 4000 && retry <= 5000 + 2000, `${name}: tries again in ${retry} ms`)
    assert.ok(run.scheduler.standings().some((s) => s.id === 'bad' && s.active && !s.working), name)
    await run.clock.advance(MINUTE - afterMs)
    assert.ok(run.health('bad').consecutiveFailures >= 3, `${name}: it was tried again`)
    assert.deepEqual(seen(run), seen(alone), name)
    assert.equal(run.batches.filter((b) => b.source === 'bad').length, 0, `${name}: gives nothing`)
    for (const id of ['good', 'other']) assert.deepEqual([run.health(id).state, run.health(id).consecutiveFailures], ['ok', 0], name)
    run.scheduler.stop()
    check.sample()
  }
})

acceptance('SRC-5', 'a reply just under the limit is used, and an answer after the time-out is not', { samples: 3 }, async (check) => {
  const large = await runScheduler([configured(viaWeb)], { web: rules({ body: sized(20 * MB - 1000) }) })
  assert.deepEqual([large.health('bad').state, large.batches.length], ['ok', 1])
  large.scheduler.stop(); check.sample()

  // Ignores its signal and answers 10 s late, each time.
  let started = 0
  const answers: ((batch: Batch) => void)[] = [], signals: AbortSignal[] = []
  const late = await runScheduler([configured(poll((ctx) => { started++; signals.push(ctx.signal); return new Promise((done) => { answers.push(done) }) }))], { web: rules() })
  await late.clock.advance(3000)
  assert.equal(late.health('bad').lastError, 'timeout')
  assert.equal(signals[0]!.aborted, true, 'it was told to stop')
  await late.clock.advance(1000)
  answers[0]!({ positions: [position(2, START)] })
  await late.clock.settle()
  assert.deepEqual([late.batches.length, late.health('bad').state, started], [0, 'failing', 1]); check.sample()

  // Stopping aborts what is running, and nothing arrives afterwards.
  await late.clock.advance(4000)
  assert.equal(started, 2)
  const before = late.standings.length
  late.scheduler.stop()
  assert.equal(signals[1]!.aborted, true)
  answers[1]!({ positions: [position(3, START)] })
  await late.clock.advance(MINUTE)
  assert.deepEqual([late.batches.length, late.standings.length, started], [0, before, 2]); check.sample()
})

acceptance('SRC-5', 'two requests of one poll may both fail, though the plugin waits for one after the other', { samples: 1 }, async (check) => {
  // The second refusal then has nobody waiting for it, which would end a Node process that does not see to it.
  const lost: unknown[] = [], note = (reason: unknown): void => { lost.push(reason) }
  process.on('unhandledRejection', note)
  check.after(() => { process.off('unhandledRejection', note) })
  const pair = webSource('bad', { limits: { minRequestGapMs: 0, maxConcurrent: 2 }, async poll(ctx) {
    const first = ctx.fetch(`${urlOf('bad')}?n=1`), second = ctx.fetch(`${urlOf('bad')}?n=2`)
    await first; await second
    return { positions: [] }
  } })
  const run = await runScheduler([configured(pair)], { web: rules({ fails: 'network' }) })
  await run.clock.advance(SECOND)
  assert.equal(run.health('bad').lastError, 'network')
  assert.deepEqual(lost, [])
  run.scheduler.stop()
  check.sample()
})

acceptance('SRC-5', 'a stream that throws, ends, hangs or floods is ended and started again', { samples: 10 }, async (check) => {
  interface StreamCase { name: string; stream: StreamSource['stream']; says?: Word; batches: number }
  const batch = (rows: number, now: Ms): Batch => ({ positions: Array.from({ length: rows }, (_, i) => position(i + 10, now)) })
  let sent = 0
  const cases: StreamCase[] = [
    { name: 'throws at once', stream: () => { throw new Error('at once') }, says: 'plugin-error', batches: 0 },
    { name: 'rejects', stream: async () => { throw new Error('later') }, says: 'plugin-error', batches: 0 },
    { name: 'gives one batch and breaks', stream: async (ctx, emit) => { emit(batch(1, ctx.now())); throw new Error('later') }, says: 'plugin-error', batches: 1 },
    { name: 'ends by itself', stream: async () => {}, batches: 0 }, // a failure too; the documents give it no word
    { name: 'cannot connect', stream: async (ctx) => { await ctx.fetch(urlOf('bad')); await never }, says: 'network', batches: 0 },
    { name: 'gives 21 batches in a second', stream: async (ctx, emit) => { for (let i = 0; i < 21; i++) emit(batch(1, ctx.now())); await never }, says: 'bad-payload', batches: 20 },
    // Never lets go of the processor until it is told to stop. The limit is so that a wrong core fails and does not hang.
    { name: 'floods until told to stop', stream: async (ctx, emit) => { sent = 0; while (!ctx.signal.aborted && sent < 5000) { sent++; emit(batch(1, ctx.now())) } }, says: 'bad-payload', batches: 20 },
    { name: 'gives 20,001 rows', stream: async (ctx, emit) => { emit(batch(20_001, ctx.now())); await never }, says: 'bad-payload', batches: 0 },
    { name: 'goes on after it was told to stop', stream: async (ctx, emit) => { emit(batch(20_001, ctx.now())); emit(batch(1, ctx.now())); await never }, says: 'bad-payload', batches: 0 },
    { name: 'gives a batch that is none', stream: async (_, emit) => { emit({ positions: 'many' } as unknown as Batch); await never }, says: 'bad-payload', batches: 0 },
  ]
  for (const { name, stream, says, batches } of cases) {
    let starts = 0
    const signals: AbortSignal[] = []
    const run = await runScheduler([configured(streamSource('bad', (ctx, emit) => { starts++; signals.push(ctx.signal); return stream(ctx, emit) })), configured(neighbours()[0]!)],
      { viewers: 0, web: rules({ fails: 'network' }) })
    const health = run.health('bad'), own = (): number => run.batches.filter((b) => b.source === 'bad').length
    assert.equal(health.state, 'failing', name)
    if (says) assert.equal(health.lastError, says, name)
    assert.ok(health.lastError, `${name}: health says something`)
    assert.ok(own() <= batches && (batches !== 1 || own() === 1), `${name}: ${own()} batches came through`)
    if (name.startsWith('floods')) assert.ok(sent <= 21, `told to stop after ${sent}`)
    if (says === 'bad-payload') assert.equal(signals[0]!.aborted, true, `${name}: told to stop`)
    assert.equal(starts, 1, name)
    await run.clock.advance(4900)
    assert.equal(starts, 1, `${name}: not before 5 s`)
    await run.clock.advance(2100)
    assert.equal(starts, 2, `${name}: once more after 5 s`)
    assert.equal(run.health('good').state, 'ok', name)
    run.scheduler.stop()
    check.sample()
  }
})

acceptance('SRC-5', 'a busy stream within the limits is left alone, and one good batch resets its wait', { samples: 3 }, async (check) => {
  let emit: ((batch: Batch) => void) | undefined, starts = 0
  const rows = (n: number): Batch => ({ positions: Array.from({ length: n }, (_, i) => position(i + 10, START)) })
  const busy = await runScheduler([configured(streamSource('busy', (_, e) => { starts++; emit = e; return never }))], { web: rules() })
  for (let second = 0; second < 10; second++) { for (let i = 0; i < 20; i++) emit!(rows(1)); await busy.clock.advance(1001) }
  assert.deepEqual([busy.batches.length, busy.health('busy').state, starts], [200, 'ok', 1]); check.sample()
  emit!(rows(20_000))
  assert.deepEqual([busy.batches.length, busy.batches.at(-1)!.batch.positions!.length, busy.batches.at(-1)!.mode, busy.health('busy').state], [201, 20_000, 'stream', 'ok']); check.sample()
  busy.scheduler.stop()

  // Two failures wait 5 and 10 s. The third start gives a good batch before it breaks, so the next wait is 5 s again.
  const at: Ms[] = []
  const breaking = await runScheduler([configured(streamSource('breaking', async (ctx, e) => { at.push(ctx.now() - START); if (at.length === 3) e(rows(1)); throw new Error('gone') }))], { web: rules() })
  await breaking.clock.advance(30 * SECOND)
  const near = (value: Ms, wanted: Ms): void => assert.ok(value >= wanted && value <= wanted + 100, `${value} ms, not ${wanted}`)
  near(at[1]!, 5000); near(at[2]! - at[1]!, 10_000); near(at[3]! - at[2]!, 5000); check.sample()
  breaking.scheduler.stop()
})

const troubled = async (check: { after(cleanup: () => Promise<void>): void }) => {
  const good = controlledSource((now) => ({ positions: [position(1, now)] }), { id: 'good', intervalMs: 2000 })
  const flood = streamSource('flood', async (ctx, emit) => { for (let i = 0; i < 5000 && !ctx.signal.aborted; i++) emit({ positions: [] }) }, ['positions'])
  const secret = 'https://user:hunter2@feed.example/private'
  const thrower = { ...webSource('thrower', { poll: () => { throw new Error(`failed at ${secret}`) } }) }
  const hanging = { ...webSource('hanging', { poll: () => never }) }
  const app = await createTestApp({ sources: [thrower, hanging, flood, good.source], fetch: (clock) => createFakeFetch(clock) })
  check.after(() => app.close())
  return { app, good, secret }
}

acceptance('SRC-5', 'the whole app goes on with three broken plugins beside a good one', { samples: 4 }, async (check) => {
  const { app, good } = await troubled(check)
  app.viewer()
  await app.advance(MINUTE)
  assert.ok(good.polls.length >= 30, `${good.polls.length} polls of the good one`)
  const why = Object.fromEntries(app.state().sources.map((s) => [s.id, `${s.state} ${s.lastError ?? '-'}`]))
  assert.deepEqual(why, { thrower: 'failing plugin-error', hanging: 'failing timeout', flood: 'failing bad-payload', good: 'ok -' })
  check.sample(4)
})

acceptance('SRC-5', 'the API answers as before, and passes on the reason but not the message', { samples: 30, step: 4 }, async (check) => {
  const { app, secret } = await troubled(check), tab = app.viewer()
  for (let i = 0; i < 30; i++) {
    await app.advance(2 * SECOND)
    const flights = await app.get<FlightsReply>('/api/v1/flights')
    assert.equal(flights.status, 200)
    assert.deepEqual(flights.body.flights.map((f) => [f.aircraftId, f.held, f.position.observedAt > app.clock.now() - 4000]), [['icao:000001', false, true]])
    assert.equal(flights.body.positions.ok, true, 'one good source is enough')
    check.sample()
  }
  const { body } = await app.get<SourcesReply>('/api/v1/sources')
  assert.deepEqual(body.sources.map((s) => [s.id, s.lastError]).sort(), [['flood', 'bad-payload'], ['good', undefined], ['hanging', 'timeout'], ['thrower', 'plugin-error']])
  assert.ok(!JSON.stringify([body, tab.messages, app.log]).includes(new URL(secret).host), 'no address in a reply or in the log')
  assert.ok(!JSON.stringify([body, tab.messages, app.log]).includes('hunter2'))
})
