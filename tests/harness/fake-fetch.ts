import type { Clock, Ms } from '@msp-live/model'
import type { Fetch } from '@msp-live/server'
import { failPart } from './acceptance.ts'

export interface FakeReply {
  status?: number                      // default 200
  headers?: Record<string, string>
  body?: string | Uint8Array | object  // an object is sent as JSON
  afterMs?: number                     // on the test's clock; default 0
  fails?: 'network' | 'never'          // 'never' answers only by rejecting when the signal aborts
}
export interface FakeRequest { url: string; at: Ms; endedAt?: Ms; headers: Record<string, string> }
export interface FakeFetch {
  fetch: Fetch
  // The newest matching rule answers. `nth` counts this rule's requests from 1. A string must be the whole address.
  on(url: string | RegExp, reply: FakeReply | ((request: FakeRequest, nth: number) => FakeReply)): void
  requests(url?: string | RegExp): FakeRequest[]
  mostAtOnce(url?: string | RegExp): number
}

// `search` starts at the beginning each time, also for an expression with the g flag.
const matches = (url: string, wanted: string | RegExp | undefined): boolean =>
  wanted === undefined || (typeof wanted === 'string' ? url === wanted : url.search(wanted) >= 0)

function response({ status = 200, headers = {}, body }: FakeReply): Response {
  if (body === undefined || typeof body === 'string' || body instanceof Uint8Array) {
    return new Response(body as BodyInit | undefined ?? null, { status, headers })
  }
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

// A request no rule matches fails the test: it stands for contacting a real provider.
export const createFakeFetch = (clock: Clock): FakeFetch => {
  const rules: { url: string | RegExp; reply: Parameters<FakeFetch['on']>[1]; count: number }[] = []
  const all: FakeRequest[] = []
  // Starts and ends in the order they happened: two requests at one moment of a virtual clock may or may not overlap.
  const events: { request: FakeRequest; change: 1 | -1 }[] = []

  const answer = (request: FakeRequest): FakeReply => {
    const rule = rules.findLast((candidate) => matches(request.url, candidate.url))
    if (!rule) throw new Error(`a request to an address no rule names: ${request.url}`)
    rule.count++
    return typeof rule.reply === 'function' ? rule.reply(request, rule.count) : rule.reply
  }

  return {
    fetch: (url, { headers, signal }) => new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason) // as the real one: nothing is sent
      const request: FakeRequest = { url, at: clock.now(), headers: { ...headers } }
      all.push(request)
      events.push({ request, change: 1 })
      let cancelTimer = (): void => {}
      const end = (settle: () => void): void => {
        cancelTimer()
        signal.removeEventListener('abort', onAbort)
        request.endedAt = clock.now()
        events.push({ request, change: -1 })
        settle()
      }
      const onAbort = (): void => end(() => reject(signal.reason))
      signal.addEventListener('abort', onAbort)

      let reply: FakeReply, made: Response | undefined
      try {
        reply = answer(request)
        if (!reply.fails) made = response(reply)
      } catch (error) {
        // The code under test is built to survive a failing source, so the rejection alone would go unnoticed.
        failPart(error as Error)
        return end(() => reject(error))
      }
      if (reply.fails === 'never') return
      const finish = (): void => end(() => {
        if (made) resolve(made)
        else reject(new TypeError('fetch failed'))
      })
      if (reply.afterMs) cancelTimer = clock.setTimer(finish, reply.afterMs)
      else finish()
    }),
    on: (url, reply) => { rules.push({ url, reply, count: 0 }) },
    requests: (url) => all.filter((request) => matches(request.url, url)),
    mostAtOnce(url) {
      let open = 0, most = 0
      for (const { request, change } of events) if (matches(request.url, url)) most = Math.max(most, open += change)
      return most
    },
  }
}
