// SRC-2: "10 simulated minutes with 0, 1 and 20 stream clients. Same request count for 1 and 20, never above any limit,
// and at least 90% of the polls the interval allows; idle rate with 0."
import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { PollSource, Source } from '@msp-live/model'
import { acceptance, createFakeFetch, createTestApp, repositoryRoot, testPack } from '../harness/index.ts'
import type { FakeReply, TestApp } from '../harness/index.ts'
import { MINUTE, SECOND, START, ask, configured, gaps, runScheduler, urlOf, webSource } from '../fixtures/scheduler.ts'

const TEN = 10 * MINUTE
const answer: FakeReply = { body: { positions: [] }, afterMs: 150 }
// Slower than the gap between requests, or the gap alone would keep a third request from joining the two allowed.
const slowly: FakeReply = { ...answer, afterMs: 450 }

// Three shapes of load: one request a poll; three pages, 500 ms apart, never when idle; six at once with two allowed.
const PAGES = [1, 2, 3], TILES = [1, 2, 3, 4, 5, 6]
const load = (): PollSource[] => [
  webSource('steady', { intervalMs: 2000, idleIntervalMs: 10_000 }),
  webSource('paged', { provides: ['schedule'], intervalMs: 2 * MINUTE, limits: { minRequestGapMs: 500 },
    async poll(ctx) { for (const page of PAGES) await ask(ctx, `${urlOf('paged')}?page=${page}`); return { schedule: [] } } }),
  webSource('burst', { provides: ['links'], intervalMs: 30_000, limits: { minRequestGapMs: 100, maxConcurrent: 2 },
    async poll(ctx) { await Promise.all(TILES.map((n) => ask(ctx, `${urlOf('burst')}?n=${n}`))); return { links: [] } } }),
]
const of = (id: string): RegExp => new RegExp(`//${id}\\.example/`)

const open = (sources: Source[], reply: FakeReply = answer): Promise<TestApp> => createTestApp({
  sources, fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, reply); web.on(of('burst'), slowly); return web },
})
// Every request, as time since the start and address.
const asked = (app: TestApp): string[] => app.web.requests().map((r) => `${r.at - START} ${r.url}`)

function withinLimits(app: TestApp, sources: PollSource[]): number {
  let compared = 0
  for (const { id, limits } of sources) {
    const requests = app.web.requests(of(id))
    for (const gap of gaps(requests.map((r) => r.at))) { compared++; assert.ok(gap >= limits.minRequestGapMs, `${id}: ${gap} ms between requests`) }
    assert.ok(app.web.mostAtOnce(of(id)) <= limits.maxConcurrent, `${id}: ${app.web.mostAtOnce(of(id))} at once`)
  }
  return compared
}
// The first poll is at the start, so 10 minutes at 2 s allow 301.
function pollsAllowed(polls: number, intervalMs: number, over: number, what: string): void {
  assert.ok(polls >= 0.9 * over / intervalMs, `${what}: only ${polls} polls`)
  assert.ok(polls <= over / intervalMs + 1, `${what}: ${polls} polls`)
}

acceptance('SRC-2', 'twenty tabs cause the same requests as one, at the full rate and within every limit', { samples: 600 }, async (check) => {
  const runs: string[][] = []
  for (const tabs of [1, 20]) {
    const sources = load(), app = await open(sources)
    check.after(() => app.close())
    for (let i = 0; i < tabs; i++) app.viewer()
    // A little over, so that polls started in the last moment have all their pages.
    const over = TEN + 1900
    await app.advance(over)
    check.sample(withinLimits(app, sources))
    pollsAllowed(app.web.requests(of('steady')).length, 2000, over, 'steady')
    pollsAllowed(app.web.requests(/paged.*page=1/).length, 2 * MINUTE, over, 'paged')
    pollsAllowed(app.web.requests(/burst.*n=1/).length, 30_000, over, 'burst')
    assert.equal(app.web.requests(of('paged')).length, PAGES.length * app.web.requests(/paged.*page=1/).length)
    assert.equal(app.web.requests(of('burst')).length, TILES.length * app.web.requests(/burst.*n=1/).length)
    runs.push(asked(app))
  }
  assert.deepEqual(runs[1], runs[0])
})

acceptance('SRC-2', 'tabs that come and go change nothing while one stays open', { samples: 100 }, async (check) => {
  const calm = await open(load()), busy = await open(load())
  check.after(() => calm.close()); check.after(() => busy.close())
  calm.viewer(); busy.viewer()
  for (let i = 0; i < 100; i++) {
    const others = [busy.viewer(), busy.viewer(), busy.viewer()]
    await calm.advance(1300); await busy.advance(1300)
    for (const tab of others) tab.close()
    assert.deepEqual(asked(busy), asked(calm))
    check.sample()
  }
  assert.ok(asked(busy).length >= 0.9 * 65, 'and there were requests to compare')
})

acceptance('SRC-2', 'with no tab: one poll at the start, then the idle rate, or nothing where there is none', { samples: 54 }, async (check) => {
  const sources = load(), app = await open(sources)
  check.after(() => app.close())
  await app.advance(TEN)
  pollsAllowed(app.web.requests(of('steady')).length, 10_000, TEN, 'idle')
  for (const gap of gaps(app.web.requests(of('steady')).map((r) => r.at))) { assert.ok(gap >= 10_000, `${gap} ms between idle polls`); check.sample() }
  assert.equal(app.web.requests(of('paged')).length, PAGES.length)
  assert.equal(app.web.requests(of('burst')).length, TILES.length)

  // Nothing is polled for a recording that is switched off.
  for (const history of [{ recordWhenIdle: false }, { enabled: false }]) {
    const quiet = await createTestApp({ sources: load(), settings: { history }, fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, answer); return web } })
    check.after(() => quiet.close())
    await quiet.advance(TEN)
    assert.equal(quiet.web.requests(of('steady')).length, 1, JSON.stringify(history))
    quiet.viewer()
    await quiet.advance(MINUTE)
    assert.ok(quiet.web.requests(of('steady')).length >= 28, 'and a tab wakes it')
    check.sample()
  }
})

acceptance('SRC-2', 'the full rate lasts 60 s after the last tab closes, and returns at once with the next', { samples: 6 }, async (check) => {
  const app = await open([webSource('steady', { intervalMs: 2000, idleIntervalMs: 10_000 }), webSource('active', { provides: ['schedule'], intervalMs: 2000 })])
  check.after(() => app.close())
  const between = (id: string, from: number, to: number): number => app.web.requests(of(id)).filter((r) => r.at - START > from && r.at - START <= to).length
  const tab = app.viewer()
  await app.advance(60 * SECOND)
  tab.close(); tab.close()
  await app.advance(59 * SECOND)
  assert.ok(between('steady', 60_000, 119_000) >= 27, `full rate for a minute: ${between('steady', 60_000, 119_000)}`); check.sample()
  assert.ok(between('active', 60_000, 119_000) >= 27); check.sample()
  // A reload within the minute is not an idle spell.
  app.viewer().close()
  await app.advance(59 * SECOND)
  assert.ok(between('steady', 119_000, 178_000) >= 27, 'the minute starts again'); check.sample()
  await app.advance(5 * MINUTE)
  // From 5 s after the minute is over: 295 s at 10 s.
  const idle = between('steady', 184_000, 478_000)
  assert.ok(idle >= 27 && idle <= 30, `idle rate: ${idle}`); check.sample()
  assert.equal(between('active', 184_000, 478_000), 0); check.sample()

  // Both are overdue by now or within 2 s of it: each is asked at once or when its interval is over, and only once.
  const last = app.web.requests(of('steady')).at(-1)!.at - START, now = app.clock.now() - START
  app.viewer(); app.viewer()
  await app.advance(2 * SECOND)
  assert.equal(between('active', now - 1, now + 100), 1, 'the first tab after a quiet spell is served at once')
  const next = app.web.requests(of('steady')).find((r) => r.at - START > last)!.at - START
  assert.ok(next >= last + 2000 && next <= Math.max(now, last + 2000) + 100, `asked ${next - last} ms after the last`); check.sample()
})

acceptance('SRC-2', 'slow answers never overlap, and failures and retries count against the limits', { samples: 400 }, async (check) => {
  const slow = webSource('slow', { intervalMs: 2000 }), broken = webSource('broken', { provides: ['links'], intervalMs: 1000, limits: { minRequestGapMs: 900 },
    // Asks again by itself, as fast as it is let.
    async poll(ctx) { for (let i = 0; ; i++) { try { return await ask(ctx, urlOf('broken')) } catch (error) { if (i === 3) throw error } } } })
  const run = await runScheduler([configured(slow), configured(broken)], { web(web) {
    web.on(of('slow'), { ...answer, afterMs: 2500 })
    web.on(of('broken'), (_, nth) => nth % 5 === 0 ? { body: { links: [] } } : { status: 500, body: 'no' })
  } })
  await run.clock.advance(TEN)
  assert.equal(run.web.mostAtOnce(of('slow')), 1)
  const polls = run.web.requests(of('slow'))
  assert.ok(polls.length >= 0.9 * TEN / 2500 && polls.length <= TEN / 2500 + 1, `${polls.length} slow polls`)
  check.sample(polls.length)
  const tries = run.web.requests(of('broken')).map((r) => r.at)
  for (const gap of gaps(tries)) { assert.ok(gap >= 900, `${gap} ms between retries`); check.sample() }
  assert.equal(run.web.mostAtOnce(of('broken')), 1)
  assert.equal(run.health('broken').requestsToday, tries.length, 'every attempt is counted')
  assert.equal(run.health('slow').requestsToday, polls.length)
  run.scheduler.stop()
})

acceptance('SRC-2', 'a daily limit is never passed, survives a restart, and starts again with the UTC day', { samples: 6 }, async (check) => {
  const daily = (): PollSource => webSource('daily', { limits: { perDay: 20 }, idleIntervalMs: 10_000 })
  const startMs = Date.parse('2026-01-15T23:55:00Z'), midnight = Date.parse('2026-01-16T00:00:00Z')
  const rules = { web: (web: ReturnType<typeof createFakeFetch>) => { web.on(/./, answer) } }
  const first = await runScheduler([configured(daily())], { startMs, ...rules })
  await first.clock.advance(25 * SECOND)
  const before = first.web.requests().length
  assert.ok(before >= 12 && before <= 13, `${before} before the restart`)
  first.scheduler.stop(); check.sample()

  const second = await runScheduler([configured(daily())], { startMs: startMs + 30 * SECOND, storage: first.storage, ...rules })
  await second.clock.advance(4 * MINUTE)
  assert.equal(before + second.web.requests().length, 20); check.sample()
  const { state, requestsToday, dailyLimit, retryAt } = second.health('daily')
  assert.deepEqual({ state, requestsToday, dailyLimit, retryAt }, { state: 'resting', requestsToday: 20, dailyLimit: 20, retryAt: midnight }); check.sample()

  await second.clock.advance(midnight - second.clock.now() - 1)
  assert.equal(before + second.web.requests().length, 20, 'not a moment early'); check.sample()
  await second.clock.advance(5 * MINUTE)
  assert.equal(second.web.requests().filter((r) => r.at >= midnight).length, 20)
  assert.ok(second.web.requests().find((r) => r.at >= midnight)!.at <= midnight + 2000)
  second.scheduler.stop(); check.sample()

  // Three pages a poll and seven requests a day: the limit falls inside the third poll.
  const paged = webSource('paged', { limits: { perDay: 7 }, async poll(ctx) { for (const page of PAGES) await ask(ctx, `${urlOf('paged')}?page=${page}`); return { positions: [] } } })
  const inside = await runScheduler([configured(paged)], rules)
  await inside.clock.advance(TEN)
  assert.deepEqual([inside.web.requests().length, inside.batches.length, inside.health('paged').state], [7, 2, 'resting'])
  inside.scheduler.stop(); check.sample()
})

acceptance('SRC-2', 'the public feed as shipped', { samples: 270 }, async (check) => {
  // By path, not by name: the file is written after this test.
  const { default: adsbFi } = await import(join(repositoryRoot, 'sources/adsb-fi/index.ts')) as { default: PollSource }
  const run = async (pack: 'kmsp' | 'testfield', tabs: number): Promise<TestApp> => {
    const app = await createTestApp({ sources: [adsbFi], pack, fetch: (clock) => {
      const web = createFakeFetch(clock)
      web.on(/./, () => ({ body: { now: clock.now() / 1000, aircraft: [] }, afterMs: 150 }))
      return web
    } })
    check.after(() => app.close())
    for (let i = 0; i < tabs; i++) app.viewer()
    await app.advance(TEN)
    return app
  }
  const one = await run('kmsp', 1), twenty = await run('kmsp', 20), elsewhere = await run('testfield', 1)
  await check.row('P-A01', () => {
    assert.deepEqual(asked(twenty), asked(one))
    const requests = one.web.requests()
    pollsAllowed(requests.length, 2000, TEN, 'adsb-fi')
    for (const gap of gaps(requests.map((r) => r.at))) assert.equal(gap, 2000, 'refreshed every 2 s')
    // The address in the old server/feeds.mjs:13. The numbers are the pack's, so another airport asks for its own sky.
    for (const [app, id] of [[one, 'kmsp'], [elsewhere, 'testfield']] as const) {
      const { center, range } = testPack(id)
      for (const { url } of app.web.requests()) {
        const [, lat, lon, dist] = /^https:\/\/opendata\.adsb\.fi\/api\/v3\/lat\/(-?[\d.]+)\/lon\/(-?[\d.]+)\/dist\/(\d+)$/.exec(url) ?? assert.fail(url)
        assert.ok(Math.abs(Number(lat) - center.lat) < 0.001 && Math.abs(Number(lon) - center.lon) < 0.001, url)
        assert.equal(Number(dist), range.feedNm)
      }
    }
    assert.equal(testPack('kmsp').range.feedNm, 60)
    assert.ok(Math.abs(testPack('kmsp').center.lat - 44.8848) < 0.001 && Math.abs(testPack('kmsp').center.lon + 93.2223) < 0.001)
  })
  check.sample(one.web.requests().length)
})
