// Checks for everything that comes from outside: plugins, packs, model and map folders. Pure; reads no file.
import type {
  AircraftModel, AirportPack, Batch, Bulletin, CloudLayer, ExternalLink, Kind, MapSetup, PositionReport, RouteInfo, ScheduleRow, VisualItem, VisualKind,
  WeatherReport, Wind,
} from '../../../spec/contracts.ts'
import { angleBetweenDeg, createField, latLon, M_PER_DEG } from './geometry.ts'

export interface Problem { severity: 'error' | 'warning'; path: string; message: string } // path: 'runwayEnds[2].name'
export type Checked<T> = { value: T; problems: Problem[] } | { value?: never; problems: Problem[] } // no value: it cannot be used

// Thrown by a plugin or by checkBatch for a reply in the wrong shape. The core reports it as 'bad-payload'.
export class BadPayload extends Error { override name = 'BadPayload' }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
// The keys of a type, so that a field added to the contract cannot be forgotten here.
type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T]
type Needed<T, R = Rule> = Record<RequiredKeys<T>, R>
type Extra<T, R = Rule> = Record<Exclude<keyof T, RequiredKeys<T>>, R>

const isNumber = (v: unknown, min = -Infinity, max = Infinity): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

export const isAircraftId = (id: unknown): boolean => typeof id === 'string' && /^(icao:[0-9a-f]{6}|local:[a-z0-9-]+:[^\s\p{Cc}]{1,64})$/u.test(id)
export const isLookupCallsign = (callsign: string | undefined): boolean => callsign !== undefined && /^[A-Z0-9]{2,8}$/i.test(callsign) // 2 to 8 letters and digits

// Absolute http or https, no user name or password.
export const isSafeLink = (url: string): boolean => {
  // A browser drops tabs and line ends, and reads a backslash as a slash, so what a person sees is not where it goes.
  if (!/^https?:\/\/[^\s\p{Cc}\\]+$/iu.test(url) || !URL.canParse(url)) return false
  const { username, password } = new URL(url)
  return username === '' && password === ''
}

// ---------------------------------------------------------------- batches

// Each gives the value to keep, or undefined when there is none worth keeping.
type Read = (v: unknown) => unknown
const text: Read = (v) => typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined
const number = (min?: number, max?: number): Read => (v) => isNumber(v, min, max) ? v : undefined
const oneOf = (...values: string[]): Read => (v) => values.includes(v as string) ? v : undefined
const orElse = (read: Read, value: unknown): Read => (v) => read(v) ?? value
const direction = number(0, 360)

const row = (required: Record<string, Read>, optional: Record<string, Read> = {}) => (raw: unknown): { value: object } | { bad: string } => {
  if (!isObject(raw)) return { bad: 'not an object' }
  const value: Record<string, unknown> = {}
  for (const [key, read] of Object.entries(required)) {
    const got = read(raw[key])
    if (got === undefined) return { bad: `${key} is missing or not usable` }
    value[key] = got
  }
  for (const [key, read] of Object.entries(optional)) {
    const got = read(raw[key])
    if (got !== undefined) value[key] = got
  }
  return { value }
}

const placeRow = row({}, { iata: text, icao: text, name: text, city: text })
const place: Read = (v) => { const read = placeRow(v); return 'value' in read ? read.value : {} }

const positionRow = row({
  aircraftId: (v) => isAircraftId(v) ? v : undefined, observedAt: number(), lat: number(-90, 90), lon: number(-180, 180),
  ground: orElse(oneOf('ground', 'air'), 'unknown'),
} satisfies Needed<PositionReport, Read>, {
  altBaroFt: number(), altGeomHaeFt: number(), baroRateFpm: number(), geomRateFpm: number(),
  groundSpeedKt: number(0), trackDeg: direction, trueHeadingDeg: direction,
  method: oneOf('adsb', 'adsr', 'mode-s', 'mlat', 'tisb', 'other'),
  callsign: text, registration: text, typeCode: text, category: text, squawk: text, description: text, operator: text,
} satisfies Extra<PositionReport, Read>)

const scheduleRow = row({
  rowId: text, direction: oneOf('arrival', 'departure'), airlineCode: text,
  flightNumber: (v) => Number.isInteger(v) && isNumber(v, 1) ? v : undefined, place, scheduledAt: number(),
  state: orElse(oneOf('scheduled', 'boarding', 'departed', 'landed', 'at-gate', 'cancelled', 'diverted'), 'unknown'),
} satisfies Needed<ScheduleRow, Read>, {
  airline: text, estimatedAt: number(), gate: text, statusText: text,
} satisfies Extra<ScheduleRow, Read>)

const link: Read = (v) => typeof v === 'string' && isSafeLink(v) ? v : undefined
const lists = {
  positions: positionRow,
  schedule: scheduleRow,
  bulletins: row({ channel: oneOf('arrival', 'departure', 'combined'), code: text, issuedAt: number(), updatedAt: number(), text } satisfies Needed<Bulletin, Read>),
  links: row({ id: text, label: text, kind: oneOf('audio', 'page'), url: link, opensIn: oneOf('popup', 'tab') } satisfies Needed<ExternalLink, Read>, { detail: text }),
}
const part = (read: ReturnType<typeof row>): Read => (v) => { const got = read(v); return 'value' in got ? got.value : undefined }
const cloud = part(row({ cover: oneOf('few', 'scattered', 'broken', 'overcast', 'obscured') } satisfies Needed<CloudLayer, Read>, { baseFt: number(0) } satisfies Extra<CloudLayer, Read>))
// All layers or none: with one left out the sky would seem clearer than it is.
const clouds: Read = (v) => {
  const layers = Array.isArray(v) ? v.map((layer: unknown) => cloud(layer)) : [undefined]
  return layers.includes(undefined) ? undefined : layers
}
// No sea-level pressure outside these has ever been measured. In inches of mercury the number would be near 30, and
// the corrected altitude wrong by 27,000 ft.
const weatherRow = row({ observedAt: number() } satisfies Needed<WeatherReport, Read>, {
  qnhHpa: number(860, 1090), rawText: text, clouds,
  wind: part(row({ fromDeg: (v) => v === 'variable' ? v : direction(v), speedKt: number(0) } satisfies Needed<Wind, Read>, { gustKt: number(0) } satisfies Extra<Wind, Read>)),
  visibility: part(row({ statuteMi: number(0) }, { orMore: (v) => v === true ? v : undefined })),
} satisfies Extra<WeatherReport, Read>)

// Drops bad rows one by one and counts them in `rejected`, on top of what the plugin counted. Throws BadPayload when
// the batch is not an object, or a list is not a list. Kinds outside `provides` are dropped and counted.
// A position row is bad without a valid aircraftId, a finite observedAt, a latitude and a longitude in range. A bad
// optional field is removed and the row kept. '' and null count as missing. Zero is kept.
export const checkBatch = (batch: unknown, provides: Kind[]): Batch => {
  if (!isObject(batch)) throw new BadPayload('the batch is not an object')
  const missing = (v: unknown) => v === undefined || v === null || v === ''
  const out: Record<string, unknown> = {}
  let count = 0, sample = ''
  const reject = (rows: number, why: string) => { count += rows; if (rows > 0) sample ||= why }

  if (isObject(batch.rejected) && isNumber(batch.rejected.count, 1)) reject(batch.rejected.count, String(text(batch.rejected.sample) ?? '').slice(0, 200))
  for (const key of ['providerNow', 'readAt']) if (isNumber(batch[key])) out[key] = batch[key]
  for (const [kind, read] of Object.entries(lists)) {
    const rows = batch[kind]
    if (missing(rows)) continue
    if (!Array.isArray(rows)) throw new BadPayload(`${kind} is not a list`)
    if (!provides.includes(kind as Kind)) { reject(rows.length, `${kind}: not something this source provides`); continue }
    out[kind] = Array.from(rows as unknown[], (raw, i) => {
      const got = read(raw)
      if ('value' in got) return [got.value]
      reject(1, `${kind}[${i}]: ${got.bad}`)
      return []
    }).flat()
  }
  if (!missing(batch.weather)) {
    const got = weatherRow(batch.weather)
    if (!provides.includes('weather')) reject(1, 'weather: not something this source provides')
    else if ('value' in got) out.weather = got.value
    else reject(1, `weather: ${got.bad}`)
  }
  if (count > 0) out.rejected = { count, sample }
  return out as Batch
}

const knownPlace: Read = (v) => { const read = place(v) as object; return Object.keys(read).length > 0 ? read : undefined }
const routeRow = row({ callsign: text } satisfies Needed<RouteInfo, Read>, { airline: text, origin: knownPlace, destination: knownPlace } satisfies Extra<RouteInfo, Read>)
// What a lookup found, without anything that is not in the contract. Throws BadPayload when it is no route at all.
export const checkRoute = (found: unknown): RouteInfo => {
  const got = routeRow(found)
  if ('bad' in got) throw new BadPayload(`the route: ${got.bad}`)
  return got.value as RouteInfo
}

// ---------------------------------------------------------------- packs, models and maps

// These are written by people, so every problem is named and nothing is repaired in silence.
type Report = (path: string, message: string, severity?: Problem['severity'] | 'unknown field') => void
type Rule = (v: unknown, path: string, report: Report) => void

const must = (test: (v: unknown) => boolean, what: string): Rule => (v, path, report) => { if (!test(v)) report(path, `must be ${what}`) }
const num = (min = -Infinity, max = Infinity) => must((v) => isNumber(v, min, max),
  min === -Infinity ? 'a number' : max === Infinity ? `a number from ${min} up` : `a number from ${min} to ${max}`)
const POSITIVE = must((v) => isNumber(v) && v > 0, 'a number above 0')
const TEXT = must((v) => typeof v === 'string' && v.trim() !== '', 'text that is not empty')
const BOOLEAN = must((v) => typeof v === 'boolean', 'true or false')
const LINK = must((v) => typeof v === 'string' && isSafeLink(v), 'a full http or https address without a user name')
const COMPASS = num(0, 360)
const matching = (pattern: RegExp, what: string) => must((v) => typeof v === 'string' && pattern.test(v), what)
const choice = (...values: unknown[]) => must((v) => values.includes(v), values.length === 1 ? JSON.stringify(values[0]) : `one of ${values.map((v) => JSON.stringify(v)).join(', ')}`)
const list = (rule: Rule, least = 0): Rule => (v, path, report) => {
  if (!Array.isArray(v)) return report(path, 'must be a list')
  if (v.length < least) report(path, `needs at least ${least}`)
  v.forEach((item, i) => rule(item, `${path}[${i}]`, report))
}
const tuple = (...rules: Rule[]): Rule => (v, path, report) => {
  if (!Array.isArray(v) || v.length !== rules.length) return report(path, `must be a list of ${rules.length}`)
  rules.forEach((rule, i) => rule(v[i], `${path}[${i}]`, report))
}
type Fields = Record<string, Rule>
const object = (required: Fields, optional: Fields = {}): Rule => (v, path, report) => {
  if (!isObject(v)) return report(path, 'must be an object')
  const at = (key: string) => path === '' ? key : `${path}.${key}`
  for (const [key, rule] of Object.entries(required)) if (Object.hasOwn(v, key)) rule(v[key], at(key), report); else report(at(key), 'is missing')
  for (const [key, rule] of Object.entries(optional)) if (Object.hasOwn(v, key)) rule(v[key], at(key), report)
  for (const key of Object.keys(v)) if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key)) report(at(key), 'is not a known field', 'unknown field')
}

const check = <T>(raw: unknown, rule: Rule, unknownField: Problem['severity'] | 'ignored', together?: (value: T, report: Report) => void): Checked<T> => {
  const problems: Problem[] = []
  const report: Report = (path, message, severity = 'error') => {
    const as = severity === 'unknown field' ? unknownField : severity
    if (as !== 'ignored') problems.push({ severity: as, path, message })
  }
  const usable = () => problems.every((p) => p.severity !== 'error')
  rule(raw, '', report)
  if (usable()) together?.(raw as T, report)
  return usable() ? { value: raw as T, problems } : { problems }
}

const ID = matching(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and hyphens')
const LON_LAT = tuple(num(-180, 180), num(-90, 90))
const LINE = list(LON_LAT, 2)
const TIME = matching(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time such as "22:00"')
const BAND: Fields = { baseFt: num(), ftPerNm: num() }

const PACK = object({
  packVersion: choice(1), id: ID, appName: TEXT, icao: matching(/^[A-Z0-9]{4}$/, 'four capital letters or digits'), name: TEXT, shortName: TEXT,
  center: object({ lat: num(-90, 90), lon: num(-180, 180) }),
  elevationMslFt: num(-1500, 20000), ellipsoidHeightM: num(-600, 6500),
  timeZone: must(isTimeZone, 'an IANA time zone such as "Europe/Paris"'),
  range: object({ feedNm: POSITIVE, historyNm: POSITIVE, historyMaxAltFt: POSITIVE }),
  quietHours: object({ from: TIME, to: TIME }),
  runwayEnds: list(object({ name: TEXT, runway: TEXT, threshold: LON_LAT, trueBearingDeg: COMPASS, lengthM: POSITIVE }), 2),
  geometry: object({
    runways: list(object({ ref: TEXT, widthM: POSITIVE, coords: LINE }), 1),
    taxiways: list(object({ coords: LINE }, { ref: TEXT })),
    gates: list(object({ ref: TEXT, at: LON_LAT })),
    terminals: list(object({ name: TEXT, coords: list(LON_LAT, 3) })),
  }),
  surfaceBounds: object({ west: num(-180, 180), south: num(-90, 90), east: num(-180, 180), north: num(-90, 90) }),
  groundChart: object({ frameM: tuple(num(), num(), POSITIVE, POSITIVE), runwayLabels: list(object({ name: TEXT, xM: num(), yM: num() })) }),
  nearbyFields: list(object({ id: TEXT, lat: num(-90, 90), lon: num(-180, 180), elevationFt: num(-1500, 20000), scored: BOOLEAN })),
  classifier: object({
    rangeNm: POSITIVE, farNm: POSITIVE, behindNm: POSITIVE, fitLow: num(), fitHigh: num(),
    climbTable: list(tuple(num(0), num(), num(), num()), 2),
    bands: object({
      arrMin: object(BAND), arrMax: object(BAND), lvlMax: object(BAND), lvlAny: object(BAND), depMax: object(BAND),
      depMin: object({ ...BAND, fromNm: num(0), capFt: num() }),
    } satisfies Needed<AirportPack['classifier']['bands']>),
  } satisfies Needed<AirportPack['classifier']>),
  views: list(object({ name: TEXT, target: LON_LAT, headingDeg: COMPASS, pitchDeg: num(-90, 90), rangeM: POSITIVE }), 1),
  tour: object({ terminal: object({ name: TEXT, at: LON_LAT }), defaultRunway: TEXT }),
  simulator: object({ arrivalRunways: list(TEXT, 1), departureRunways: list(TEXT, 1), defaultRunway: TEXT, taxiPaths: list(LINE) }),
  links: list(object({ id: TEXT, label: TEXT, kind: choice('audio', 'page'), url: LINK, opensIn: choice('popup', 'tab') }, { detail: TEXT })),
  defaultMap: ID,
  licences: list(object({ file: TEXT, origin: TEXT, licence: TEXT }, { url: LINK }), 1),
} satisfies Needed<AirportPack>, {
  iata: matching(/^[A-Z0-9]{3}$/, 'three capital letters or digits'),
} satisfies Extra<AirportPack>)

function isTimeZone(v: unknown): boolean {
  if (typeof v !== 'string' || v === '') return false
  try { new Intl.DateTimeFormat('en', { timeZone: v }); return true } catch { return false }
}

const SURFACE_NM = 6                   // the rules look for take-offs no farther out

export const checkPack = (raw: unknown): Checked<AirportPack> => check<AirportPack>(raw, PACK, 'error', (pack, report) => {
  const ends = pack.runwayEnds.map((e) => e.name), runways = pack.geometry.runways.map((r) => r.ref)
  const repeated = (values: string[], path: string) => values.forEach((v, i) => { if (values.indexOf(v) < i) report(`${path}[${i}]`, `"${v}" is there twice`) })
  const known = (name: string, path: string, names: string[], what: string) => { if (!names.includes(name)) report(path, `"${name}" is not ${what}`) }
  repeated(ends, 'runwayEnds')
  repeated(runways, 'geometry.runways')
  repeated(pack.views.map((v) => v.name), 'views')
  repeated(pack.nearbyFields.map((f) => f.id), 'nearbyFields')
  repeated(pack.links.map((l) => l.id), 'links')
  pack.runwayEnds.forEach((e, i) => known(e.runway, `runwayEnds[${i}].runway`, runways, 'a runway in geometry.runways'))
  pack.groundChart.runwayLabels.forEach((l, i) => known(l.name, `groundChart.runwayLabels[${i}].name`, ends, 'a runway end'))
  pack.simulator.arrivalRunways.forEach((r, i) => known(r, `simulator.arrivalRunways[${i}]`, ends, 'a runway end'))
  pack.simulator.departureRunways.forEach((r, i) => known(r, `simulator.departureRunways[${i}]`, ends, 'a runway end'))
  known(pack.simulator.defaultRunway, 'simulator.defaultRunway', ends, 'a runway end')
  known(pack.tour.defaultRunway, 'tour.defaultRunway', ends, 'a runway end')
  // A wrong bearing, length or centre gives wrong runways and roles without any other sign.
  const field = createField(pack.center), farthestNm = Math.max(...pack.runwayEnds.map((e) => field.nmFromCenter(latLon(e.threshold))))
  if (farthestNm > SURFACE_NM) report('center', `is ${Math.round(farthestNm)} nm from a runway end; at most ${SURFACE_NM} is possible`)
  else pack.runwayEnds.forEach((end, i) => {
    const others = pack.runwayEnds.filter((e) => e !== end && e.runway === end.runway), [other] = others
    if (!other) return                 // used from one end only
    if (others.length > 1) {
      if (i === pack.runwayEnds.findLastIndex((e) => e.runway === end.runway)) report(`runwayEnds[${i}].runway`, `"${end.runway}" has more than two ends`)
      return
    }
    const from = latLon(end.threshold), to = latLon(other.threshold)
    const bearing = field.bearingDeg(from, to), lengthM = field.nmBetween(from, to) / 60 * M_PER_DEG
    if (angleBetweenDeg(bearing, end.trueBearingDeg) > 2) report(`runwayEnds[${i}].trueBearingDeg`, `is ${end.trueBearingDeg}, but "${other.name}" lies at ${bearing.toFixed(1)} from "${end.name}"`)
    if (Math.abs(end.lengthM - lengthM) > 0.02 * lengthM) report(`runwayEnds[${i}].lengthM`, `is ${end.lengthM}, but "${other.name}" is ${lengthM.toFixed(0)} m away`)
  })
  // West may be greater than east: the airport is then beside the 180th meridian.
  if (pack.surfaceBounds.south >= pack.surfaceBounds.north) report('surfaceBounds', 'south must be below north')
  // Nearer in than its first row, a table would be stretched backwards.
  if (pack.classifier.climbTable[0]![0] !== 0) report('classifier.climbTable[0]', 'must be at 0 nm')
  pack.classifier.climbTable.forEach(([nm, slowest, typical, fastest], i, table) => {
    // The classifier divides by these differences.
    if (!(slowest < typical && typical < fastest)) report(`classifier.climbTable[${i}]`, 'needs slowest, typical and fastest in rising order')
    if (i > 0 && nm <= table[i - 1]![0]) report(`classifier.climbTable[${i}]`, 'must be farther out than the row before it')
  })
})

type Origin = 'public' | 'private'
const KINDS: VisualKind[] = ['aircraft', 'map']
const ITEM = { id: ID, name: TEXT, credit: TEXT } satisfies Omit<Needed<VisualItem>, 'kind'>
const ITEM_EXTRA = { licence: TEXT, sourceUrl: LINK, priority: num() } satisfies Extra<VisualItem>
const licensed = (item: VisualItem, origin: Origin, report: Report) => {
  if (item.licence === undefined) {
    if (origin === 'public') report('licence', 'is missing. Only something with a known licence may be in the public visuals folder')
    else report('licence', 'is missing. That is fine for your own copy, but it may not be shared', 'warning')
  }
}

export const checkVisualItem = (raw: unknown, origin: Origin): Checked<VisualItem> =>
  check<VisualItem>(raw, object({ ...ITEM, kind: must((v) => KINDS.includes(v as VisualKind), `a kind this version knows: ${KINDS.join(' or ')}`) }, ITEM_EXTRA), 'ignored',
    (item, report) => licensed(item, origin, report))

// The host goes into the page's security policy, where a semicolon would start another rule.
const TILE_PARTS = [['{z}', '{x}', '{y}'], ['{westProjected}', '{southProjected}', '{eastProjected}', '{northProjected}']]
const isTileAddress = (v: unknown): boolean => typeof v === 'string' && isSafeLink(v) && TILE_PARTS.some((parts) => parts.every((part) => v.includes(part)))
  && /^([a-z0-9.-]+|\[[0-9a-f:.]+\])$/.test(new URL(v).hostname)
const AREA = must((v) => Array.isArray(v) && v.length === 4 && [-180, -90, v[0], v[1]].every((least, i) => isNumber(v[i], least, i % 2 ? 90 : 180)) && v[0] < v[2] && v[1] < v[3], 'west, south, east and north in degrees')
const drawnSurface: Rule = (v, path, report) =>
  isObject(v) ? object({ belowM: POSITIVE })(v, path, report) : must((s) => s === 'always' || s === 'never', '"always", "never" or { "belowM": metres }')(v, path, report)

export const checkMap = (raw: unknown, origin: Origin): Checked<MapSetup> => check<MapSetup>(raw, object({
  ...ITEM, kind: choice('map'), mapVersion: choice(1),
  tiles: list(object({
    url: must(isTileAddress, 'an http or https address with {z}, {x} and {y} in it, or with the four sides of an area'),
    maxZoom: must((v) => Number.isInteger(v) && isNumber(v, 0, 25), 'a whole number from 0 to 25'),
  }, { bounds: AREA })),
  drawnSurface, use: choice('open', 'personal-noncommercial', 'unconfirmed'),
} satisfies Needed<MapSetup>, { ...ITEM_EXTRA, creditUrl: LINK } satisfies Extra<MapSetup>), 'warning', (map, report) => {
  licensed(map, origin, report)
  // Cesium stretches the edge of the lowest pictures over the rest of the world, and asks for them there too.
  if (map.tiles[0]?.bounds) report('tiles[0].bounds', 'cannot be on the first entry: its pictures lie under all others and must cover the whole world')
  if (origin === 'public' && map.use !== 'open') report('use', 'must be "open" in the public visuals folder')
})

const GLB = matching(/^[^/\\.][^/\\]*\.glb$/i, 'the name of a .glb file in the same folder')
const VEC3 = tuple(num(), num(), num())
const AXIS = must((v) => Array.isArray(v) && v.length === 3 && v.every((n) => isNumber(n)) && v.some((n) => n !== 0), 'three numbers, not all 0')
const TYPE = /^[A-Z][A-Z0-9]{1,3}$/
const isType = (v: unknown) => typeof v === 'string' && TYPE.test(v)
const SHAPE = /^[a-z0-9]+$/

export const checkModel = (raw: unknown, origin: Origin): Checked<AircraftModel> => check<AircraftModel>(raw, object({
  ...ITEM, kind: choice('aircraft'), modelVersion: choice(1), file: GLB,
  draws: list(object({
    type: must((v) => isType(v) || typeof v === 'string' && v.startsWith('generic:') && SHAPE.test(v.slice(8)), 'an aircraft type such as "A321", or a shape such as "generic:narrowbody"'),
    fit: choice('exact', 'scaled'),
  }, { airline: matching(/^[A-Z]{3}$/, 'an airline\'s three-letter code such as "DAL"') }), 1),
} satisfies Needed<AircraftModel>, {
  ...ITEM_EXTRA, noseAxis: choice('+z', '-z', '+x', '-x'), metresPerUnit: POSITIVE,
  sizeM: object({ length: POSITIVE, span: POSITIVE }), farFile: GLB,
  wheels: list(object({ at: VEC3, main: BOOLEAN }), 1),
  lights: object({}, { leftWing: VEC3, rightWing: VEC3, tail: VEC3, beacon: VEC3, landing: VEC3 }),
  statusPart: TEXT, gearPart: TEXT,
  spinParts: list(object({ node: TEXT, axis: AXIS, turnsPerSecond: num() })),
  catalog: object({
    type: must(isType, 'an aircraft type such as "A321"'), name: TEXT, family: TEXT, generic: matching(SHAPE, 'a shape such as "narrowbody"'),
    engines: must((v) => Number.isInteger(v) && isNumber(v, 0), 'a whole number from 0 up'), layout: choice('wing', 'rear', 'tail3', 'prop', 'nose', 'rotor'),
    lengthM: POSITIVE, spanM: POSITIVE,
  }),
} satisfies Extra<AircraftModel>), 'warning', (model, report) => licensed(model, origin, report))
