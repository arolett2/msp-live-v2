import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AirportInfoReply, AirportPack, Fact, Resolved, RunwayInUse, SourceHealth, WeatherReport } from '@msp-live/model'
import { gustyFront } from '../../../spec/contracts.examples.ts'
import type { ReplayState } from '../src/state/store.ts'
import { blowsToDeg, shortWeather, weatherLines, weatherOf, weatherSource } from '../src/state/weather.ts'

const NOW = 1_800_000_000_000, MIN = 60_000
const pack = { runwayEnds: [['36L', 0], ['36R', 0], ['09', 90], ['27', 270]].map(([name, trueBearingDeg]) => ({ name, trueBearingDeg })) } as AirportPack
const inUse = (...names: string[]) => names.map((name) => ({ name }) as RunwayInUse)
const report = (value: Partial<WeatherReport>, agoMin = 12): Fact<WeatherReport> => ({ value: { observedAt: NOW - agoMin * MIN, ...value }, basis: 'reported', source: 'wx', asOf: NOW - agoMin * MIN })
const known = (value: Partial<WeatherReport>, agoMin?: number): Resolved<WeatherReport> => ({ state: 'known', ...report(value, agoMin) })
const info = (weather: Resolved<WeatherReport>) => ({ info: { weather } as AirportInfoReply })
const wind = (fromDeg: number | 'variable', speedKt: number) => known({ wind: { fromDeg, speedKt } })

test('what the report says, and the wind along the runways in use, the same for parallel ones', () => {
  const lines = weatherLines(report({ ...gustyFront, rawText: 'RAW' }), pack, inUse('36R', '36L', '27', '01'))
  assert.deepEqual(lines.map(({ label, text }) => [label, text]), [
    ['Wind', '310° 18 kt, gusts 29 kt'], ['Rwy 36L/36R', '12 kt headwind · 14 kt crosswind from the left'], ['Rwy 27', '14 kt headwind · 12 kt crosswind from the right'],
    ['Visibility', '2.5 mi'], ['Clouds', 'Broken 1,200 ft · Overcast 3,500 ft'], ['Pressure', '29.67 inHg · 1005 hPa'], ['Report', 'RAW'],
  ])
  assert.deepEqual(weatherLines(report({ wind: { fromDeg: 'variable', speedKt: 3 }, clouds: [] }), pack, inUse('27')).map(({ id, text }) => [id, text]), [['wind', 'Variable 3 kt'], ['clouds', 'None reported']])
  assert.deepEqual(weatherLines(report({}), pack, inUse('27')), [])
})

test('the arrow points where the wind goes, and there is none without a direction', () => {
  assert.deepEqual([wind(310, 18), wind(180, 5), wind(0, 5)].map(blowsToDeg), [130, 0, 180])
  assert.deepEqual([wind('variable', 4), wind(0, 0), known({}), { state: 'unknown', reason: 'stale' } as const, undefined].map(blowsToDeg), [undefined, undefined, undefined, undefined, undefined])
})

test('nothing old, nothing in a replay, and not a word where no source gives weather', () => {
  const fresh = known({ wind: { fromDeg: 310, speedKt: 18 } }, 90), old = weatherOf(info(known({}, 91)), NOW)!
  assert.equal(weatherOf(info(fresh), NOW), fresh)
  assert.equal(shortWeather(fresh), '310° 18 kt')
  assert.equal(shortWeather(known({})), 'Weather')
  assert.equal(weatherSource(fresh, [{ id: 'wx', name: 'The report' } as SourceHealth], NOW), 'reported · The report · 1.5 h ago')
  assert.deepEqual(old, { state: 'unknown', reason: 'stale', asOf: NOW - 91 * MIN })
  assert.deepEqual([shortWeather(old), weatherSource(old, [], NOW)], ['No weather', 'No weather report · the last copy is too old'])
  assert.equal(weatherOf({ ...info(fresh), replay: {} as ReplayState }, NOW), undefined)
  for (const weather of [undefined, info({ state: 'unknown', reason: 'source-off' }), info({ state: 'unknown', reason: 'pending' })]) assert.equal(weatherOf({ ...weather }, NOW), undefined)
  const none = weatherOf(info({ state: 'unknown', reason: 'not-found' }), NOW)!
  assert.deepEqual([shortWeather(none), weatherSource(none, [], NOW)], ['No weather', 'No weather report · not found'])
})
