// The airport's own weather report, for the day's air pressure. A list of
// { icaoId, obsTime (epoch seconds), altim (hPa), rawOb }.
import { BadPayload } from '@msp-live/model'
import type { WeatherReport } from '@msp-live/model'
import { defineSource, fetchJson, readNumber, readText } from '@msp-live/source-kit'

const readReport = (row: unknown, icao: string): WeatherReport | undefined => {
  const { icaoId, obsTime, altim, rawOb } = (row ?? {}) as Record<string, unknown>
  const seconds = readNumber(obsTime), qnhHpa = readNumber(altim), rawText = readText(rawOb)
  // Another airport's pressure would make every altitude wrong without a sign.
  if (icaoId !== icao || seconds === undefined) return undefined
  return { observedAt: seconds * 1000, ...(qnhHpa === undefined ? {} : { qnhHpa }), ...(rawText === undefined ? {} : { rawText }) }
}

export default defineSource({
  interfaceVersion: 1, id: 'metar', name: 'Airport weather report', provides: ['weather'], mode: 'poll',
  limits: { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 10_000 },
  terms: { attribution: 'NOAA Aviation Weather Center', attributionUrl: 'https://aviationweather.gov/', use: 'any', mayRecord: true, mayRedistribute: true },
  intervalMs: 10 * 60_000, idleIntervalMs: 10 * 60_000,
  poll: async (ctx) => {
    const { icao } = ctx.pack
    const rows = await fetchJson(ctx, `https://aviationweather.gov/api/data/metar?ids=${icao}&format=json`)
    if (!Array.isArray(rows)) throw new BadPayload('the reply is not a list')
    const reports = rows.map((row: unknown) => readReport(row, icao)), bad = reports.indexOf(undefined)
    const newest = reports.filter((r) => r !== undefined).sort((a, b) => b.observedAt - a.observedAt)[0]
    return {
      ...(newest ? { weather: newest } : {}),
      ...(bad < 0 ? {} : { rejected: { count: reports.filter((r) => r === undefined).length, sample: `[${bad}]: not a report of ${icao}: ${JSON.stringify(rows[bad])}`.slice(0, 200) } }),
    }
  },
})
