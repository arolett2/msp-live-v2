// The test every plugin must pass (SRC-1), for authors to run on their own plugin with their own saved replies.
import { BadPayload, checkBatch, isSafeLink } from '@msp-live/model'
import type { AirportPack, Batch, ConfigValues, Kind, Ms, Source, SourceContext } from '@msp-live/model'

export interface SavedReply {
  status?: number; headers?: Record<string, string>; body: string | Uint8Array
  afterMs?: number                     // on the simulated clock checkSource runs on; default 0
  never?: true                         // no answer until the signal aborts
}
export interface ConformanceCase {
  name: string
  replies: (url: string, nth: number) => SavedReply // nth: 1 for the first request of the case
  expect:
    | { rows: number; rejected: number }            // positions, schedule rows, bulletins, links and weather together
    | { found: boolean }                            // lookup
    | { fails: 'http-error' | 'rate-limited' | 'bad-payload' | 'plugin-error' | 'timeout' | 'network' }
}
export interface ConformanceResult { name: string; ok: boolean; message: string }

type Failure = Extract<ConformanceCase['expect'], { fails: unknown }>['fails']

// ---------------------------------------------------------------- the declaration

const KINDS: Record<Kind, true> = { positions: true, schedule: true, route: true, weather: true, bulletins: true, links: true }
const FIELD_TYPES: Record<string, (value: unknown) => boolean> = {
  string: (v) => typeof v === 'string', url: (v) => typeof v === 'string' && isSafeLink(v),
  number: (v) => typeof v === 'number' && Number.isFinite(v), boolean: (v) => typeof v === 'boolean', secret: () => false,
}
const isText = (v: unknown): boolean => typeof v === 'string' && v.trim() !== ''
const isWhole = (v: unknown, min: number): boolean => Number.isSafeInteger(v) && (v as number) >= min

// A plugin may be written without type checks, so nothing about it is taken for granted.
function declarationProblems(source: Source, given: ConfigValues): string[] {
  const problems: string[] = []
  const must = (ok: boolean, what: string): void => { if (!ok) problems.push(what) }
  const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  const declared = object(source), limits = object(declared.limits), terms = object(declared.terms), provides = declared.provides
  must(declared.interfaceVersion === 1, 'interfaceVersion must be 1')
  must(typeof declared.id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(declared.id), 'id must be lower-case letters, digits and hyphens')
  must(isText(declared.name), 'name is missing')
  must(Array.isArray(provides) && provides.length > 0 && provides.every((kind) => typeof kind === 'string' && Object.hasOwn(KINDS, kind)), `provides must list some of: ${Object.keys(KINDS).join(', ')}`)
  must(declared.simulated === undefined || declared.simulated === true, 'simulated must be true or absent')
  const wait = (value: unknown): boolean => FIELD_TYPES.number!(value) && (value as number) > 0
  must(limits.minRequestGapMs === 0 || wait(limits.minRequestGapMs), 'limits.minRequestGapMs must be 0 or more')
  must(isWhole(limits.maxConcurrent, 1), 'limits.maxConcurrent must be a whole number from 1 up')
  must(wait(limits.timeoutMs), 'limits.timeoutMs must be above 0')
  must(limits.perDay === undefined || isWhole(limits.perDay, 1), 'limits.perDay must be a whole number from 1 up, or absent')
  must(isText(terms.attribution), 'terms.attribution is missing')
  must(terms.attributionUrl === undefined || FIELD_TYPES.url!(terms.attributionUrl), 'terms.attributionUrl must be a full http or https address')
  must(['any', 'non-commercial', 'personal', 'unconfirmed'].includes(terms.use as string), 'terms.use must be any, non-commercial, personal or unconfirmed')
  for (const key of ['mayRecord', 'mayRedistribute']) must(typeof terms[key] === 'boolean', `terms.${key} must be true or false`)

  if (declared.mode === 'poll') {
    must(typeof declared.poll === 'function', 'poll must be a function')
    must(wait(declared.intervalMs), 'intervalMs must be above 0')
    for (const key of ['idleIntervalMs', 'staleAfterMs']) must(declared[key] === undefined || wait(declared[key]), `${key} must be above 0, or absent`)
  } else if (declared.mode === 'lookup') {
    must(typeof declared.lookup === 'function', 'lookup must be a function')
    must(Array.isArray(provides) && provides.join() === 'route', 'a lookup provides route and nothing else')
    for (const key of ['foundMs', 'unknownMs', 'errorMs']) must(wait(object(declared.cache)[key]), `cache.${key} must be above 0`)
  } else if (declared.mode === 'stream') must(typeof declared.stream === 'function', 'stream must be a function')
  else problems.push('mode must be poll, lookup or stream')
  // The core drops routes from a batch: they come from lookups only.
  if (declared.mode !== 'lookup') must(!(Array.isArray(provides) && provides.includes('route')), 'only a lookup provides route')

  for (const [name, raw] of Object.entries(object(declared.config))) {
    const field = object(raw), fits = Object.hasOwn(FIELD_TYPES, String(field.type)) ? FIELD_TYPES[String(field.type)] : undefined
    if (!fits) { problems.push(`config.${name}.type is not known`); continue }
    if (field.type === 'secret') must(isText(field.env), `config.${name}.env must name an environment variable`)
    must(field.default === undefined || fits(field.default), `config.${name}.default is not a ${String(field.type)}`)
    if (name === 'partial' || name === 'standby') must(field.type === 'boolean', `config.${name} must be a boolean`)
    if (name === 'perDay') must(field.type === 'number' && (field.default === undefined || isWhole(field.default, 1)), 'config.perDay must be a number, and its default a whole one from 1 up')
    if (field.required === true) must((given[name] ?? field.default) !== undefined, `config.${name} is required: give checkSource a value for it`)
  }
  return problems
}

// ---------------------------------------------------------------- one call of the plugin

const MAX_REPLY_BYTES = 20 * 1024 * 1024 // as the core
const MAX_REQUESTS = 200               // a plugin that asks for ever would never end the test
const CALLSIGN = 'TST101'

interface Request { url: string; headers: Record<string, string> }
interface Ending { value: unknown }
interface Outcome {
  is?: { rows: number; rejected: number } | { found: boolean } | { fails: Failure }
  words: string                        // the outcome, for messages
  gave?: unknown                       // what the plugin returned, to compare two runs
  requests: Request[]
}

// Every promise callback that is ready runs in one turn of the event loop. The others are a margin, for a plugin that
// does something slower between two requests.
const settle = async (until: () => boolean): Promise<void> => {
  for (let turn = 0; turn < 10 && !until(); turn++) await new Promise((next) => setImmediate(next))
}

// Runs the plugin once, on a clock that moves only while the plugin waits for a reply. With `abortAt`, that request
// gets no answer and the plugin's signal is aborted while it waits.
async function run(source: Source, options: { pack: AirportPack; config: ConfigValues; now: Ms; replies: ConformanceCase['replies'] }, abortAt?: number): Promise<Outcome> {
  const { minRequestGapMs, maxConcurrent, timeoutMs } = source.limits
  const timers = new Set<{ due: Ms; fn: () => void }>(), controller = new AbortController(), { signal } = controller
  const requests: Request[] = [], queue: (() => void)[] = [], batches: Batch[] = []
  let now = options.now, open = 0, lastStart = -Infinity
  let lastRequest: Failure | undefined // how the plugin's newest request went wrong, if it did
  let broken: string | undefined       // a fault that no expectation may excuse
  let stuck = false                    // not over, and nothing on this clock will ever wake it
  const after = (delayMs: number, fn: () => void): () => void => {
    const timer = { due: now + delayMs, fn }
    timers.add(timer)
    return () => { timers.delete(timer) }
  }

  const startQueued = (): void => {
    while (queue.length > 0 && open < maxConcurrent) {
      const wait = lastStart + minRequestGapMs - now
      if (wait > 0) { after(wait, startQueued); return }
      queue.shift()!()
    }
  }
  const fetch: SourceContext['fetch'] = (url, init) => {
    const reply = new Promise<Response>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason)
      const cancels: (() => void)[] = []
      let started = false, ended = false
      const end = (failure: Failure | undefined, answer: () => void): void => {
        if (ended) return
        ended = true
        for (const cancel of cancels) cancel()
        lastRequest = failure
        answer()
        if (started) { open--; startQueued() }
      }
      const start = (): void => {
        if (ended) return              // aborted while it waited for its turn
        started = true
        open++
        lastStart = now
        requests.push({ url, headers: { ...init?.headers } })
        if (requests.length > MAX_REQUESTS) broken ??= `it made more than ${MAX_REQUESTS} requests`
        let saved: SavedReply
        try { saved = options.replies(url, requests.length) } catch (error) {
          // A plugin that survives a failed request would hide that the case has no reply for this address.
          broken ??= `no saved reply for ${url}: ${String(error)}`
          return end('network', () => reject(error))
        }
        cancels.push(after(timeoutMs, () => end('timeout', () => reject(new DOMException('the request timed out', 'TimeoutError')))))
        if (saved.never || requests.length === abortAt) return
        cancels.push(after(saved.afterMs ?? 0, () => {
          const { status = 200, headers = {} } = saved, body = typeof saved.body === 'string' ? new TextEncoder().encode(saved.body) : saved.body
          if (body.byteLength > MAX_REPLY_BYTES) return end('bad-payload', () => reject(new BadPayload('the reply is over 20 MB')))
          const failure = status === 429 ? 'rate-limited' : status < 200 || status > 299 ? 'http-error' : undefined
          // These have no body, and Response refuses one.
          end(failure, () => resolve(new Response([204, 205, 304].includes(status) ? null : body as BodyInit, { status, headers })))
        }))
      }
      const onAbort = (): void => end('network', () => reject(signal.reason))
      signal.addEventListener('abort', onAbort)
      cancels.push(() => signal.removeEventListener('abort', onAbort))
      queue.push(start)
      startQueued()
    })
    reply.catch(() => {})              // a request nobody waits for is no fault of the test
    return reply
  }

  const ctx: SourceContext = { config: options.config, pack: options.pack, fetch, signal, now: () => now, log: () => {} }
  let returned: Ending | undefined, threw: Ending | undefined
  const call = async (): Promise<unknown> => {
    if (source.mode === 'poll') return await source.poll(ctx)
    if (source.mode === 'lookup') return await source.lookup(ctx, { callsign: CALLSIGN })
    return await source.stream(ctx, (batch) => { batches.push(checkBatch(batch, source.provides)) })
  }
  call().then((value) => { returned = { value } }, (error: unknown) => { threw = { value: error } })
  const over = (): boolean => returned !== undefined || threw !== undefined
  // A stream need not end by itself. What it gave within two time-outs counts.
  let listened = false
  if (source.mode === 'stream') after(2 * timeoutMs, () => { listened = true })

  for (await settle(over); !over() && !listened && !broken; await settle(over)) {
    if (abortAt !== undefined && requests.length >= abortAt) break
    let next: { due: Ms; fn: () => void } | undefined
    for (const timer of timers) if (!next || timer.due < next.due) next = timer
    if (!next) { stuck = true; break }
    timers.delete(next)
    now = Math.max(now, next.due)
    next.fn()
  }
  const endedAlone = over(), failedAt = lastRequest
  controller.abort(new DOMException('the core ended this call', 'AbortError'))
  await settle(over)

  if (broken) return { words: broken, requests }
  if (stuck) return { words: 'it did not end: it waits for something other than ctx.fetch', requests }
  if (!over()) return { words: 'it went on after its signal was aborted', requests }
  if (threw && !(listened && !endedAlone)) {
    const error = threw.value, badShape = error instanceof SyntaxError || error instanceof Error && error.name === 'BadPayload'
    const fails = failedAt ?? (badShape ? 'bad-payload' : 'plugin-error')
    return { is: { fails }, words: `${fails} (${String(error)})`, requests }
  }
  if (source.mode === 'lookup') {
    const gave = (returned?.value ?? {}) as { found?: { callsign?: unknown }; unknown?: unknown }
    if (gave.unknown !== true && !isText(gave.found?.callsign)) return { is: { fails: 'plugin-error' }, words: 'neither { found } with a callsign nor { unknown: true }', gave, requests }
    return { is: { found: gave.unknown !== true }, words: gave.unknown === true ? 'unknown' : 'found', gave, requests }
  }
  try {
    if (source.mode === 'poll') batches.push(checkBatch(returned?.value, source.provides))
  } catch (error) { return { is: { fails: 'bad-payload' }, words: `bad-payload (${String(error)})`, requests } }
  let rows = 0, rejected = 0
  for (const { positions, schedule, bulletins, links, weather, rejected: bad } of batches) {
    for (const list of [positions, schedule, bulletins, links]) rows += list?.length ?? 0
    if (weather) rows++
    rejected += bad?.count ?? 0
  }
  return { is: { rows, rejected }, words: `${rows} rows and ${rejected} rejected`, gave: batches, requests }
}

// ---------------------------------------------------------------- all of it

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const meets = (expect: ConformanceCase['expect'], is: Outcome['is']): boolean => {
  if (!is) return false
  if ('rows' in expect) return 'rows' in is && is.rows === expect.rows && is.rejected === expect.rejected
  if ('found' in expect) return 'found' in is && is.found === expect.found
  return 'fails' in is && is.fails === expect.fails
}

// Runs the plugin against each case, then checks the rules that hold for all: a valid declaration; good rows survive
// bad ones; an aborted signal ends the call; the same `config` object gives independent state for each app.
export const checkSource = async (source: Source, options: { pack: AirportPack; config?: ConfigValues; now: number; cases: ConformanceCase[] }): Promise<ConformanceResult[]> => {
  const { pack, now, cases } = options, given = options.config ?? {}
  const problems = declarationProblems(source, given)
  if (cases.length === 0) problems.push('there are no cases, so nothing was tried')
  const results: ConformanceResult[] = [{ name: 'the declaration', ok: problems.length === 0, message: problems.join('; ') }]
  if (problems.length > 0) return results // its limits and functions cannot be relied on

  const defaults = Object.fromEntries(Object.entries(source.config ?? {}).flatMap(([name, field]) => 'default' in field && field.default !== undefined ? [[name, field.default]] : []))
  // A new config object each time: a plugin may keep its memory by that object, as one app does.
  const attempt = ({ replies }: ConformanceCase, abortAt?: number): Promise<Outcome> => run(source, { pack, now, replies, config: { ...defaults, ...given } }, abortAt)

  const outcomes: Outcome[] = []
  for (const one of cases) {
    const outcome = await attempt(one)
    outcomes.push(outcome)
    const ok = meets(one.expect, outcome.is)
    results.push({ name: one.name, ok, message: ok ? '' : `expected ${JSON.stringify(one.expect)}, but: ${outcome.words}` })
  }

  // With the case that makes the most requests, once in each of them; past 20, one more page proves nothing new.
  const most = outcomes.reduce((best, outcome, i) => outcome.requests.length > outcomes[best]!.requests.length ? i : best, 0)
  const deaf: string[] = []
  for (let nth = 1; nth <= Math.min(outcomes[most]!.requests.length, 20); nth++) {
    const outcome = await attempt(cases[most]!, nth)
    if (!outcome.is) deaf.push(`in request ${nth}: ${outcome.words}`)
  }
  results.push({ name: 'an aborted signal ends the call', ok: deaf.length === 0, message: deaf.join('; ') })

  const again = await attempt(cases[0]!), first = outcomes[0]!
  const alike = same(first.requests, again.requests) && same(first.is, again.is) && same(first.gave, again.gave)
  results.push({ name: 'a new config object starts afresh', ok: alike,
    message: alike ? '' : `"${cases[0]!.name}" went differently the second time (${first.words}, ${first.requests.length} requests; then ${again.words}, ${again.requests.length} requests). Keep what the plugin remembers in a WeakMap by ctx.config` })
  return results
}
