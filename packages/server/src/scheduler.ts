// Runs the plugins: when to poll, limits, time-outs, back-off, standby, containment. Ports server/feeds.mjs.
// It knows nothing about what a batch means.
import { BadPayload, checkBatch, checkRoute } from '@msp-live/model'
import type { AirportPack, Batch, Clock, ConfigValues, DevOutageRequest, Kind, Ms, RouteInfo, SourceContext, SourceHealth } from '@msp-live/model'
import type { ConfiguredSource } from './plugins.ts'
import { RequestFailed, createRequests } from './requests.ts'
import type { Asker, Requests } from './requests.ts'
import type { RequestCounts } from './storage.ts'

export { retryAfterMs } from './requests.ts'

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
  // Only on a change. `batchFollows`: onBatch comes next, in the same turn, so whoever tells others waits for that.
  onStandings(standings: SourceStanding[], batchFollows: boolean): void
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

const DAY_MS = 86_400_000

// One run of a plugin: a poll, a lookup, or a stream for as long as it lasts.
interface Attempt extends Asker {
  over: boolean                        // whatever the plugin does from now on is ignored
  abort: AbortController
  pending: number                      // requests running or queued
  cancelWatchdog?: () => void
  onEnd: (() => void) | undefined
}

interface Runner {
  setup: ConfiguredSource
  config: ConfigValues
  requests: Requests
  hosts: Set<string>                   // of its settings and requests; not for the log
  active: boolean                      // the core is asking it: on, and not a standby at rest
  attempts: Set<Attempt>               // one at most, except for lookups
  startedAt: Ms | undefined            // of the last poll
  outcome: 'ok' | 'failed' | undefined // of the last attempt; undefined while it is starting
  failures: number                     // in a row
  backoffUntil: Ms
  blockedUntil: Ms                     // the end of a Retry-After. Kept whatever else is reset
  cancelWake: (() => void) | undefined
  nextAt: Ms | undefined               // when the next attempt is due, if one is planned
  outage: { retryInMs?: number } | undefined
  lastOkAt: Ms | undefined
  dataAt: Ms | undefined
  lastError: SourceHealth['lastError']
  rejectedRows: SourceHealth['rejectedRows']
}

export function createScheduler(options: SchedulerOptions): Scheduler {
  const { pack, clock, counts } = options
  let started = false, stopped = false
  let idle = true, cancelIdle: (() => void) | undefined

  const runners = options.sources.map((setup) => {
    const r: Runner = {
      setup, config: setup.config, hosts: new Set(Object.values(setup.config).flatMap(hostsIn)), active: setup.enabled && !setup.standby, attempts: new Set(),
      requests: createRequests({
        sourceId: setup.source.id, limits: setup.source.limits, maxReplyBytes: SCHEDULE.maxReplyBytes, clock, fetch: options.fetch, counts,
        // For a lookup that is running when another one fails: its next page must not go out during the wait.
        mustWait: () => clock.now() < Math.max(r.backoffUntil, r.blockedUntil) ? new RequestFailed(r.lastError ?? 'rate-limited', 'the source has to wait') : undefined,
      }),
      startedAt: undefined, outcome: undefined, failures: 0, backoffUntil: 0, blockedUntil: 0, cancelWake: undefined, nextAt: undefined,
      outage: undefined, lastOkAt: undefined, dataAt: undefined, lastError: undefined, rejectedRows: undefined,
    }
    return r
  })
  const find = (id: string): Runner => {
    const found = runners.find((r) => r.setup.source.id === id)
    if (!found) throw new Error(`there is no source "${id}"`)
    return found
  }

  // ---------------------------------------------------------------- what state a source is in

  // Until when it may not be asked at all: Retry-After, or the next UTC day once today's requests are used up. A stream
  // that is running goes on: it needs no new request.
  function restsUntil(r: Runner): Ms {
    const { source } = r.setup, { perDay } = source.limits, now = clock.now()
    const spent = perDay !== undefined && counts.today(source.id) >= perDay && !(source.mode === 'stream' && r.attempts.size > 0)
    return Math.max(r.blockedUntil, spent ? (Math.floor(now / DAY_MS) + 1) * DAY_MS : 0)
  }
  const isResting = (r: Runner): boolean => restsUntil(r) > clock.now()
  const isWorking = (r: Runner): boolean => r.active && r.outcome === 'ok' && !isResting(r)

  const standings = (): SourceStanding[] => runners.map((r) => ({
    id: r.setup.source.id, mode: r.setup.source.mode, provides: r.setup.source.provides, partial: r.setup.partial, active: r.active, working: isWorking(r),
  }))

  // A standby is asked while, for some kind it provides, no normal source is working or still starting.
  const provides = (r: Runner): Kind[] => r.setup.source.provides
  const isNeeded = (standby: Runner): boolean => provides(standby).some((kind) => !runners.some((r) =>
    r.setup.enabled && !r.setup.standby && provides(r).includes(kind) && (isWorking(r) || (r.outcome === undefined && !isResting(r)))))

  // Call after every change of an outcome: starts and rests the standbys, then tells the app what changed.
  let told = ''
  function refresh(batchFollows = false): void {
    for (const r of runners) {
      if (!r.setup.enabled || !r.setup.standby || r.active === isNeeded(r)) continue
      r.active = !r.active
      if (!r.active) { halt(r); continue }
      if (r.outcome === 'ok') r.outcome = undefined // that was the last time it was needed
      plan(r)
    }
    const now = standings(), text = JSON.stringify(now)
    if (stopped || text === told) return
    told = text
    guarded('the change of sources', () => options.onStandings(now, batchFollows))
  }

  // The app's own fault must not look like the plugin's, nor stop the polling.
  function guarded(what: string, run: () => void): void {
    try { run() } catch (error) { options.log(`${what} could not be used: ${faultOf(error)}`) }
  }

  // ---------------------------------------------------------------- when to ask

  function dueAt(r: Runner): Ms | undefined {
    const { source } = r.setup, now = clock.now(), allowed = Math.max(now, r.backoffUntil, restsUntil(r))
    // Every active source is polled once at the start, without a viewer too.
    if (source.mode !== 'poll' || r.startedAt === undefined) return allowed
    const interval = !idle ? source.intervalMs : options.pollWhenIdle ? source.idleIntervalMs : undefined
    if (interval === undefined) return undefined
    if (r.outcome === 'failed' && !idle) return allowed
    // Not later than one interval from now: the computer's clock may have been set back.
    return Math.max(allowed, Math.min(r.startedAt, now) + interval)
  }

  // Works out again when to ask next, and asks at once if that is now. Harmless when nothing has changed.
  function plan(r: Runner): void {
    r.cancelWake?.()
    r.cancelWake = undefined
    r.nextAt = undefined
    const isLookup = r.setup.source.mode === 'lookup'
    if (!started || stopped || !r.active || (!isLookup && r.attempts.size > 0)) return
    const at = dueAt(r)
    if (at === undefined) return
    if (at <= clock.now()) {
      if (!isLookup) run(r)            // lookups wait for a question
      return
    }
    r.nextAt = at
    r.cancelWake = waitUntil(clock, at, () => {
      // This wait has been served, also if the clock was set back meanwhile and now says otherwise.
      r.backoffUntil = r.blockedUntil = 0
      r.cancelWake = r.nextAt = undefined
      if (!isLookup && !isResting(r)) run(r)
      else { refresh(); plan(r) }
    })
  }

  function run(r: Runner): void {
    if (r.outage) { outageFailure(r); return }
    const { source } = r.setup
    if (source.mode === 'poll') {
      r.startedAt = clock.now()
      begin(r, (ctx) => source.poll(ctx), (value) => checkBatch(value, source.provides), (attempt, batch) => {
        end(r, attempt)
        succeeded(r, batch)
        plan(r)
      })
    } else if (source.mode === 'stream') {
      let times: Ms[] = []
      begin(r, (ctx, attempt) => source.stream(ctx, (batch) => {
        if (attempt.over) return
        const now = clock.now()
        times = [...times.filter((t) => t > now - 1000), now]
        const refuse = (message: string): void => attempt.refused(new RequestFailed('bad-payload', message))
        if (times.length > SCHEDULE.streamBatchesPerSecond) { refuse(`more than ${SCHEDULE.streamBatchesPerSecond} batches in a second`); return }
        if (rowsIn(batch) > SCHEDULE.streamBatchRows) { refuse(`a batch of more than ${SCHEDULE.streamBatchRows} rows`); return }
        let checked: Batch
        try { checked = checkBatch(batch, source.provides) } catch (error) { refuse(messageOf(error)); return }
        succeeded(r, checked)
      }), () => { throw new Error('the stream ended') }, () => {})
    }
  }

  // ---------------------------------------------------------------- one attempt

  // Runs the plugin. `check` turns what it gave into something usable or throws; `use` gets that, unless the attempt was
  // over before. An error in `use` is ours, and is not blamed on the plugin.
  function begin<T, U>(r: Runner, ask: (ctx: SourceContext, attempt: Attempt) => Promise<T>, check: (value: T) => U, use: (attempt: Attempt, value: U) => void, onEnd?: () => void): void {
    const { source } = r.setup, abort = new AbortController()
    const attempt: Attempt = {
      abort, signal: abort.signal, wholeReply: source.mode !== 'stream', failure: undefined, over: false, pending: 0, onEnd,
      refused(failure) {
        if (attempt.over) return
        end(r, attempt)
        failed(r, failure)
      },
    }
    r.attempts.add(attempt)
    // A plugin that hangs with no request under way would never come back. A stream may be silent as long as it likes.
    const watch = (): void => {
      if (attempt.over || source.mode === 'stream') return
      const { timeoutMs } = source.limits
      attempt.cancelWatchdog = clock.setTimer(() => attempt.refused(new RequestFailed('timeout', `no answer from the plugin for ${timeoutMs / 1000} s`)), timeoutMs)
    }
    const ctx: SourceContext = {
      config: r.config, pack, signal: abort.signal, now: clock.now, log: (message) => options.log(`${source.id}: ${clean(message, r)}`),
      // Once the attempt is over a request never settles, whatever became of it. A rejection would be an unhandled one in
      // whatever the plugin built on it and no longer waits for, and a plugin that tries again on every error would get
      // one rejection after another without the rest of the server ever having a turn.
      fetch(url, init) {
        const reply = new Promise<Response>((resolve, reject) => {
          if (attempt.over) return
          attempt.pending++
          for (const host of hostsIn(url)) r.hosts.add(host)
          attempt.cancelWatchdog?.()
          const settle = (how: () => void): void => {
            if (--attempt.pending === 0) watch()
            if (!attempt.over) how()
          }
          r.requests.send(attempt, url, init?.headers).then((got) => settle(() => resolve(got)), (error) => settle(() => reject(error)))
        })
        reply.catch(() => {})          // the plugin may not be waiting for this one; that must not end the process
        return reply
      },
    }
    const blame = (error: unknown): void => attempt.refused(whyFailed(error, attempt))
    watch()
    new Promise<T>((resolve) => resolve(ask(ctx, attempt))).then((value) => {
      if (attempt.over) return
      let checked: U
      try { checked = check(value) } catch (error) { blame(error); return }
      use(attempt, checked)
    }, blame)
  }

  function end(r: Runner, attempt: Attempt): void {
    attempt.over = true
    r.attempts.delete(attempt)
    attempt.cancelWatchdog?.()
    attempt.abort.abort()
    // After stop() a question stays open: an answer would be a callback.
    if (!stopped) attempt.onEnd?.()
  }

  // Ends what is running without calling it a failure.
  function halt(r: Runner): void {
    r.cancelWake?.()
    r.cancelWake = r.nextAt = undefined
    for (const attempt of [...r.attempts]) end(r, attempt)
  }

  function succeeded(r: Runner, batch?: Batch): void {
    const now = clock.now()
    r.lastOkAt = now
    // A lookup can still answer after another one failed; the wait for that failure stands.
    if (now >= r.backoffUntil) {
      r.outcome = 'ok'
      r.failures = 0
      r.lastError = undefined
    }
    if (batch) {
      r.dataAt = batch.readAt ?? now
      // Kept after a clean reply, with its time: the page shows it for 15 s, and the next reply comes after 2 s.
      if (batch.rejected) r.rejectedRows = { count: batch.rejected.count, at: now, sample: clean(batch.rejected.sample, r) }
    }
    const { id, mode } = r.setup.source, delivers = batch !== undefined && mode !== 'lookup'
    refresh(delivers)
    if (delivers && !stopped) guarded(`the batch of ${id}`, () => options.onBatch({ source: id, mode, receivedAt: now, batch }))
  }

  // `retryInMs` is for a made-up outage, which says itself how long to wait.
  function failed(r: Runner, failure: RequestFailed, retryInMs?: number): void {
    const now = clock.now(), { word, message, retryAfterMs = 0 } = failure
    r.outcome = 'failed'
    r.lastError = word
    r.blockedUntil = Math.max(r.blockedUntil, now + retryAfterMs)
    // Of several lookups that fail together only the first counts, or two would double the wait.
    if (now >= r.backoffUntil) {
      const backoff = Math.min(SCHEDULE.longestRetryMs, SCHEDULE.firstRetryMs * 2 ** r.failures)
      r.failures++
      // A 429 with a time is taken at its word, also when that is under 5 s: adsb.lol names the end of its minute. But a
      // source that refuses is never asked more often than one that answers.
      const { source } = r.setup, isShort = word === 'rate-limited' && retryAfterMs > 0 && source.mode === 'poll'
      r.backoffUntil = now + (retryInMs ?? Math.max(retryAfterMs, isShort ? Math.min(backoff, source.intervalMs) : backoff))
      const seconds = Math.ceil((Math.max(r.backoffUntil, restsUntil(r)) - now) / 1000)
      options.log(`${new Date(now).toISOString()} ${r.setup.source.id}: ${word} (${clean(message, r)}); failure ${r.failures}, not asked for ${seconds} s`)
    } else r.backoffUntil = Math.max(r.backoffUntil, now + retryAfterMs)
    r.requests.refuseQueued(failure)
    refresh()
    plan(r)
  }

  // At least 100 ms, so that an outage "to be tried again in 0 ms" does not run for ever at one moment.
  const outageFailure = (r: Runner): void => {
    const { retryInMs } = r.outage ?? {}
    failed(r, new RequestFailed('network', 'an outage made for a test'), retryInMs === undefined ? undefined : Math.max(100, retryInMs))
  }

  // ---------------------------------------------------------------- the outside

  function health(r: Runner): Omit<SourceHealth, 'clockSuspect'> {
    const { source, enabled } = r.setup, { id, name, provides, limits, terms } = source, rest = restsUntil(r)
    const state = !enabled ? 'off' : !r.active ? 'standby' : rest > clock.now() ? 'resting' : r.outcome === undefined ? 'starting' : r.outcome === 'ok' ? 'ok' : 'failing'
    // A source that is not asked when idle has no plan, but its rest has an end.
    const retryAt = state === 'resting' ? r.nextAt ?? rest : state === 'failing' ? r.nextAt : undefined
    return {
      id, name, provides, state, consecutiveFailures: r.failures, requestsToday: counts.today(id), attribution: terms.attribution,
      ...(terms.attributionUrl === undefined ? {} : { attributionUrl: terms.attributionUrl }),
      ...(limits.perDay === undefined ? {} : { dailyLimit: limits.perDay }),
      ...(r.lastOkAt === undefined ? {} : { lastOkAt: r.lastOkAt }),
      ...(r.dataAt === undefined ? {} : { dataAt: r.dataAt }),
      ...(retryAt === undefined ? {} : { retryAt }),
      ...(r.lastError === undefined ? {} : { lastError: r.lastError }),
      ...(r.rejectedRows === undefined ? {} : { rejectedRows: r.rejectedRows }),
    }
  }

  for (const r of runners) if (r.setup.enabled && r.setup.standby) r.active = isNeeded(r)
  told = JSON.stringify(standings())

  return {
    start() {
      started = true
      for (const r of runners) plan(r)
    },
    stop() {
      stopped = true
      cancelIdle?.()
      for (const r of runners) { halt(r); r.requests.stop() }
    },
    setViewers(open) {
      const change = (now: boolean): void => {
        cancelIdle = undefined
        if (idle === now) return
        idle = now
        for (const r of runners) if (r.setup.source.mode === 'poll') plan(r)
      }
      if (stopped) return
      if (open > 0) { cancelIdle?.(); change(false) }
      else if (!idle) cancelIdle ??= clock.setTimer(() => change(true), SCHEDULE.idleAfterMs)
    },
    async lookup(sourceId, callsign) {
      const r = find(sourceId), { source } = r.setup
      if (source.mode !== 'lookup') throw new Error(`${sourceId} answers no questions`)
      // Nobody waits minutes for a route, so while the source rests the answer is that there is none.
      if (!started || stopped || !r.active || Math.max(r.backoffUntil, restsUntil(r)) > clock.now()) return { failed: true }
      if (r.outage) { outageFailure(r); return { failed: true } }
      return new Promise((resolve) => {
        let answer: LookupOutcome = { failed: true }
        begin(r, (ctx) => source.lookup(ctx, { callsign }), checkAnswer, (attempt, value) => {
          answer = value
          end(r, attempt)
          succeeded(r)
          plan(r)
        }, () => resolve(answer))
      })
    },
    standings,
    health: () => runners.map(health),
    setOutage({ source, failing, retryInMs }) {
      for (const r of source === undefined ? runners : [find(source)]) {
        const before = r.outage
        r.outage = failing ? { ...(retryInMs === undefined ? {} : { retryInMs }) } : undefined
        if (!failing && !before) continue
        halt(r)
        r.failures = r.backoffUntil = 0 // a Retry-After of the real provider stays
        if (failing && started && !stopped && r.active) outageFailure(r)
        else plan(r)
      }
    },
    setConfig(sourceId, change) {
      const r = find(sourceId)
      halt(r)
      r.config = { ...r.config, ...change }
      for (const host of Object.values(change).flatMap(hostsIn)) r.hosts.add(host)
      r.failures = r.backoffUntil = 0
      r.startedAt = r.outcome = r.lastOkAt = r.dataAt = r.lastError = r.rejectedRows = undefined
      refresh()
      plan(r)
    },
  }
}

// Calls `fn` at `at`. In pieces of a minute, because timers stand still while a computer sleeps and its clock does not.
// When the clock is set back it waits as long as it would have, not longer.
function waitUntil(clock: Clock, at: Ms, fn: () => void): () => void {
  let left = at - clock.now(), cancel = (): void => {}
  const next = (): void => {
    const piece = Math.min(left, 60_000)
    left -= piece
    cancel = clock.setTimer(() => { if (left <= 0 || clock.now() >= at) fn(); else next() }, piece)
  }
  next()
  return () => cancel()
}

const messageOf = (error: unknown): string => error instanceof Error ? `${error.name}: ${error.message}` : typeof error === 'string' ? error : 'no reason given'

// The plugin need only throw: its last request says more than its error does.
function whyFailed(error: unknown, { failure }: Attempt): RequestFailed {
  if (failure) return failure
  const isPayload = error instanceof Error && (error.name === 'BadPayload' || error.name === 'SyntaxError')
  return new RequestFailed(isPayload ? 'bad-payload' : 'plugin-error', messageOf(error))
}

function checkAnswer(value: unknown): LookupOutcome {
  const { found, unknown } = (value ?? {}) as { found?: unknown; unknown?: unknown }
  if (found !== undefined) return { found: checkRoute(found) }
  if (unknown === true) return { unknown: true }
  throw new BadPayload('the answer is neither found nor unknown')
}

const rowsIn = (batch: unknown): number =>
  Object.values(batch ?? {}).reduce<number>((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0)

// An error of ours, for the log. Its message can hold a path or an address, so only its kind and its place in our files are
// told. A plugin's file is always index.ts, so its folder is named too.
export function faultOf(error: unknown): string {
  if (!(error instanceof Error)) return typeof error
  const { code, name, stack = '' } = error as NodeJS.ErrnoException, place = /(?:(?<=\/(?:sources|plugins)\/)[\w-]+\/)?[\w.-]+\.ts:\d+/.exec(stack)?.[0]
  return `${code ?? name}${place ? ` at ${place}` : ''}`
}

function hostsIn(value: unknown): string[] {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || !URL.canParse(value)) return []
  const { host, hostname } = new URL(value)
  return host === '' ? [] : [host, hostname]
}

// What names a place on the disk or in the network, in the order in which it is taken out. A path in quotes can hold spaces.
const PLACES: [RegExp, string][] = [
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]'],
  [/(['"`])(?:~?\/|[a-z]:\\|\\\\).*?\1/gi, '$1[path]$1'],
  [/(^|[\s'"`(=:,])(?:~?\/|[a-z]:\\|\\\\)[^\s'"`),;]+/gi, '$1[path]'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[address]'],
  [/(?<![\w:])(?=[0-9a-f:]*::|(?:[0-9a-f]{1,4}:){7})\[?[0-9a-f:]*[0-9a-f](?:\]:\d+)?/gi, '[address]'],
  [/\b(?:localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*):\d+\b/gi, '[address]'],
]

// For the terminal and the API: one short line without secrets, addresses and paths.
function clean(message: unknown, { setup: { secrets }, hosts }: Pick<Runner, 'setup' | 'hosts'>): string {
  let text = String(message)
  // The longest first: one secret can be a part of another.
  const forms = secrets.filter((s) => s !== '').flatMap((s) => [s, encodeURIComponent(s)]).sort((a, b) => b.length - a.length)
  for (const form of forms) text = text.replaceAll(form, '[secret]')
  // A sample was cut to its length before it came here, perhaps in the middle of a secret.
  for (const form of forms) {
    let kept = Math.min(form.length - 1, text.length)
    while (kept >= 4 && !text.endsWith(form.slice(0, kept))) kept--
    if (kept >= 4) text = `${text.slice(0, -kept)}[secret]`
  }
  for (const [pattern, word] of PLACES) text = text.replace(pattern, word)
  for (const host of [...hosts].sort((a, b) => b.length - a.length)) text = text.replaceAll(host, '[address]')
  return text.replace(/\s+/g, ' ').slice(0, 200)
}
