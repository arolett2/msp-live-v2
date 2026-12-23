// Fetches an airport's runways, taxiways, gates and terminals from OpenStreetMap again, and writes them to its pack:
//   node tools/fetch-airport.ts [airport]      (default: the airport the app shows by default)
// It uses the internet, so the owner runs it, seldom. The rest of the pack is not touched. Data © OpenStreetMap
// contributors (ODbL). Ports scripts/fetch-osm.mjs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { M_PER_DEG, angleBetweenDeg, checkPack, createField, latLon } from '@msp-live/model'
import type { AirportPack, LonLat, RunwayEnd } from '@msp-live/model'
import { DEFAULT_CONFIG, loadPack } from '@msp-live/server'

export interface OsmElement { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string> }
type Geometry = AirportPack['geometry']
type Box = AirportPack['surfaceBounds']

const WIDTH = 160, SHORT = 122 // characters: a line of coordinates, and a thing that stays on one line. As the packs are written now
const round = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits

// OpenStreetMap cuts a runway into pieces where something about it changes, such as before a displaced threshold.
function joined(ref: string, pieces: LonLat[][]): LonLat[] {
  const same = (a: LonLat | undefined, b: LonLat | undefined) => a?.[0] === b?.[0] && a?.[1] === b?.[1]
  let line = pieces[0]!
  const left = pieces.slice(1)
  while (left.length > 0) {
    const at = left.findIndex((p) => [p[0], p.at(-1)].some((end) => same(end, line[0]) || same(end, line.at(-1))))
    if (at < 0) throw new Error(`Runway ${ref} is in pieces that do not meet.`)
    const [piece] = left.splice(at, 1) as [LonLat[]]
    if (same(piece[0], line[0]) || same(piece.at(-1), line[0])) line = line.toReversed()
    line = [...line, ...(same(piece[0], line.at(-1)) ? piece : piece.toReversed()).slice(1)]
  }
  return line
}

/** The pack's geometry from what OpenStreetMap sent. A width the pack has is kept: they are published figures, and the
 * map seldom has any. */
export function readGeometry(elements: Iterable<OsmElement>, known: Geometry['runways']): Geometry {
  const nodes = new Map<number, OsmElement>(), ways = new Map<number, OsmElement>()
  for (const element of elements) (element.type === 'node' ? nodes : element.type === 'way' ? ways : undefined)?.set(element.id, element)
  const place = (node: OsmElement): LonLat => [round(node.lon!, 6), round(node.lat!, 6)]

  const pieces = new Map<string, { coords: LonLat[][]; widthM?: number }>(), taxiways: Geometry['taxiways'] = [], terminals: Geometry['terminals'] = []
  for (const { nodes: ids = [], tags = {} } of ways.values()) {
    const coords = ids.map((id) => nodes.get(id)).filter((node) => node !== undefined).map(place), { ref, name, width } = tags
    if (coords.length < 2) continue
    if (tags.aeroway === 'taxiway') taxiways.push({ ...(ref ? { ref } : {}), coords })
    if (tags.aeroway === 'terminal') terminals.push({ name: name || 'Unnamed terminal building', coords })
    if (tags.aeroway === 'runway' && ref) {
      const runway = pieces.get(ref) ?? { coords: [] }
      pieces.set(ref, runway)
      runway.coords.push(coords)
      if (Number(width) > 0) runway.widthM = Number(width) // metres unless a unit is written, and then it is not a number
    }
  }
  const runways = [...pieces].map(([ref, { coords, widthM }]) => {
    const width = known.find((r) => r.ref === ref)?.widthM ?? widthM
    if (width === undefined) throw new Error(`Runway ${ref} is new and the map does not say how wide it is. Add it to the pack by hand, with its published width.`)
    return { ref, widthM: width, coords: joined(ref, coords) }
  })
  const gates = [...nodes.values()].flatMap((node) => node.tags?.aeroway === 'gate' && node.tags.ref ? [{ ref: node.tags.ref, at: place(node) }] : [])
  return { runways, taxiways, gates, terminals }
}

/** Both ends of each runway. A runway is named after its two directions, in tens of degrees from magnetic north. */
export function endsOf({ runways }: Geometry, center: AirportPack['center']): RunwayEnd[] {
  const field = createField(center)
  return runways.flatMap(({ ref, coords }) => {
    const [, a, b] = /^(\d{2}[LRC]?)\/(\d{2}[LRC]?)$/.exec(ref) ?? []
    if (a === undefined || b === undefined) throw new Error(`"${ref}" does not name the two ends of a runway.`)
    const first = coords[0]!, last = coords.at(-1)!, bearing = field.bearingDeg(latLon(first), latLon(last))
    const off = (name: string) => angleBetweenDeg(bearing, Number.parseInt(name, 10) * 10), [from, to] = off(a) < off(b) ? [a, b] : [b, a]
    const lengthM = round(field.nmBetween(latLon(first), latLon(last)) / 60 * M_PER_DEG, 1)
    return [{ name: from, runway: ref, threshold: first, trueBearingDeg: round(bearing, 3), lengthM },
      { name: to, runway: ref, threshold: last, trueBearingDeg: round((bearing + 180) % 360, 3), lengthM }]
  })
}

const flat = (value: unknown): string => Array.isArray(value) ? `[${value.map(flat).join(', ')}]`
  : typeof value === 'object' && value !== null ? `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${flat(v)}`).join(', ')} }` : JSON.stringify(value)
/** JSON with short things on one line and coordinates filling the lines, so that a change shows as a small difference. */
export function layOut(value: unknown, indent = ''): string {
  const inner = `${indent}  `, line = flat(value)
  if (typeof value !== 'object' || value === null || line.length <= SHORT) return line
  if (!Array.isArray(value)) return `{\n${Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${layOut(v, inner)}`).join(',\n')}\n${indent}}`
  const lines: string[] = []
  for (const item of value.map((v) => layOut(v, inner))) {
    const last = lines.at(-1)
    if (item.startsWith('[') && last !== undefined && last.length + item.length + 2 <= WIDTH) lines[lines.length - 1] = `${last}, ${item}`
    else lines.push(inner + item)
  }
  return `[\n${lines.join(',\n')}\n${indent}]`
}

// The map server gives at most a small area at a time. 1,300 m around the paved area catches what is new at the edge.
function tiles({ west, south, east, north }: Box): string[] {
  const dLat = 1300 / M_PER_DEG, dLon = dLat / Math.cos(((south + north) / 2) * (Math.PI / 180))
  const w = west - dLon, s = south - dLat, width = east + dLon - w, height = north + dLat - s, across = Math.ceil(width / 0.03), up = Math.ceil(height / 0.02)
  return Array.from({ length: across * up }, (_, i) => {
    const x = i % across, y = Math.floor(i / across)
    return [w + (width * x) / across, s + (height * y) / up, w + (width * (x + 1)) / across, s + (height * (y + 1)) / up].map((v) => round(v, 6)).join(',')
  })
}

async function main(id: string): Promise<void> {
  const dir = fileURLToPath(new URL(`../airports/${id}`, import.meta.url)), file = join(dir, 'geometry.json'), pack = loadPack(dir)
  if (!existsSync(file) || Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object).sort().join() !== 'geometry,runwayEnds') throw new Error(`${id}/geometry.json must hold "runwayEnds" and "geometry", and nothing else.`)
  const elements: OsmElement[] = []
  for (const [i, box] of tiles(pack.surfaceBounds).entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1500)) // a shared service: one request at a time, unhurried
    const reply = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${box}`, { headers: { 'user-agent': 'msp-live fetch-airport' }, signal: AbortSignal.timeout(60_000) })
    if (!reply.ok) throw new Error(`OpenStreetMap answered ${reply.status} for ${box}.`)
    elements.push(...(await reply.json() as { elements: OsmElement[] }).elements)
    console.log(`area ${i + 1}: ${elements.length} things so far`)
  }
  const geometry = readGeometry(elements, pack.geometry.runways), runwayEnds = endsOf(geometry, pack.center)
  const { value, problems } = checkPack({ ...pack, runwayEnds, geometry })
  if (!value) throw new Error(`Nothing was written, because the pack would no longer be usable:\n${problems.map((p) => `  ${p.path} ${p.message}`).join('\n')}`)
  writeFileSync(file, `${layOut({ runwayEnds, geometry })}\n`)
  for (const kind of ['runways', 'taxiways', 'gates', 'terminals'] as const) console.log(`${kind}: ${pack.geometry[kind].length} before, ${geometry[kind].length} now`)
}

if (import.meta.main) await main(process.argv[2] ?? DEFAULT_CONFIG.airport).catch((error: unknown) => {
  console.error((error as Error).message)
  process.exitCode = 1
})
