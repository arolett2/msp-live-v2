// Private tests only: reads the old app's recordings through OLD_APP when a test runs. Only their file names are here.
import { createReadStream, readFileSync, readdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createGunzip, gunzipSync } from 'node:zlib'
import type { AircraftId, Ms } from '@msp-live/model'
import { oldAppFile } from '../../harness/index.ts'
import type { Report, Who } from './engine-tracks.ts'

// A row as the readsb feeds send it.
export interface FeedRow {
  hex: string; flight?: string; r?: string; t?: string; category?: string
  lat?: number; lon?: number; alt_baro?: number | 'ground'; alt_geom?: number
  gs?: number; track?: number; true_heading?: number; baro_rate?: number; geom_rate?: number; seen_pos?: number
}
export const readJson = <T>(path: string): T => {
  const bytes = readFileSync(oldAppFile(path))
  return JSON.parse((path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')) as T
}
export const filesIn = (folder: string, name: RegExp): string[] => readdirSync(oldAppFile(folder)).filter((file) => name.test(file)).sort().map((file) => `${folder}/${file}`)

export async function* lines<T>(path: string): AsyncGenerator<T> {
  const input = createReadStream(oldAppFile(path))
  try {
    for await (const line of createInterface({ input: input.pipe(createGunzip()) })) if (line) yield JSON.parse(line) as T
  } finally { input.destroy() }
}

export const icao = (hex: string): AircraftId => `icao:${hex.trim().toLowerCase()}`
export const whoIs = (row: FeedRow): Who => ({
  id: icao(row.hex),
  ...(row.flight?.trim() ? { callsign: row.flight.trim() } : {}), ...(row.r ? { registration: row.r } : {}),
  ...(row.t ? { typeCode: row.t } : {}), ...(row.category ? { category: row.category } : {}),
})
// The time of a position is the feed's clock less its age. Undefined for a row without a position.
export const reportFrom = (row: FeedRow, feedNow: Ms): Report | undefined => {
  if (row.lat === undefined || row.lon === undefined) return undefined
  const onGround = row.alt_baro === 'ground'
  return {
    t: Math.round(feedNow - (row.seen_pos ?? 0) * 1000), lat: row.lat, lon: row.lon, ground: onGround ? 'ground' : 'air',
    ...(typeof row.alt_baro === 'number' ? { altFt: row.alt_baro } : {}), ...(row.alt_geom !== undefined && !onGround ? { geomFt: row.alt_geom } : {}),
    ...(row.gs === undefined ? {} : { kt: row.gs }), ...(row.track === undefined ? {} : { track: row.track }), ...(row.true_heading === undefined ? {} : { heading: row.true_heading }),
    ...(row.baro_rate ?? row.geom_rate) === undefined ? {} : { fpm: (row.baro_rate ?? row.geom_rate)! },
  }
}
