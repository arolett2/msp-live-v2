// Loaded into tools/fetch-airport.ts before it starts (node --import): OpenStreetMap answers from an invented file, and
// every address asked for is written down. A polite wait between requests, up to 5 s, takes no time.
import { appendFileSync, readFileSync } from 'node:fs'

const { OSM_REPLY, OSM_ASKED } = process.env
if (!OSM_REPLY || !OSM_ASKED) throw new Error('osm-stub.ts needs OSM_REPLY and OSM_ASKED')
globalThis.fetch = (async (input: string | URL | Request) => {
  appendFileSync(OSM_ASKED, `${input instanceof Request ? input.url : String(input)}\n`)
  return new Response(readFileSync(OSM_REPLY, 'utf8'), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
const wait = globalThis.setTimeout
globalThis.setTimeout = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => wait(run, ms <= 5000 ? 0 : ms, ...args)) as typeof setTimeout
