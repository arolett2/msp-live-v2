// Airline, origin and destination by callsign, from adsbdb. Ports server/routes.mjs:22-42; queue and cache are the core's.
import { BadPayload } from '@msp-live/model'
import type { Place } from '@msp-live/model'
import { defineSource, fetchJson, HttpError, readText } from '@msp-live/source-kit'

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => typeof value === 'object' && value !== null ? value as Fields : {}

const readPlace = (value: unknown): Place | undefined => {
  const from = fields(value), place: Place = {}
  const iata = readText(from.iata_code), icao = readText(from.icao_code), name = readText(from.name), city = readText(from.municipality)
  if (iata) place.iata = iata
  if (icao) place.icao = icao
  if (name) place.name = name
  if (city) place.city = city
  return Object.keys(place).length > 0 ? place : undefined
}

const HOUR_MS = 3_600_000

export default defineSource({
  interfaceVersion: 1, id: 'adsbdb', name: 'adsbdb', provides: ['route'], mode: 'lookup',
  limits: { minRequestGapMs: 0, maxConcurrent: 2, timeoutMs: 6000 },
  terms: { attribution: 'adsbdb', attributionUrl: 'https://www.adsbdb.com/', use: 'unconfirmed', mayRecord: false, mayRedistribute: false },
  cache: { foundMs: 6 * HOUR_MS, unknownMs: 6 * HOUR_MS, errorMs: 60_000 },
  lookup: async (ctx, { callsign }) => {
    let reply: unknown
    try { reply = await fetchJson(ctx, `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`) } catch (error) {
      // 400 is about this callsign, which it does not take for one. The next may be fine, so the service is not failing.
      if (error instanceof HttpError && (error.status === 404 || error.status === 400)) return { unknown: true }
      throw error
    }
    const { response } = fields(reply)
    if (response === 'unknown callsign') return { unknown: true }
    // Anything else we cannot read is "could not answer". The old server took it for "unknown" and kept that for 6 h.
    const route = fields(fields(response).flightroute)
    const airline = readText(fields(route.airline).name), origin = readPlace(route.origin), destination = readPlace(route.destination)
    if (!airline && !origin && !destination) throw new BadPayload('no route in the reply')
    return { found: { callsign, ...(airline ? { airline } : {}), ...(origin ? { origin } : {}), ...(destination ? { destination } : {}) } }
  },
})
