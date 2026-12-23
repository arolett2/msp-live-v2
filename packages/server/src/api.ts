// Turns one request into one reply. No sockets: http.ts connects it to Node, and tests call it directly.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Clock, Config, DevClockRequest, DevOutageRequest, DevScenarioRequest, Envelope, MapSetup } from '@msp-live/model'
import type { Claims } from './claims.ts'
import type { HistoryStore } from './history.ts'
import type { Live } from './live.ts'
import type { RouteBook } from './route-book.ts'
import type { SimulatedHistories } from './simulated-history.ts'
import type { StreamHub, StreamSink } from './stream.ts'
import type { Visuals } from './visuals.ts'

export interface ApiRequest {
  method: string
  target: string                       // exactly as received: '/api/v1/history?from=1&to=2', not yet decoded
  headers: Readonly<Record<string, string | undefined>> // names in lower case
  body?: string
}
export interface ApiResponse {
  status: number
  headers: Record<string, string>
  body?: string | Uint8Array           // not compressed; http.ts does that
  stream?: (sink: StreamSink) => () => void // only for GET /stream, instead of a body
}
export const LIMITS = { targetBytes: 2 * 1024, headerBytes: 8 * 1024, bodyBytes: 4 * 1024 } as const

export interface DevActions {          // given only in development mode; without it those addresses answer 404
  scenario?(request: DevScenarioRequest): void // absent when the server is not simulating
  outage(request: DevOutageRequest): void
  clock?(request: DevClockRequest): Promise<void> // absent when the clock cannot be moved. The reply is a DevClockReply
}
export interface ApiOptions {
  config: Config
  pack: AirportPack
  clock: Clock
  envelope(): Envelope
  epoch: string
  live: Live
  hub: StreamHub
  claims: Claims
  routes: RouteBook
  history?: HistoryStore               // absent: history is off
  simulated?: SimulatedHistories       // absent: ?simulation= answers 404
  visuals(): Visuals
  map: MapSetup
  pagesDir?: string                    // built pages; absent: every page answers 404
  cesiumDir?: string
  dev?: DevActions
}
export type Handle = (request: ApiRequest) => Promise<ApiResponse> // never rejects
export const createApi = (options: ApiOptions): Handle => notBuilt('createApi')

// Security headers for every page, with the chosen map's tile hosts as the only other allowed connections.
export const pageHeaders = (map: MapSetup): Record<string, string> => notBuilt('pageHeaders')
