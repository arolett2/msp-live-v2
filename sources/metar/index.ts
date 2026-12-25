// The airport's own weather report. A list of { icaoId, obsTime (epoch seconds), altim (hPa), rawOb, wdir (true degrees or
// 'VRB'), wspd and wgst (knots), visib (statute miles, '10+' for more), clouds: [{ cover, base (feet) }], vertVis (feet) }.
import { BadPayload } from '@msp-live/model'
import type { CloudLayer, WeatherReport, Wind } from '@msp-live/model'
import { defineSource, fetchJson, readNumber, readText } from '@msp-live/source-kit'

type Fields = Record<string, unknown>

const readWind = ({ wdir, wspd, wgst }: Fields): Wind | undefined => {
  const fromDeg = wdir === 'VRB' ? 'variable' : readNumber(wdir), speedKt = readNumber(wspd), gustKt = readNumber(wgst)
  return fromDeg === undefined || speedKt === undefined ? undefined : { fromDeg, speedKt, ...(gustKt === undefined ? {} : { gustKt }) }
}
const readVisibility = ({ visib }: Fields): WeatherReport['visibility'] => {
  const [, miles, more] = /^(\d+(?:\.\d+)?)(\+?)$/.exec(readText(visib) ?? '') ?? []
  return miles === undefined ? undefined : { statuteMi: Number(miles), ...(more ? { orMore: true } : {}) }
}
const COVERS: Record<string, CloudLayer['cover']> = { FEW: 'few', SCT: 'scattered', BKN: 'broken', OVC: 'overcast', OVX: 'obscured' }
const CLEAR = ['CLR', 'SKC', 'CAVOK']
// A clear sky is a row of its own. An empty list is only the service's default, and says nothing.
const readClouds = ({ clouds, vertVis }: Fields): CloudLayer[] | undefined => {
  if (!Array.isArray(clouds) || clouds.length === 0) return undefined
  const layers = (clouds as unknown[]).map((row) => (row ?? {}) as Fields).filter(({ cover }) => !CLEAR.includes(String(cover)))
  const read = layers.flatMap(({ cover, base }): CloudLayer[] => {
    const known = COVERS[String(cover)], baseFt = readNumber(base) ?? (known === 'obscured' ? readNumber(vertVis) : undefined)
    return known ? [{ cover: known, ...(baseFt === undefined ? {} : { baseFt }) }] : []
  })
  return read.length === layers.length ? read : undefined // a word we do not know may be the lowest cloud
}

const readReport = (row: unknown, icao: string): WeatherReport | undefined => {
  const fields = (row ?? {}) as Fields, seconds = readNumber(fields.obsTime)
  // Another airport's pressure would make every altitude wrong without a sign.
  if (fields.icaoId !== icao || seconds === undefined) return undefined
  const report: WeatherReport = { observedAt: seconds * 1000 }
  const qnhHpa = readNumber(fields.altim), rawText = readText(fields.rawOb), wind = readWind(fields), visibility = readVisibility(fields), clouds = readClouds(fields)
  if (qnhHpa !== undefined) report.qnhHpa = qnhHpa
  if (rawText !== undefined) report.rawText = rawText
  if (wind) report.wind = wind
  if (visibility) report.visibility = visibility
  if (clouds) report.clouds = clouds
  return report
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
