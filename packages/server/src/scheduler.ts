// Runs the plugins: when to poll, limits, time-outs, back-off, standby, containment. Ports server/feeds.mjs.
// It knows nothing about what a batch means.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Batch, Clock, DevOutageRequest, Kind, Ms, RouteInfo, SourceHealth } from '@msp-live/model'
import type { ConfiguredSource } from './plugins.ts'
import type { RequestCounts } from './storage.ts'

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>

export const SCHEDULE = {
  idleAfterMs: 60_000, firstRetryMs: 5_000, longestRetryMs: 5 * 60_000, maxReplyBytes: 20 * 1024 * 1024,
  // A stream over either of these is ended as 'bad-payload'.
  streamBatchesPerSecond: 20, streamBatchRows: 20_000,
} as const

// What merge and the claims need to know about a source. `active`: the core is asking it now (not off, and not a
// standby at rest). `working`: active, and its last attempt succeeded.
export interface SourceStanding { id: string; mode: 'poll' | 'lookup' | 'stream'; provides: Kind[]; partial: boolean; active: boolean; working: boolean }

export interface ReceivedBatch {       // checked by checkBatch
  source: string
  mode: 'poll' | 'stream'
  receivedAt: Ms                       // when the plugin gave it
  batch: Batch
}

export type LookupOutcome = { found: RouteInfo } | { unknown: true } | { failed: true }

export interface SchedulerOptions {
  sources: ConfiguredSource[]
  pack: AirportPack
  clock: Clock
  fetch: Fetch
  counts: RequestCounts
  pollWhenIdle: boolean                // history is on and recordWhenIdle: otherwise nothing is polled when idle
  onBatch(batch: ReceivedBatch): void
  onStandings(standings: SourceStanding[]): void // before the batch of the same attempt, and only on a change
  log(line: string): void
}
export interface Scheduler {
  start(): void                        // polls every active source once, then goes idle unless a viewer opens
  stop(): void                         // aborts what is running; no callback comes after it
  setViewers(open: number): void       // a first viewer after an idle spell polls whatever is due by intervalMs
  lookup(sourceId: string, callsign: string): Promise<LookupOutcome> // waits its turn within the source's limits; no cache
  standings(): SourceStanding[]
  health(): Omit<SourceHealth, 'clockSuspect'>[]
  setOutage(request: DevOutageRequest): void // attempts fail as 'network' without a request
  setConfig(sourceId: string, change: Record<string, string | number | boolean>): void // starts over with a new config object
}
export const createScheduler = (options: SchedulerOptions): Scheduler => notBuilt('createScheduler')

// Retry-After as seconds or a date, in ms from `now`. Undefined when it cannot be read.
export const retryAfterMs = (header: string | null, now: Ms): number | undefined => notBuilt('retryAfterMs')
