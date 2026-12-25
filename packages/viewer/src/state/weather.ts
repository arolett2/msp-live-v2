// What the page says about the airport's weather report. The sentences are the model's.
import type { Fact, Ms, Resolved, SourceHealth, WeatherReport } from '@msp-live/model'
import { cloudsWords, factWords, pressureWords, runwayWindWords, visibilityWords, weatherWords, windWords } from '@msp-live/model'
import type { StoreState, Traffic } from './store.ts'

const OLD_MS = 90 * 60_000             // the server's own limit, for a page that has not reached it since

export interface WeatherLine { id: 'wind' | 'runway' | 'visibility' | 'clouds' | 'pressure' | 'report'; label: string; text: string; title?: string }

/** The report to show. Undefined when there is nothing to say: no source gives one, or a replay, whose weather nobody recorded. */
export function weatherOf({ info, replay }: Pick<StoreState, 'info' | 'replay'>, now: Ms): Resolved<WeatherReport> | undefined {
  const weather = info?.weather
  if (!weather || replay) return undefined
  if (weather.state === 'known') return now - weather.asOf > OLD_MS ? { state: 'unknown', reason: 'stale', asOf: weather.asOf } : weather
  return weather.reason === 'source-off' || weather.reason === 'pending' ? undefined : weather
}

/** In one line: '310° 18 kt, gusts 29 kt'. */
export const shortWeather = (weather: Resolved<WeatherReport>): string =>
  weather.state === 'unknown' ? 'No weather' : weather.value.wind ? windWords(weather.value.wind) : 'Weather'

/** Where the wind blows to, against true north, for an arrow. Undefined when it has no direction. */
export function blowsToDeg(weather: Resolved<WeatherReport> | undefined): number | undefined {
  const wind = weather?.state === 'known' ? weather.value.wind : undefined
  return wind && wind.fromDeg !== 'variable' && wind.speedKt > 0 ? (wind.fromDeg + 180) % 360 : undefined
}

/** 'reported · Airport weather report · 12 min ago', or why there is none. */
export const weatherSource = (weather: Resolved<WeatherReport>, sources: readonly SourceHealth[], now: Ms): string =>
  weather.state === 'known' ? factWords(weather, [...sources], now) : weatherWords(weather, now)

/** What the report says, line by line. One it does not mention is left out. */
export function weatherLines({ value }: Fact<WeatherReport>, { runwayEnds }: Pick<StoreState['pack'], 'runwayEnds'>, inUse: Traffic['runwaysInUse']): WeatherLine[] {
  const { wind, visibility, clouds, qnhHpa, rawText } = value, lines: WeatherLine[] = []
  if (wind) {
    lines.push({ id: 'wind', label: 'Wind', text: windWords(wind), title: 'The direction it comes from, against true north' })
    // Parallel runways have the same wind, so they share a line.
    const along = new Map<string, string[]>()
    for (const end of runwayEnds.filter(({ name }) => inUse.some((used) => used.name === name))) {
      const words = runwayWindWords(wind, end)
      if (words) along.set(words, [...along.get(words) ?? [], end.name])
    }
    for (const [text, names] of along) lines.push({ id: 'runway', label: `Rwy ${names.join('/')}`, text, title: 'Worked out from the reported wind, without gusts, for the runways in use' })
  }
  if (visibility) lines.push({ id: 'visibility', label: 'Visibility', text: visibilityWords(visibility) })
  if (clouds) lines.push({ id: 'clouds', label: 'Clouds', text: cloudsWords(clouds), title: 'Heights above the airport' })
  if (qnhHpa !== undefined) lines.push({ id: 'pressure', label: 'Pressure', text: pressureWords(qnhHpa), title: 'At sea level' })
  if (rawText !== undefined) lines.push({ id: 'report', label: 'Report', text: rawText })
  return lines
}
