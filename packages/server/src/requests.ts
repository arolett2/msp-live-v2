// Every HTTP request of one source goes through here: slots, the gap, the daily limit, the time-out, the size limit and
// Retry-After. Nothing else in the server calls the injected fetch.
import type { Clock, Limits, Ms, SourceHealth } from '@msp-live/model'
import type { Fetch } from './scheduler.ts'
import type { RequestCounts } from './storage.ts'

export type FailureWord = NonNullable<SourceHealth['lastError']>

// The old app introduced itself the same way: a provider that minds can see what we are.
const USER_AGENT = 'msp-live-v2 (personal non-commercial viewer)'

export class RequestFailed extends Error {
  word: FailureWord
  retryAfterMs: number | undefined     // set only when the provider named a time
  constructor(word: FailureWord, message: string, retryAfterMs?: number) {
    super(message)
    this.word = word
    this.retryAfterMs = retryAfterMs
  }
}

// One run of a plugin, as far as its requests are concerned.
export interface Asker {
  signal: AbortSignal
  wholeReply: boolean                  // false for a stream: it gets the reply as soon as the headers are there
  failure: RequestFailed | undefined   // of the last request that ended; undefined when that was a good one
  // The provider told us to go away, or we may not ask. The run is over, whatever the plugin makes of it, and the
  // source must rest before this returns: the next request in the queue could otherwise go out.
  refused(failure: RequestFailed): void
}

export interface Requests {
  // Only for a run that is not over. It does not settle when the run was ended by it, or while it waited.
  send(asker: Asker, url: string, headers: Record<string, string> | undefined): Promise<Response>
  refuseQueued(failure: RequestFailed): void
  stop(): void
}

// Retry-After as seconds or a date, in ms from `now`, on the clock that wrote the date. Undefined when it cannot be read.
export function retryAfterMs(header: string | null, now: Ms): number | undefined {
  const text = header?.trim() ?? '', LAST_DATE = 8.64e15
  if (/^\d+(\.\d+)?$/.test(text)) return Math.min(Math.ceil(Number(text) * 1000), LAST_DATE - now)
  // Date.parse reads almost anything as a date ('-5' is in 2001), so only what begins like one of the three HTTP forms,
  // or like an ISO date. The oldest HTTP form has no zone and means UTC.
  if (!/^((mon|tue|wed|thu|fri|sat|sun)[a-z]*,? |\d{4}-\d\d-\d\dT)/i.test(text)) return undefined
  const at = Date.parse(/(GMT|UTC|Z|[+-]\d\d:?\d\d)$/i.test(text) ? text : `${text}${text.includes('T') && /^\d/.test(text) ? 'Z' : ' GMT'}`)
  return Number.isNaN(at) ? undefined : Math.max(0, at - now)
}

interface Entry { start(): void; refuse(failure: RequestFailed): void }

export function createRequests(options: {
  sourceId: string
  limits: Limits
  maxReplyBytes: number
  clock: Clock
  fetch: Fetch
  counts: RequestCounts
  mustWait(): RequestFailed | undefined // why nothing may be asked now. Looked at just before each request goes out
}): Requests {
  const { sourceId, limits, maxReplyBytes, clock, counts } = options
  let queue: Entry[] = [], open = 0, lastAt: Ms | undefined
  let cancelPump: (() => void) | undefined

  // How long until the gap is over. A computer clock that was set back must not stretch it.
  const gapLeft = (): number => lastAt === undefined ? 0 : Math.min(limits.minRequestGapMs, lastAt + limits.minRequestGapMs - clock.now())
  function pumpIn(ms: number): void {
    cancelPump ??= clock.setTimer(() => {
      cancelPump = undefined
      if (lastAt !== undefined && clock.now() < lastAt) lastAt = undefined
      pump()
    }, ms)
  }
  function pump(): void {
    while (queue.length > 0 && open < limits.maxConcurrent) {
      const left = gapLeft()
      if (left > 0) { pumpIn(left); return }
      queue.shift()!.start()
    }
  }

  // Undefined: go. Counts the request, so call it just before the request goes out.
  function claim(): RequestFailed | undefined {
    if (limits.perDay !== undefined && counts.today(sourceId) >= limits.perDay) return new RequestFailed('rate-limited', `the ${limits.perDay} requests of today are used up`)
    try { counts.add(sourceId, limits.perDay !== undefined) } catch (error) {
      return new RequestFailed('plugin-error', `nothing was asked, because the number of requests could not be saved (${(error as NodeJS.ErrnoException).code ?? 'unknown reason'})`)
    }
    open++
    lastAt = clock.now()
    return undefined
  }

  async function ask(asker: Asker, url: string, headers: Record<string, string>): Promise<Response> {
    const { signal } = asker, own = new AbortController()
    let late = false, ended = false
    const cancelTimer = clock.setTimer(() => { late = true; own.abort(new Error('timed out')) }, limits.timeoutMs)
    const end = (): void => {
      if (ended) return
      ended = true
      cancelTimer()
      signal.removeEventListener('abort', stop)
      open--
      // Not at once: the plugin may be about to fail over this reply, and then the next in the queue must not go out.
      if (queue.length > 0) pumpIn(0)
    }
    const stop = (): void => { own.abort(signal.reason); end() }
    signal.addEventListener('abort', stop)
    try {
      // A redirect followed by fetch would be a second request that nobody counted, so it comes back as it is. The
      // type of Fetch does not know the option; the real fetch does.
      const init = { headers, signal: own.signal, redirect: 'manual' }
      const reply = await options.fetch(url, init)
      const failure = reply.ok ? undefined : refusal(reply)
      if (failure?.word === 'rate-limited' || failure?.retryAfterMs) throw failure
      if (reply.ok && !asker.wholeReply) {
        cancelTimer()
        asker.failure = undefined
        return whileOpen(reply, end)
      }
      const body = await readWhole(reply, maxReplyBytes)
      if (ended) throw signal.reason
      asker.failure = failure
      end()
      const { status, statusText } = reply
      return new Response(body.length > 0 ? body : null, { status, statusText, headers: reply.headers })
    } catch (error) {
      if (signal.aborted) throw error
      const failure = error instanceof RequestFailed ? error
        : late ? new RequestFailed('timeout', `no whole reply within ${limits.timeoutMs / 1000} s`)
          : new RequestFailed('network', `the request could not be made (${reasonOf(error)})`)
      asker.failure = failure
      if (failure.word === 'rate-limited' || failure.retryAfterMs) asker.refused(failure)
      own.abort(failure)               // lets go of a body nobody will read
      end()
      throw failure
    }
  }

  function refusal(reply: Response): RequestFailed {
    const header = reply.headers.get('retry-after'), now = clock.now(), sentAt = Date.parse(reply.headers.get('date') ?? '')
    // A provider whose clock is slow names a date that looks nearer to us than it means. Its own Date tells.
    const wait = Math.max(retryAfterMs(header, now) ?? 0, Number.isNaN(sentAt) ? 0 : retryAfterMs(header, sentAt) ?? 0)
    // 0, or a date that has passed, names no time to wait.
    return new RequestFailed(reply.status === 429 ? 'rate-limited' : 'http-error', `answered ${reply.status}`, wait || undefined)
  }

  return {
    send: (asker, url, given = {}) => new Promise((resolve, reject) => {
      const headers = new Headers({ 'user-agent': USER_AGENT })
      try {
        new URL(url)                   // throws for what is no address, before it is counted
        for (const [name, value] of Object.entries(given)) headers.set(name, value)
      } catch (error) {
        // Not a plain rejection: a plugin that just tries again would get the next one at once, for ever, and nothing
        // else in the process would have a turn.
        asker.refused(new RequestFailed('plugin-error', `a request that cannot be made (${(error as Error).message})`))
        return
      }
      const leave = (): void => { queue = queue.filter((other) => other !== entry) }
      const entry: Entry = {
        start() {
          const failure = options.mustWait() ?? claim()
          if (failure) { entry.refuse(failure); return }
          asker.signal.removeEventListener('abort', leave)
          ask(asker, url, Object.fromEntries(headers)).then(resolve, reject)
        },
        refuse(failure) {
          asker.signal.removeEventListener('abort', leave)
          asker.refused(failure)
        },
      }
      asker.signal.addEventListener('abort', leave)
      queue.push(entry)
      pump()
    }),
    refuseQueued(failure) {
      const waiting = queue
      queue = []
      for (const entry of waiting) entry.refuse(failure)
    },
    stop() { cancelPump?.(); cancelPump = undefined },
  }
}

// Node hides the cause ('ECONNREFUSED') behind 'fetch failed'. The message of the cause can hold an address, its code cannot.
const reasonOf = (error: unknown): string => {
  const { name, cause } = error as { name?: unknown; cause?: { code?: unknown } }
  return String(cause?.code ?? name ?? 'unknown reason')
}

async function readWhole(reply: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = (): RequestFailed => new RequestFailed('bad-payload', `a reply of over ${maxBytes / 1024 / 1024} MB`)
  if (Number(reply.headers.get('content-length')) > maxBytes) throw tooLarge()
  const parts: Uint8Array[] = []
  let size = 0
  // The size is counted after unpacking, so a small reply that unpacks into a huge one is stopped too.
  const reader = reply.body?.getReader()
  for (let next = await reader?.read(); next?.value; next = await reader?.read()) {
    size += next.value.length
    if (size > maxBytes) throw tooLarge()
    parts.push(next.value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const part of parts) { whole.set(part, at); at += part.length }
  return whole
}

// The same reply, with `end` called when its body has ended: until then it is an open request and holds its slot.
function whileOpen(reply: Response, end: () => void): Response {
  if (!reply.body) { end(); return reply }
  const reader = reply.body.getReader()
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (!done) { controller.enqueue(value); return }
        end()
        controller.close()
      } catch (error) { end(); controller.error(error) }
    },
    cancel(reason) { end(); return reader.cancel(reason) },
  })
  return new Response(body, { status: reply.status, statusText: reply.statusText, headers: reply.headers })
}
