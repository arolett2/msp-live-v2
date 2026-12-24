// Turns one request into one reply. No sockets: http.ts connects it to Node, and tests call it directly.
import { readFileSync, realpathSync } from 'node:fs'
import { extname, join, sep } from 'node:path'
import { encodeHistory } from '@msp-live/model'
import type {
  AircraftId, AirportInfoReply, AirportPack, AirportReply, ApiError, Clock, Config, DevClockReply, DevClockRequest, DevOutageRequest, DevScenarioRequest, Envelope, FlightDetail, FlightsReply,
  HistoryFlights, HistoryIndex, HistoryRange, MapSetup, SourcesReply, VisualsReply,
} from '@msp-live/model'
import { isScenarioName } from '@msp-live/source-kit'
import type { Claims } from './claims.ts'
import { HISTORY } from './history.ts'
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

type Code = ApiError['error']['code']
const STATUS: Record<Code, number> = { 'bad-request': 400, forbidden: 403, 'not-found': 404, method: 405, 'too-large': 414, internal: 500 }

// Thrown anywhere below for what the client got wrong. Its message is sent, so it never holds a path or an address.
class Refusal extends Error {
  readonly code: Code
  constructor(code: Code, message: string) { super(message); this.code = code }
}
const nothingHere = (): Refusal => new Refusal('not-found', 'There is nothing at this address.')

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json', '.geojson': 'application/json', '.map': 'application/json', '.xml': 'application/xml', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2',
}
// Our own pages are asked for again on every load, so an edit shows at once. Cesium changes only with its package. The
// address of a visual changes with its files.
const KEPT = { pages: 'no-cache', cesium: 'public, max-age=86400', visuals: 'public, max-age=31536000, immutable' } as const

const LONGEST_ADVANCE_MS = 24 * 3_600_000 // a slip of the finger would keep the server busy for ever
const HISTORIES = ['rush', 'arrival', 'departure'] as const

// ---------------------------------------------------------------- reading a request

// Pages of other sites can make a browser send requests here, under a name of theirs that leads to this computer. The
// Host header then has that name.
function checkHost(host: string | undefined, allowed: string[]): string {
  const name = /^(\[[0-9a-f:.]+\]|[^:[\]]+)(:\d+)?$/i.exec(host ?? '')?.[1]?.toLowerCase()
  if (name === undefined || !['localhost', '127.0.0.1', '[::1]', ...allowed.map((one) => one.toLowerCase())].includes(name)) {
    throw new Refusal('forbidden', 'This server does not answer to that name. Names can be added to "server.allowedHosts" in the settings.')
  }
  return host!.toLowerCase()
}

interface Address { parts: string[]; query: URLSearchParams } // parts: decoded, so one can hold a '/'
function readTarget(target: string): Address {
  if (Buffer.byteLength(target) > LIMITS.targetBytes) throw new Refusal('too-large', 'The address is too long.')
  let whole: string
  try { whole = decodeURIComponent(target) } catch { throw new Refusal('bad-request', 'The address is not encoded correctly.') }
  if (!target.startsWith('/') || whole.includes('\0')) throw new Refusal('bad-request', 'This is not an address the server understands.')
  const at = target.indexOf('?'), path = at < 0 ? target : target.slice(0, at)
  return { parts: path.slice(1).split('/').map(decodeURIComponent), query: new URLSearchParams(at < 0 ? '' : target.slice(at + 1)) }
}

function readBody(text: string | undefined): Record<string, unknown> {
  let value: unknown
  try { value = JSON.parse(text ?? '') } catch { throw new Refusal('bad-request', 'The body is not JSON.') }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refusal('bad-request', 'The body must be an object.')
  return value as Record<string, unknown>
}
const isDuration = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= LONGEST_ADVANCE_MS

// ---------------------------------------------------------------- files

// Undefined for anything that is not a file inside the folder, judged by where it really is, after links.
function fileInside(dir: string | undefined, parts: string[]): string | undefined {
  // Checked first: join() would quietly work '..' out.
  if (dir === undefined || parts.some((part) => part === '' || part === '.' || part === '..' || /[/\\]/.test(part))) return undefined
  try {
    const path = realpathSync(join(dir, ...parts))
    return path.startsWith(realpathSync(dir) + sep) ? path : undefined
  } catch (error) {
    return absent(error)
  }
}
function absent(error: unknown): undefined {
  if (['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP', 'ENAMETOOLONG'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined
  throw error
}
function readFile(path: string | undefined): Uint8Array {
  let content: Uint8Array | undefined
  if (path !== undefined) try { content = readFileSync(path) } catch (error) { absent(error) }
  if (!content) throw nothingHere()
  return content
}

// ---------------------------------------------------------------- the handler

const plainHeaders = (type: string, kept: string): Record<string, string> => ({ 'content-type': type, 'cache-control': kept, 'x-content-type-options': 'nosniff' })
const json = (status: number, body: unknown): ApiResponse => ({ status, headers: plainHeaders('application/json', 'no-store'), body: JSON.stringify(body) })

// The options are read at each request, not once: another scenario changes the epoch, the flights and the streams.
// `onFault` hears of errors that are ours. The client is told only that there was one.
export const createApi = (options: ApiOptions, onFault: (error: unknown) => void = () => {}): Handle => {
  const { config, pack } = options

  function flightDetail(id: string): FlightDetail {
    const flight = options.live.content().flights.get(id as AircraftId)
    if (!flight) throw new Refusal('not-found', 'There is no such aircraft now.')
    options.routes.want(flight.aircraftId, flight.callsign?.value)
    return { ...options.envelope(), flight, track: options.live.track(flight.aircraftId) }
  }

  // Of this server, or made up for ?simulation=. Never the first in place of the second.
  async function historyFor(query: URLSearchParams): Promise<{ envelope: Envelope; store: HistoryStore | undefined }> {
    const asked = query.get('simulation'), name = HISTORIES.find((one) => one === asked)
    if (asked === null) return { envelope: options.envelope(), store: options.history }
    if (!name) throw new Refusal('bad-request', `"simulation" must be one of ${HISTORIES.join(', ')}.`)
    if (!options.simulated) throw new Refusal('not-found', 'This server has nothing that makes up traffic.')
    const store = await options.simulated.get(name)
    return { envelope: { ...options.envelope(), mode: 'simulated', scenario: name }, store }
  }
  async function historyRange(query: URLSearchParams): Promise<HistoryRange> {
    // Number('') is 0: an empty one would be read as the year 1970.
    const time = (name: string): number => {
      const text = query.get(name) ?? ''
      if (!/^\d{1,15}(\.\d+)?$/.test(text)) throw new Refusal('bad-request', `"${name}" must be a time in milliseconds.`)
      return Number(text)
    }
    const from = time('from'), to = time('to')
    if (to < from) throw new Refusal('bad-request', '"to" must not be before "from".')
    if (to - from > HISTORY.rangeMs) throw new Refusal('bad-request', `At most ${HISTORY.rangeMs / 60_000} minutes can be asked for at once.`)
    const { envelope, store } = await historyFor(query)
    return encodeHistory(envelope, from, to, store?.range(from, to) ?? [])
  }

  const replies: Record<string, (query: URLSearchParams) => Envelope | Promise<Envelope>> = {
    airport: (): AirportReply => ({ ...options.envelope(), pack, map: options.map }),
    'airport/info': (): AirportInfoReply => ({ ...options.envelope(), weather: options.claims.weatherReply(), ...options.claims.bulletins(), links: options.claims.links() }),
    flights: (): FlightsReply => {
      const { flights, state } = options.live.content()
      return { ...options.envelope(), ...state, epoch: options.epoch, seq: options.hub.seq(), flights: [...flights.values()] }
    },
    history: historyRange,
    'history/index': async (query): Promise<HistoryIndex> => {
      const { envelope, store } = await historyFor(query)
      return { ...envelope, ...(store?.index() ?? { enabled: false, frames: 0, simulatedFrames: 0, buckets: [], movements3h: 0 }) }
    },
    'history/flights': async (query): Promise<HistoryFlights> => {
      const { envelope, store } = await historyFor(query)
      return { ...envelope, enabled: store !== undefined, flights: store?.movements() ?? [] }
    },
    visuals: (): VisualsReply => {
      const { models, maps, problems } = options.visuals(), inUse = maps.findIndex(({ id }) => id === options.map.id)
      return { ...options.envelope(), aircraft: models, maps: maps.map((map, i) => ({ ...map, inUse: i === inUse })), problems }
    },
    sources: (): SourcesReply => ({ ...options.envelope(), sources: options.live.content().state.sources }),
  }

  const devReplies = (dev: DevActions): Record<string, ((body: Record<string, unknown>) => Promise<Envelope>) | undefined> => ({
    scenario: dev.scenario && (async ({ scenario }) => {
      if (typeof scenario !== 'string' || !isScenarioName(scenario)) throw new Refusal('bad-request', 'There is no such scenario.')
      dev.scenario!({ scenario })
      return options.envelope()
    }),
    outage: async ({ source, failing, retryInMs }) => {
      if (typeof failing !== 'boolean') throw new Refusal('bad-request', '"failing" must be true or false.')
      if (retryInMs !== undefined && !isDuration(retryInMs)) throw new Refusal('bad-request', '"retryInMs" must be a number from 0 to one day.')
      if (source !== undefined && !options.live.content().state.sources.some(({ id }) => id === source)) throw new Refusal('bad-request', 'There is no such source.')
      dev.outage({ failing, ...(source === undefined ? {} : { source: source as string }), ...(retryInMs === undefined ? {} : { retryInMs }) })
      return options.envelope()
    },
    clock: dev.clock && (async ({ advanceMs, hold }): Promise<DevClockReply> => {
      if (!isDuration(advanceMs)) throw new Refusal('bad-request', '"advanceMs" must be a number from 0 to one day.')
      if (hold !== undefined && typeof hold !== 'boolean') throw new Refusal('bad-request', '"hold" must be true or false.')
      await dev.clock!({ advanceMs, ...(hold === undefined ? {} : { hold }) })
      return { ...options.envelope(), epoch: options.epoch, seq: options.hub.seq() }
    }),
  })

  function onlyReading(method: string): void {
    if (method !== 'GET' && method !== 'HEAD') throw new Refusal('method', 'This address can only be read, with GET.')
  }

  async function answerDev(name: string, request: ApiRequest, host: string): Promise<ApiResponse> {
    const actions = options.dev && devReplies(options.dev), act = actions && Object.hasOwn(actions, name) ? actions[name] : undefined
    if (!act) throw nothingHere()
    if (request.method !== 'POST') throw new Refusal('method', 'This address takes POST only.')
    // A browser always says which page a POST comes from; what does not say so is refused too.
    if (request.headers['origin']?.toLowerCase() !== `http://${host}`) throw new Refusal('forbidden', 'Only a page of this server may ask for this.')
    return json(200, await act(readBody(request.body)))
  }

  function answerFile(parts: string[], target: string): ApiResponse {
    const [first, ...rest] = parts
    // The addresses of visuals are looked up in a list as they are; nothing is worked out from them.
    if (first === 'visuals') return file(options.visuals().file(`/${parts.join('/')}`), KEPT.visuals)
    if (first === 'cesium') return file(fileInside(options.cesiumDir, rest), KEPT.cesium)
    return file(fileInside(options.pagesDir, /^\/(\?|$)/.test(target) ? ['index.html'] : parts), KEPT.pages)
  }
  function file(path: string | undefined, kept: string): ApiResponse {
    const body = readFile(path), type = TYPES[extname(path!).toLowerCase()] ?? 'application/octet-stream'
    return { status: 200, headers: { ...plainHeaders(type, kept), ...(type.startsWith('text/html') ? pageHeaders(options.map) : {}) }, body }
  }

  async function answer(request: ApiRequest): Promise<ApiResponse> {
    const { method, target } = request, host = checkHost(request.headers['host'], config.server.allowedHosts), { parts, query } = readTarget(target)
    if (parts[0] !== 'api') { onlyReading(method); return answerFile(parts, target) }
    if (parts[1] !== 'v1') throw nothingHere()
    const [, , first, second] = parts, path = parts.slice(2).join('/')
    if (first === 'dev' && second !== undefined && parts.length === 4) return answerDev(second, request, host)
    onlyReading(method)
    if (path === 'stream') return { status: 200, headers: plainHeaders('text/event-stream; charset=utf-8', 'no-store'), stream: (sink) => options.hub.open(sink) }
    // By its place, not from `path`: an id can hold a '/'.
    if (first === 'flights' && second !== undefined && parts.length === 4) return json(200, flightDetail(second))
    if (parts.length > 4 || !Object.hasOwn(replies, path)) throw nothingHere()
    return json(200, await replies[path]!(query))
  }

  return async (request) => {
    try { return await answer(request) } catch (error) {
      const known = error instanceof Refusal
      if (!known) onFault(error)
      const { code, message } = known ? error : { code: 'internal' as const, message: 'Something went wrong in the server.' }
      const refused = json(STATUS[code], { error: { code, message } } satisfies ApiError)
      if (code === 'method') refused.headers['allow'] = request.target.startsWith('/api/v1/dev/') ? 'POST' : 'GET, HEAD'
      return refused
    }
  }
}

// Security headers for every page, with the chosen map's tile hosts as the only other allowed connections. Cesium sets
// inline styles and needs WebAssembly. As docs/ARCHITECTURE-viewer.md has it, section 15.
export const pageHeaders = (map: MapSetup): Record<string, string> => {
  const hosts = [...new Set(map.tiles.map(({ url }) => new URL(url).origin))].map((host) => ` ${host}`).join('')
  return {
    'content-security-policy': [
      "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "style-src 'self' 'unsafe-inline'", `img-src 'self' data: blob:${hosts}`, `connect-src 'self'${hosts}`,
      "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
    ].join('; '),
  }
}
