// The browser side of API v1. The only file that calls fetch.
import type {
  AircraftId, AirportInfoReply, AirportReply, DevClockReply, DevClockRequest, FlightDetail, HistoryFlights, HistoryIndex, HistoryRange, Ms, VisualsReply,
} from '@msp-live/model'

const RANGE_MS = 30 * 60_000           // the most the server gives at once

export type Simulation = 'rush' | 'arrival' | 'departure'
export interface Api {
  airport(): Promise<AirportReply>
  info(): Promise<AirportInfoReply>
  visuals(): Promise<VisualsReply>
  flight(id: AircraftId): Promise<FlightDetail | undefined> // undefined: not here any more
  historyIndex(simulation?: Simulation): Promise<HistoryIndex>
  history(from: Ms, to: Ms, simulation?: Simulation): Promise<HistoryRange> // splits ranges over 30 min
  historyFlights(simulation?: Simulation): Promise<HistoryFlights>
}

export function createApi(fetch: typeof globalThis.fetch): Api {
  // Undefined: the server says that it does not have it.
  async function ask<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T | undefined> {
    const search = new URLSearchParams(Object.entries(query).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])))
    const response = await fetch(`/api/v1/${path}${search.size > 0 ? `?${search}` : ''}`)
    if (response.status === 404) return undefined
    if (!response.ok) throw new Error(`The server answered ${response.status} to ${path}`)
    return await response.json() as T
  }
  async function get<T>(...asked: Parameters<typeof ask>): Promise<T> {
    const body = await ask<T>(...asked)
    if (body === undefined) throw new Error(`The server does not know ${asked[0]}`)
    return body
  }
  return {
    airport: () => get('airport'),
    info: () => get('airport/info'),
    visuals: () => get('visuals'),
    flight: (id) => ask(`flights/${encodeURIComponent(id)}`),
    historyIndex: (simulation) => get('history/index', { simulation }),
    async history(from, to, simulation) {
      const asked: Promise<HistoryRange>[] = []
      // Both ends belong to a range, so the next piece begins 1 ms later.
      for (let start = from; start <= to; start += RANGE_MS + 1) asked.push(get('history', { from: start, to: Math.min(to, start + RANGE_MS), simulation }))
      return joined(from, to, await Promise.all(asked))
    },
    historyFlights: (simulation) => get('history/flights', { simulation }),
  }
}

/** Tests only: moves or holds the server's clock. Undefined: this server's cannot be moved. */
export const createDevClock = (fetch: typeof globalThis.fetch) => async (body: DevClockRequest): Promise<DevClockReply | undefined> => {
  const response = await fetch('/api/v1/dev/clock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`The server answered ${response.status} to dev/clock`)
  return await response.json() as DevClockReply
}

// Each piece numbers its identities, statuses and sources from 0. The lists are put one after the other.
function joined(from: Ms, to: Ms, pieces: HistoryRange[]): HistoryRange {
  const [first, ...others] = pieces
  if (!first) throw new RangeError('a range of history ends before it begins')
  const all: HistoryRange = { ...first, from, to, identities: [...first.identities], statuses: [...first.statuses], sources: [...first.sources], frames: [...first.frames] }
  for (const piece of others) {
    const { identities: { length: i }, statuses: { length: s }, sources: { length: q } } = all
    all.identities.push(...piece.identities); all.statuses.push(...piece.statuses); all.sources.push(...piece.sources)
    for (const frame of piece.frames) {
      all.frames.push({ ...frame, rows: frame.rows.map(([identity, status, source, ...rest]) => [identity + i, status + s, source + q, ...rest]) })
    }
  }
  return all
}
