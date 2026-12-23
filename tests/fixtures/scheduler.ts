// The scheduler alone, on a virtual clock and a fake web, with every batch it hands on kept. For SRC tests that must see
// a batch before there are flights to show it (step 2), and that must not depend on settings or plugin folders.
import { createMemoryStorage, createRequestCounts, createScheduler, createVirtualClock } from '@msp-live/server'
import type { ConfiguredSource, ReceivedBatch, Scheduler, SourceStanding, Storage, VirtualClock } from '@msp-live/server'
import type { Batch, ConfigField, Kind, Limits, Ms, PollSource, Source, SourceContext, SourceHealth, StreamSource, Terms } from '@msp-live/model'
import { createFakeFetch, testPack } from '../harness/index.ts'
import type { FakeFetch } from '../harness/index.ts'

export const START = Date.parse('2026-01-15T18:00:00Z')
export const SECOND = 1000, MINUTE = 60_000

export interface Run {
  scheduler: Scheduler
  clock: VirtualClock
  web: FakeFetch
  storage: Storage
  batches: ReceivedBatch[]
  standings: SourceStanding[][]
  health(id: string): Omit<SourceHealth, 'clockSuspect'>
  at(): Ms // since the start
}
export interface RunOptions {
  viewers?: number                     // default 1
  startMs?: Ms
  pollWhenIdle?: boolean               // default true
  storage?: Storage
  web?(web: FakeFetch, clock: VirtualClock): void // sets the rules before the first request goes out
  pack?: 'kmsp' | 'testfield'
}

// A source as configureSources would give it, so that these tests do not need the settings code.
export const configured = (source: Source, change: Partial<ConfiguredSource> = {}): ConfiguredSource =>
  ({ source, enabled: true, standby: false, partial: false, config: {}, secrets: [], ...change })

export async function runScheduler(sources: ConfiguredSource[], options: RunOptions = {}): Promise<Run> {
  const startMs = options.startMs ?? START, clock = createVirtualClock(startMs), web = createFakeFetch(clock), storage = options.storage ?? createMemoryStorage()
  options.web?.(web, clock)
  const batches: ReceivedBatch[] = [], standings: SourceStanding[][] = []
  const scheduler = createScheduler({
    sources, pack: testPack(options.pack ?? 'testfield'), clock, fetch: web.fetch, counts: createRequestCounts(storage, clock), pollWhenIdle: options.pollWhenIdle ?? true,
    onBatch: (batch) => { batches.push(batch) }, onStandings: (now) => { standings.push(now) }, log: () => {},
  })
  scheduler.start()
  scheduler.setViewers(options.viewers ?? 1)
  await clock.settle()
  const health: Run['health'] = (id) => scheduler.health().find((h) => h.id === id) ?? (() => { throw new Error(`no health for ${id}`) })()
  return { scheduler, clock, web, storage, batches, standings, health, at: () => clock.now() - startMs }
}

export const TERMS: Terms = { attribution: 'Invented', use: 'any', mayRecord: true, mayRedistribute: true }

export interface WebSourceOptions { provides?: Kind[]; intervalMs?: number; idleIntervalMs?: number; limits?: Partial<Limits>; config?: Record<string, ConfigField>; poll?: PollSource['poll'] }
export const urlOf = (id: string): string => `https://${id}.example/data`

// A poll source that asks once for its own address: every poll is one request. Without `idleIntervalMs` it has none.
export const webSource = (id: string, options: WebSourceOptions = {}): PollSource => ({
  interfaceVersion: 1, id, name: id, provides: options.provides ?? ['positions'], mode: 'poll', terms: TERMS,
  limits: { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 3000, ...options.limits },
  intervalMs: options.intervalMs ?? 2000,
  ...(options.idleIntervalMs === undefined ? {} : { idleIntervalMs: options.idleIntervalMs }),
  ...(options.config ? { config: options.config } : {}),
  poll: options.poll ?? ((ctx) => ask(ctx, urlOf(id))),
})

// What a careful plugin does with one address. The core says why it failed, so throwing anything is enough.
export async function ask(ctx: SourceContext, url: string): Promise<Batch> {
  const reply = await ctx.fetch(url)
  if (!reply.ok) throw new Error(`answered ${reply.status}`)
  return await reply.json() as Batch
}

export const streamSource = (id: string, stream: StreamSource['stream'], provides: Kind[] = ['positions']): StreamSource =>
  ({ interfaceVersion: 1, id, name: id, provides, mode: 'stream', terms: TERMS, limits: { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 3000 }, stream })

// The times between neighbours, in order.
export const gaps = (times: Ms[]): Ms[] => times.slice(1).map((t, i) => t - times[i]!)
