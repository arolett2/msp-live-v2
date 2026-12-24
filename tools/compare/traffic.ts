// The one feed of both apps: the simulated rush, as a readsb provider would send it.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AirportPack, Ms, PollSource } from '@msp-live/model'
import { readReadsb } from '@msp-live/source-kit'
import { createScenario } from '../../sources/simulator/index.ts'
import { rowOf } from '../../tests/fixtures/readsb.ts'
import type { ReadsbRow } from '../../tests/fixtures/readsb.ts'

export const POLL_MS = 2000            // the old page asks this often
const REPORT_MS = 1000, SEED = 7
const KEPT_MS = 30_000                 // an aircraft stays in the answer for this long after it was last heard

/** `rowsAt` gives what the feed says at a time. It has something new only every 2 s, counted from the start, so that two
 * pages that ask at different moments between two of those know the same. The age of each report goes on. */
export interface Traffic { rowsAt(now: Ms): ReadsbRow[] }
export function createTraffic(pack: AirportPack, startMs: Ms): Traffic {
  const scenario = createScenario('rush', SEED, pack, { startMs }), newest = new Map<string, { at: Ms; row: ReadsbRow }>()
  let heard = startMs - REPORT_MS
  return {
    rowsAt(now) {
      const until = startMs + Math.floor((now - startMs) / POLL_MS) * POLL_MS
      if (until < heard) throw new RangeError('this feed cannot go back')
      while (heard < until) {
        heard += REPORT_MS
        for (const report of scenario.batch(heard).positions ?? []) newest.set(report.aircraftId, { at: report.observedAt, row: rowOf(report) })
      }
      return [...newest.values()].filter(({ at }) => until - at < KEPT_MS).map(({ at, row }) => ({ ...row, seen_pos: (now - at) / 1000 }))
    },
  }
}

/** For the new server, which asks in this process and by its own held clock. */
export const sourceOf = (traffic: Traffic): PollSource => ({
  interfaceVersion: 1, id: 'one-feed', name: SOURCE_NAME, provides: ['positions'], mode: 'poll', limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 20_000 },
  terms: { attribution: 'Made for a comparison', use: 'any', mayRecord: true, mayRedistribute: true }, intervalMs: POLL_MS, idleIntervalMs: POLL_MS,
  poll: async ({ now }) => readReadsb({ now: now(), ac: traffic.rowsAt(now()) }, { sourceId: 'one-feed', list: 'ac' }),
})
/** Both pages name their source, and the old ground map accepts only a provider that it knows. */
export const SOURCE_NAME = 'adsb.lol'

/** For the old server, which goes by this computer's clock: only the ages of the reports are of the held time. */
export interface OldFeed { url: string; askedAt: Ms; close(): Promise<void> }
export async function serveFeed(traffic: Traffic, now: () => Ms): Promise<OldFeed> {
  const server = createServer((_, reply) => {
    feed.askedAt = Date.now()
    reply.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
    // A little ahead, so that the old page does not add the time the answer takes to the ages in it.
    reply.end(JSON.stringify({ now: Date.now() + 1000, ac: traffic.rowsAt(now()) }))
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const feed: OldFeed = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/ac`, askedAt: 0,
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections() }),
  }
  return feed
}
