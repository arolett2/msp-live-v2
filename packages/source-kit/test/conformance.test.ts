// What SRC-1 does not try: streams, waiting, limits, and each rule of the declaration.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AirportPack, Batch, ConfigField, PollSource, Source, StreamSource } from '@msp-live/model'
import { checkSource, fetchJson } from '@msp-live/source-kit'
import type { ConformanceCase, ConformanceResult } from '@msp-live/source-kit'

const NOW = Date.parse('2026-01-15T18:00:00Z')
const pack = {} as AirportPack         // these samples do not read it
const base = { interfaceVersion: 1, id: 'sample', name: 'Sample', provides: ['links'], limits: { minRequestGapMs: 500, maxConcurrent: 1, timeoutMs: 3000 },
  terms: { attribution: 'Invented', use: 'any', mayRecord: true, mayRedistribute: true } } as const
const links = (n: number): Batch => ({ links: Array.from({ length: n }, (_, i) => ({ id: `l${i}`, label: 'L', kind: 'page' as const, url: 'https://sample.example/', opensIn: 'tab' as const })) })
const poll = (fn: PollSource['poll'], more: object = {}): PollSource => ({ ...base, provides: ['links'], mode: 'poll', intervalMs: 1000, poll: fn, ...more })
const stream = (fn: StreamSource['stream']): StreamSource => ({ ...base, provides: ['links'], mode: 'stream', stream: fn })
const one: ConformanceCase = { name: 'one', replies: () => ({ body: '{}' }), expect: { rows: 1, rejected: 0 } }
const check = (source: Source, cases = [one], config = {}): Promise<ConformanceResult[]> => checkSource(source, { pack, now: NOW, cases, config })
const bad = (results: ConformanceResult[]): string[] => results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.message}`)

test('requests keep the gap and the number at once, on a clock of its own', async () => {
  const times: number[] = []
  const source = poll(async (ctx) => {
    await Promise.all([1, 2, 3, 4].map(async () => { await fetchJson(ctx, 'https://sample.example/'); times.push(ctx.now() - NOW) }))
    return links(1)
  }, { limits: { minRequestGapMs: 500, maxConcurrent: 2, timeoutMs: 3000 } })
  assert.deepEqual(bad(await check(source, [{ ...one, replies: () => ({ body: '{}', afterMs: 2000 }) }])), [])
  // Starts at 0 and 500; the next two wait for a free place at 2000 and 2500.
  assert.deepEqual(times.slice(0, 4), [2000, 2500, 4000, 4500])
})

test('a plugin that waits for something else, or asks for ever, is reported', async () => {
  const waiting = poll(({ signal }) => new Promise((done) => { signal.addEventListener('abort', () => done(links(1))) }))
  assert.match(bad(await check(waiting))[0]!, /something other than ctx.fetch/)
  const endless = poll(async (ctx) => { for (;;) await fetchJson(ctx, 'https://sample.example/') })
  assert.match(bad(await check(endless))[0]!, /more than 200 requests/)
})

test('a case without a reply for an address fails, even if the plugin carries on', async () => {
  const source = poll(async (ctx) => { await ctx.fetch('https://sample.example/').catch(() => {}); return links(1) })
  assert.match(bad(await check(source, [{ ...one, replies: () => { throw new Error('unexpected') } }]))[0]!, /no saved reply for https:\/\/sample.example\//)
})

test('a request nobody waits for is no unhandled rejection', async () => {
  const source = poll(async (ctx) => { void ctx.fetch('https://sample.example/'); return links(1) })
  assert.deepEqual(bad(await check(source, [{ ...one, replies: () => ({ body: '', never: true }) }])), [])
})

test('a reply without a body, and one of exactly 20 MB', async () => {
  const source = poll(async (ctx) => { const reply = await ctx.fetch('https://sample.example/'); return links(reply.status === 204 || (await reply.arrayBuffer()).byteLength > 0 ? 1 : 0) })
  assert.deepEqual(bad(await check(source, [
    { name: 'empty', replies: () => ({ status: 204, body: '' }), expect: { rows: 1, rejected: 0 } },
    { name: '20 MB', replies: () => ({ body: new Uint8Array(20 * 1024 * 1024) }), expect: { rows: 1, rejected: 0 } },
    { name: 'a byte more', replies: () => ({ body: new Uint8Array(20 * 1024 * 1024 + 1) }), expect: { fails: 'bad-payload' } },
  ])), [])
})

test('an error of the plugin itself', async () => {
  const cases: ConformanceCase[] = [{ ...one, expect: { fails: 'plugin-error' } }]
  assert.deepEqual(bad(await check(poll(async () => { throw new Error('oops') }), cases)), [])
  assert.deepEqual(bad(await check(poll(() => { throw new Error('at once') }), cases)), [])
  assert.match(bad(await check(poll(async () => { throw new Error('oops') })))[0]!, /plugin-error \(Error: oops\)/)
})

test('a stream: what it gave until it ended or was stopped', async () => {
  const ends = stream(async (ctx, emit) => { await fetchJson(ctx, 'https://sample.example/'); emit(links(1)); emit({ links: [{} as never] }) })
  assert.deepEqual(bad(await check(ends, [{ ...one, expect: { rows: 1, rejected: 1 } }, { name: 'late', replies: () => ({ body: '', never: true }), expect: { fails: 'timeout' } }])), [])
  const stays = stream(async ({ signal }, emit) => { emit(links(1)); await new Promise((_, stop) => signal.addEventListener('abort', () => stop(signal.reason))) })
  assert.deepEqual(bad(await check(stays)), [])
  const deaf = stream(async (_, emit) => { emit(links(1)); await new Promise(() => {}) })
  assert.match(bad(await check(deaf))[0]!, /went on after its signal was aborted/)
})

test('defaults and given values reach the plugin; each run has its own object', async () => {
  const seen = new Set<object>()
  const source = poll(async ({ config }) => { seen.add(config); assert.deepEqual(config, { size: 3, place: 'here' }); return links(1) },
    { config: { size: { type: 'number', default: 3 }, place: { type: 'string', required: true } } })
  assert.deepEqual(bad(await check(source, [one, { ...one, name: 'two' }], { place: 'here' })), [])
  assert.equal(seen.size, 3)
  assert.match(bad(await check(source))[0]!, /config.place is required/)
})

test('each fault in the declaration is named, and then nothing runs', async () => {
  const good = poll(async () => links(1)), limits = good.limits, terms = good.terms
  const field = (value: object): object => ({ config: { x: value as ConfigField } })
  const wrong: [change: object, named: RegExp][] = [
    [{ interfaceVersion: 2 }, /interfaceVersion/], [{ id: 'My_Id' }, /^the declaration: id/], [{ name: ' ' }, /name/], [{ provides: [] }, /provides/], [{ provides: ['toString'] }, /provides/],
    [{ provides: ['route'] }, /only a lookup/], [{ simulated: false }, /simulated/], [{ limits: undefined }, /timeoutMs/], [{ limits: { ...limits, minRequestGapMs: -1 } }, /minRequestGapMs/],
    [{ limits: { ...limits, maxConcurrent: 0 } }, /maxConcurrent/], [{ limits: { ...limits, timeoutMs: Infinity } }, /timeoutMs/], [{ limits: { ...limits, perDay: 0.5 } }, /perDay/],
    [{ terms: { ...terms, attribution: '' } }, /attribution/], [{ terms: { ...terms, attributionUrl: 'javascript:1' } }, /attributionUrl/], [{ terms: { ...terms, use: 'all' } }, /use/],
    [{ terms: { ...terms, mayRecord: undefined } }, /mayRecord/], [{ mode: 'push' }, /mode/], [{ poll: undefined }, /poll/], [{ intervalMs: 0 }, /intervalMs/], [{ idleIntervalMs: '5' }, /idleIntervalMs/],
    [{ mode: 'lookup', lookup: () => {}, provides: ['route'] }, /cache.foundMs/], [field({ type: 'date' }), /config.x.type/], [field({ type: 'secret' }), /config.x.env/],
    [field({ type: 'number', default: '3' }), /config.x.default/], [{ config: { standby: { type: 'string' } } }, /config.standby/], [{ config: { perDay: { type: 'string' } } }, /config.perDay/], [{ config: { perDay: { type: 'number', default: 0 } } }, /config.perDay/],
  ]
  for (const [change, named] of wrong) {
    const results = await check({ ...good, ...change } as unknown as Source)
    assert.equal(results.length, 1, String(named))
    assert.match(bad(results)[0] ?? 'nothing', named)
  }
  assert.match(bad(await check(good, []))[0]!, /no cases/)
})
