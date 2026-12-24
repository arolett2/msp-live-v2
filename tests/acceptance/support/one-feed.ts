// Private tests only: one fake feed on this computer for the old app and the new one, and the traffic it gives. The
// traffic is the simulated rush or one of the old app's recordings, which are read through OLD_APP when a test runs.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Ms, PollSource } from '@msp-live/model'
import { readReadsb } from '@msp-live/source-kit'
import { createScenario } from '../../../sources/simulator/index.ts'
import { rowOf } from '../../fixtures/readsb.ts'
import { testPack } from '../../harness/index.ts'
import type { Check } from '../../harness/index.ts'
import { lines, readJson } from './recordings.ts'
import type { FeedRow } from './recordings.ts'

export const STEP_MS = 5000            // of traffic between two answers: what the recordings have
const KEPT_MS = 30_000                 // an aircraft stays in the answer for this long after it was last heard

export interface Traffic { name: string; steps: FeedRow[][] }

// Each aircraft from its own newest row, with the age it has at that moment.
interface Timed { t: Ms; row: FeedRow }
const stepsOf = (rows: Iterable<Timed>, from: Ms, count: number): FeedRow[][] => {
  const newest = new Map<string, Timed>(), steps: FeedRow[][] = [], all = [...rows].sort((a, b) => a.t - b.t)
  for (let step = 0, next = 0; step < count; step++) {
    const now = from + step * STEP_MS
    for (; next < all.length && all[next]!.t <= now; next++) newest.set(all[next]!.row.hex, all[next]!)
    steps.push([...newest.values()].filter(({ t }) => now - t < KEPT_MS).map(({ t, row }) => ({ ...row, seen_pos: (now - t) / 1000 })))
  }
  return steps
}

export const rush = (count: number): Traffic => {
  const from = Date.UTC(2026, 0, 15, 18), scenario = createScenario('rush', 7, testPack('kmsp'), { startMs: from }), rows: Timed[] = []
  for (let now = from; now <= from + count * STEP_MS; now += 1000) for (const report of scenario.batch(now).positions ?? []) rows.push({ t: report.observedAt, row: rowOf(report) as FeedRow })
  return { name: 'the simulated rush', steps: stepsOf(rows, from, count) }
}

// Two short recordings: [aircraft, latitude and longitude in 1e-5 degrees, feet or -1 on the ground, knots, track, feet a
// minute, heading, age in seconds], and for each aircraft [address, callsign, registration, type, category].
type Row = [number, number, number, number, number | null, number | null, number | null, (number | null)?, (number | null)?]
interface Cut { ac: [string, string | null, string | null, string | null, string | null][]; frames: { t: Ms; r: Row[] }[] }
const present = <T extends object>(values: T): object => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined && value !== ''))
export const cut = (name: string, file: string, count: number): Traffic => {
  const { ac, frames } = readJson<Cut>(file), rows: Timed[] = []
  for (const { t, r } of frames) for (const [index, lat, lon, feet, gs, track, fpm, heading, age] of r) {
    const [hex, flight, registration, type, category] = ac[index]!, onGround = feet === -1
    rows.push({ t: t - (age ?? 0) * 1000, row: { hex, lat: lat / 1e5, lon: lon / 1e5, alt_baro: onGround ? 'ground' : feet, ...present({ flight, r: registration, t: type, category, gs, track, true_heading: heading, ...(onGround ? {} : { baro_rate: fpm }) }) } })
  }
  return { name, steps: stepsOf(rows, frames[0]!.t, count) }
}
// A part of the long one, as the feed sent it.
export const morning = async (name: string, file: string, from: Ms, count: number): Promise<Traffic> => {
  const rows: Timed[] = []
  for await (const frame of lines<{ now: Ms; ac: FeedRow[] }>(file)) {
    if (frame.now < from - KEPT_MS) continue
    if (frame.now > from + count * STEP_MS) break
    for (const row of frame.ac) if (row.lat !== undefined && row.lon !== undefined) rows.push({ t: frame.now - (row.seen_pos ?? 0) * 1000, row })
  }
  return { name, steps: stepsOf(rows, from, count) }
}

// GET /ac answers with the step that is set. Its clock is this computer's, a little ahead: the old page then takes the
// answer as no older than its rows say, however busy this computer is. `asked` counts the requests of the old app.
export interface Feed { url: string; step: number; asked: number; askedAt: number; source: PollSource; read: number }
export const serveFeed = async (check: Check, { steps }: Traffic): Promise<Feed> => {
  const server = createServer(({ url }, reply) => {
    const { pathname } = new URL(url ?? '/', 'http://feed.invalid')
    if (pathname === '/ac') { feed.asked++; feed.askedAt = Date.now() }
    reply.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
    reply.end(JSON.stringify({ now: Date.now() + 1000, ac: steps[feed.step] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  check.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() }))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const feed: Feed = {
    url: `${at}/ac`, step: 0, asked: 0, askedAt: 0, read: 0,
    // The same answer for the new server, whose clock the test holds: so `now` is that clock's.
    source: {
      interfaceVersion: 1, id: 'one-feed', name: 'One feed', provides: ['positions'], mode: 'poll', limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 20_000 },
      terms: { attribution: 'Made for a test', use: 'any', mayRecord: true, mayRedistribute: true }, intervalMs: STEP_MS, idleIntervalMs: STEP_MS,
      async poll({ now }) {
        const { ac } = await (await fetch(`${at}/new`)).json() as { ac: unknown[] }
        feed.read++
        return readReadsb({ now: now(), ac }, { sourceId: 'one-feed', list: 'ac' })
      },
    },
  }
  return feed
}
