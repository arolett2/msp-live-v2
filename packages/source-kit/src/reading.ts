// Helpers for reading provider replies. Ports server/normalize.mjs.
import { BadPayload, isAircraftId } from '@msp-live/model'
import type { AircraftId, Batch, Method, Ms, PositionReport, SourceContext } from '@msp-live/model'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

// Numbers sent as text are accepted.
export const readNumber = (value: unknown): number | undefined => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

// Trimmed; '' is missing. A number becomes text: some feeds send a squawk that way.
export const readText = (value: unknown): string | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

// Free services ask to be told who is calling.
const USER_AGENT = 'msp-live-v2 (personal non-commercial viewer)'

export class HttpError extends Error {
  override name = 'HttpError'
  readonly status: number
  constructor(status: number) { super(`HTTP ${status}`); this.status = status }
}

// Fetches and parses JSON. A status other than 2xx throws HttpError; a body that is not JSON throws BadPayload.
// `headers` go along, such as one with a key.
export const fetchJson = async (ctx: SourceContext, url: string, headers: Record<string, string> = {}): Promise<unknown> => {
  const reply = await ctx.fetch(url, { headers: { 'User-Agent': USER_AGENT, ...headers } })
  if (!reply.ok) throw new HttpError(reply.status)
  const body = await reply.text()
  try { return JSON.parse(body) } catch { throw new BadPayload('the reply is not JSON') }
}

// 'A38237' gives 'icao:a38237'. An id that is not ICAO's ('~' in front) gives 'local:<sourceId>:<id>'.
export const aircraftIdFrom = (hex: unknown, sourceId: string): AircraftId | undefined => {
  if (typeof hex !== 'string') return undefined
  const id = hex.trim().toLowerCase()
  const made: AircraftId = /^[0-9a-f]{6}$/.test(id) ? `icao:${id}` : `local:${sourceId}:${id}`
  return isAircraftId(made) ? made : undefined
}

const METHODS: Record<string, Method> = { adsb_icao: 'adsb', adsr_icao: 'adsr', mode_s: 'mode-s', mlat: 'mlat' }
const readMethod = (type: string | undefined): Method | undefined =>
  type === undefined ? undefined : type.startsWith('tisb_') ? 'tisb' : Object.hasOwn(METHODS, type) ? METHODS[type] : 'other'

type Present<T> = { [K in keyof T]: Exclude<T[K], undefined> }
// A missing value is an absent key.
const present = <T extends object>(values: T): Present<Partial<T>> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Present<Partial<T>>

const isMissing = (value: unknown): boolean => value === undefined || value === null

// The report, why the row cannot be used, or undefined for an aircraft that is heard but not placed.
const readRow = (row: unknown, sourceId: string, providerNow: Ms): PositionReport | string | undefined => {
  if (!isObject(row)) return 'not a row'
  const aircraftId = aircraftIdFrom(row.hex, sourceId)
  if (!aircraftId) return 'no usable id'
  if (isMissing(row.lat) && isMissing(row.lon)) return undefined
  const lat = readNumber(row.lat), lon = readNumber(row.lon)
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return 'no usable position'
  const altBaroFt = readNumber(row.alt_baro)
  return {
    aircraftId, lat, lon,
    // A negative age would be a report from the future, and every later one would look older than it.
    observedAt: providerNow - Math.max(0, readNumber(row.seen_pos) ?? 0) * 1000,
    ground: row.alt_baro === 'ground' ? 'ground' : altBaroFt !== undefined ? 'air' : 'unknown',
    ...present({
      altBaroFt, altGeomHaeFt: readNumber(row.alt_geom), baroRateFpm: readNumber(row.baro_rate), geomRateFpm: readNumber(row.geom_rate),
      groundSpeedKt: readNumber(row.gs), trackDeg: readNumber(row.track), trueHeadingDeg: readNumber(row.true_heading),
      method: readMethod(readText(row.type)), callsign: readText(row.flight), registration: readText(row.r), typeCode: readText(row.t),
      category: readText(row.category), squawk: readText(row.squawk), description: readText(row.desc), operator: readText(row.ownOp),
    }),
  }
}

// The reply format shared by readsb, tar1090, adsb.fi and adsb.lol. `now` may be in seconds or milliseconds. A row's
// time is now - seen_pos. alt_baro 'ground' is on the ground, a number is in the air, neither is 'unknown'.
// Type words: adsb_icao -> 'adsb', adsr_icao -> 'adsr', mode_s -> 'mode-s', mlat -> 'mlat', tisb_* -> 'tisb', else 'other'.
// A row with neither lat nor lon is an aircraft heard but not placed: left out, not counted as rejected.
// Throws BadPayload when the list is missing, or the clock: without it the age of every row is a guess.
export const readReadsb = (reply: unknown, options: { sourceId: string; list: 'ac' | 'aircraft' }): Batch => {
  const rows = isObject(reply) ? reply[options.list] : undefined
  if (!isObject(reply) || !Array.isArray(rows)) throw new BadPayload(`the reply has no list "${options.list}"`)
  const clock = readNumber(reply.now)
  if (clock === undefined || clock <= 0) throw new BadPayload('the reply has no usable "now"')
  const providerNow = clock > 1e11 ? clock : clock * 1000 // 1e11 s is the year 5138, 1e11 ms is 1973

  const positions: PositionReport[] = []
  let count = 0, sample = ''
  rows.forEach((row: unknown, i) => {
    const read = readRow(row, options.sourceId, providerNow)
    if (typeof read === 'object') positions.push(read)
    else if (read !== undefined) { count++; sample ||= `${options.list}[${i}]: ${read}: ${JSON.stringify(row)}`.slice(0, 200) }
  })
  return { providerNow, positions, ...(count > 0 ? { rejected: { count, sample } } : {}) }
}

// The wall clock of the zone at time t, written as if it were UTC.
const wallClock = (format: Intl.DateTimeFormat, t: Ms): Ms => {
  const part = Object.fromEntries(format.formatToParts(t).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second)
}

const DAY_MS = 24 * 3_600_000

// Local date and time in an IANA zone to a UTC time; the nearest to `near` when the year is missing. Undefined for a
// time that does not exist: 30 February, or the hour skipped in spring. Of the hour that comes twice in autumn, the
// one nearer to `near`.
export const zonedTime = (parts: { year?: number; month: number; day: number; hour: number; minute: number }, timeZone: string, near: Ms): Ms | undefined => {
  const { month, day, hour, minute } = parts, thisYear = new Date(near).getUTCFullYear()
  const nearest = (times: Ms[]): Ms | undefined => times.sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0]
  // The year comes first: a time skipped this spring must not become the same time last year.
  const wall = nearest((parts.year === undefined ? [thisYear - 1, thisYear, thisYear + 1] : [parts.year])
    .map((year) => Date.UTC(year, month - 1, day, hour, minute))
    // Date.UTC turns 30 February into 2 March, and 25 o'clock into the next day.
    .filter((t) => { const d = new Date(t); return d.getUTCMonth() === month - 1 && d.getUTCDate() === day && d.getUTCHours() === hour && d.getUTCMinutes() === minute }))
  if (wall === undefined) return undefined
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
  // The zone's offset a day before and a day after: they differ only around a change of the clocks.
  return nearest([wall - DAY_MS, wall + DAY_MS].map((around) => wall - (wallClock(format, around) - around)).filter((t) => wallClock(format, t) === wall))
}
