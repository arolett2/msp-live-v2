// Origin and destination by callsign, from the standing data of Virtual Radar Server, which volunteers keep and give to
// everybody (CC0). adsb.lol serves it as one small file for each callsign, made anew when the list changes.
import { BadPayload } from '@msp-live/model'
import type { Place } from '@msp-live/model'
import { defineSource, fetchJson, HttpError, readText } from '@msp-live/source-kit'

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => typeof value === 'object' && value !== null ? value as Fields : {}

// The codes of the route are what counts. An airport the list knows no more of has its code only.
const readPlace = (icao: string, airports: unknown): Place => {
  const row = fields(Array.isArray(airports) ? airports.find((airport) => fields(airport).icao === icao) : undefined)
  const iata = readText(row.iata), name = readText(row.name), city = readText(row.location)
  return { icao, ...(iata?.length === 3 ? { iata } : {}), ...(name ? { name } : {}), ...(city ? { city } : {}) }
}

const HOUR_MS = 3_600_000

export default defineSource({
  interfaceVersion: 1, id: 'vrs-routes', name: 'VRS standing data', provides: ['route'], mode: 'lookup',
  limits: { minRequestGapMs: 250, maxConcurrent: 1, timeoutMs: 6000 },
  terms: { attribution: 'VRS standing data (CC0)', attributionUrl: 'https://github.com/vradarserver/standing-data', use: 'any', mayRecord: true, mayRedistribute: true },
  cache: { foundMs: 6 * HOUR_MS, unknownMs: 6 * HOUR_MS, errorMs: 60_000 },
  lookup: async (ctx, { callsign }) => {
    let reply: unknown
    try { reply = await fetchJson(ctx, `https://vrs-standing-data.adsb.lol/routes/${encodeURIComponent(callsign.slice(0, 2))}/${encodeURIComponent(callsign)}.json`) } catch (error) {
      if (error instanceof HttpError && error.status === 404) return { unknown: true } // there is no file for it
      throw error
    }
    const { airport_codes, _airports } = fields(reply), [origin, destination, ...more] = readText(airport_codes)?.split('-') ?? []
    if (!origin || !destination) throw new BadPayload('no route in the reply')
    // It stops on the way, or flies there and back under one callsign. Which part it is on now the list cannot say.
    if (more.length > 0) return { unknown: true }
    return { found: { callsign, origin: readPlace(origin, _airports), destination: readPlace(destination, _airports) } }
  },
})
