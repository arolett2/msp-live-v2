import { notBuilt } from '@msp-live/model'
import type { Clock, Ms } from '@msp-live/model'
import type { Fetch } from '@msp-live/server'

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
  // The newest matching rule answers. `nth` counts this rule's requests from 1.
  on(url: string | RegExp, reply: FakeReply | ((request: FakeRequest, nth: number) => FakeReply)): void
  requests(url?: string | RegExp): FakeRequest[]
  mostAtOnce(url?: string | RegExp): number
}
// A request no rule matches fails the test: it stands for contacting a real provider.
export const createFakeFetch = (clock: Clock): FakeFetch => notBuilt('createFakeFetch')
