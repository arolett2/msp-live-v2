import assert from 'node:assert/strict'
import { WEATHER_STALE_MS, resolveFlight } from '@msp-live/engine'
import { altitudeWords, correctedAltitudeFt } from '@msp-live/model'
import type { AcceptedPosition, Flight, Source, WeatherReport } from '@msp-live/model'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, createTestApp, scenarioSource, testPack, weatherSource } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, MIN, SEC, START, accepted, feed, move, orbitReport, question, readable } from '../fixtures/resolving.ts'

const WEATHER = 'sample-weather'
// SPEC section 12, RES-6: within 30 ft of 27.3 ft for each hPa from 1013.25.
const expected = (altBaroFt: number, qnhHpa: number): number => altBaroFt + 27.3 * (qnhHpa - 1013.25)
const near = (actual: number | undefined, wanted: number, what: string): void => {
  assert.ok(actual !== undefined && Math.abs(actual - wanted) <= 30, `${what}: ${actual}, not ${wanted}`)
}
const weather = (report: () => WeatherReport) => weatherSource(report, { id: WEATHER, intervalMs: 2000, idleIntervalMs: 2000 })
const firstNumber = (text: string): number => Number(/-?[\d,]+(\.\d+)?/.exec(text)?.[0].replaceAll(',', ''))

acceptance('RES-6', 'high and low pressure correct the height shown, below 18,000 ft only', { samples: 41 }, (check) => {
  // High pressure: the aircraft is higher than its pressure altitude says. 1040 hPa: +730 ft. 980 hPa: -908 ft.
  near(correctedAltitudeFt(5000, 1040), 5730, 'high')
  near(correctedAltitudeFt(5000, 980), 4092, 'low')
  near(correctedAltitudeFt(5000, 1013.25), 5000, 'standard')
  check.sample(3)
  const pack = testPack('kmsp')
  const resolve = (position: Partial<AcceptedPosition>, qnhHpa?: number, withReport = true): Flight => resolveFlight(question(pack, START, {
    position: accepted(START, move(pack.center, 0, 30_000), position),
    ...(withReport ? { weather: { source: WEATHER, report: { observedAt: START - 10 * MIN, ...(qnhHpa === undefined ? {} : { qnhHpa }) } } } : {}),
  }))
  for (const qnh of [950, 985, 1005, 1013.25, 1030, 1050]) for (const alt of [900, 5000, 12_000, 17_975]) {
    const { position } = resolve({ altBaroFt: alt }, qnh)
    near(position.altCorrectedFt, expected(alt, qnh), `${alt} ft at ${qnh} hPa`)
    assert.equal(position.altBaroFt, alt) // what was reported stays as it was
    const words = altitudeWords(position)
    assert.equal(words.label, 'altitude')
    near(firstNumber(words.text), expected(alt, qnh), `the text "${words.text}"`)
    check.sample()
  }
  // From 18,000 ft up everyone flies on pressure altitude, so that is the right number.
  for (const alt of [18_000, 18_025, 35_000]) for (const qnh of [950, 1050]) {
    const { position } = resolve({ altBaroFt: alt }, qnh)
    assert.ok(position.altCorrectedFt === undefined || position.altCorrectedFt === alt, `${alt} ft was corrected`)
    assert.equal(correctedAltitudeFt(alt, qnh), alt)
    const words = altitudeWords(position)
    assert.equal(words.label, 'altitude')
    near(firstNumber(words.text), alt, `the text "${words.text}"`)
    check.sample()
  }
  assert.equal(altitudeWords(resolve({ altBaroFt: 35_000 }, undefined, false).position).label, 'altitude')
  // No report, or one without a pressure: the number is what was reported and is called what it is.
  for (const flight of [resolve({ altBaroFt: 5000 }, undefined, false), resolve({ altBaroFt: 5000 }, undefined)]) {
    assert.equal(flight.position.altCorrectedFt, undefined)
    const words = altitudeWords(flight.position)
    assert.equal(words.label, 'pressure altitude')
    near(firstNumber(words.text), 5000, words.text)
    check.sample()
  }
  // The report's own age counts, to 90 minutes.
  for (const [age, used] of [[89, true], [91, false]] as const) {
    const { position } = resolveFlight(question(pack, START, {
      position: accepted(START, move(pack.center, 0, 30_000), { altBaroFt: 5000 }), weather: { source: WEATHER, report: { observedAt: START - age * MIN, qnhHpa: 980 } },
    }))
    if (used) near(position.altCorrectedFt, 4092, `${age} minutes old`)
    else assert.equal(position.altCorrectedFt, undefined, `${age} minutes old`)
    check.sample()
  }
  // Geometric height does not depend on the weather and is not mixed with it.
  const geometric = resolve({ altGeomHaeFt: 5200 }, 950).position
  assert.deepEqual([geometric.altCorrectedFt, geometric.altGeomHaeFt, altitudeWords(geometric).label], [undefined, 5200, 'geometric altitude'])
  check.sample(2)
  assert.equal(altitudeWords(resolve({ ground: 'ground', groundSpeedKt: 0 }, 950).position).label, 'on the ground')
  assert.equal(altitudeWords(resolve({}, 950).position).label, 'unknown')
  check.sample(2)
})

acceptance('RES-6', 'weather is used until 90 minutes after it was observed, however lately it was fetched', { samples: 7 }, async (check) => {
  assert.equal(WEATHER_STALE_MS, 90 * MIN)
  const pack = testPack('kmsp'), alt = pack.elevationMslFt + 6000
  const start = async (sources: Source[]): Promise<TestApp> => {
    const app = await createTestApp({ pack: 'kmsp', sources: [feed((now) => [orbitReport('icao:a00001', now, pack)]).source, ...sources] })
    check.after(() => app.close())
    await app.advance(4 * SEC)
    return app
  }
  const position = (app: TestApp): AcceptedPosition => { const flights = app.flights(); assert.equal(flights.length, 1); return flights[0]!.position }
  const corrected = (app: TestApp, yes: boolean, what: string): void => {
    if (yes) near(position(app).altCorrectedFt, expected(alt, 990), what)
    else assert.equal(position(app).altCorrectedFt, undefined, what)
    assert.equal(altitudeWords(position(app)).label, yes ? 'altitude' : 'pressure altitude', what)
    check.sample()
  }
  corrected(await start([weather(() => ({ observedAt: START - 89 * MIN, qnhHpa: 990 })).source]), true, '89 minutes old')
  corrected(await start([weather(() => ({ observedAt: START - 91 * MIN, qnhHpa: 990 })).source]), false, '91 minutes old, though just fetched')
  corrected(await start([]), false, 'no weather source')
  const never = weather(() => ({ observedAt: START, qnhHpa: 990 }))
  never.fail = new Error('down')
  corrected(await start([never.source]), false, 'a weather source that never answered')

  // The last good report serves while the source is down, and then goes in time without a new batch.
  const lost = weather(() => ({ observedAt: START - 80 * MIN, qnhHpa: 990 }))
  const app = await start([lost.source])
  lost.fail = new Error('down')
  await app.advance(9 * MIN)
  corrected(app, true, 'source down, report 89 minutes old')
  await app.advance(MIN)
  corrected(app, false, 'source down, report over 90 minutes old')
  lost.fail = undefined
  lost.answer = (now) => ({ weather: { observedAt: now, qnhHpa: 990 } })
  await app.advance(6 * MIN) // longer than the longest wait between attempts
  corrected(app, true, 'a new report')
})

acceptance('RES-6', 'the status of a rush is the same whatever the weather', { samples: 2000, timeoutMs: 120_000 }, async (check) => {
  const cases: Record<string, (() => WeatherReport) | undefined> = {
    none: undefined, high: () => ({ observedAt: START, qnhHpa: 1050 }), low: () => ({ observedAt: START, qnhHpa: 950 }), old: () => ({ observedAt: START - 3 * HOUR, qnhHpa: 950 }),
  }
  const runs: Record<string, TestApp> = {}
  for (const [name, report] of Object.entries(cases)) {
    const scenario = createScenario('rush', 7, testPack('testfield'), { startMs: START })
    runs[name] = await createTestApp({ sources: [scenarioSource(scenario, { intervalMs: 2000, idleIntervalMs: 2000 }), ...(report ? [weather(report).source] : [])] })
    const app = runs[name]
    check.after(() => app.close())
  }
  const status = (app: TestApp): string[] => app.flights().map(({ aircraftId, kind, role, phase, goAround, liftedOffHere, landedHere, runway, takeoff, conflicts }) =>
    JSON.stringify([aircraftId, kind, role, phase, goAround, liftedOffHere, landedHere, runway, takeoff, conflicts])).sort()
  for (let t = 0; t < 3 * MIN; t += 10 * SEC) {
    for (const app of Object.values(runs)) await app.advance(10 * SEC)
    const plain = status(runs.none!)
    assert.ok(plain.length > 50, 'there is no rush')
    for (const name of ['high', 'low', 'old']) {
      assert.deepEqual(status(runs[name]!), plain, `${name} pressure changed a status`)
      assert.deepEqual(runs[name]!.state().counts, runs.none!.state().counts)
      assert.deepEqual(runs[name]!.state().runwaysInUse, runs.none!.state().runwaysInUse)
      check.sample(plain.length)
    }
    // The pressure really was at work: every aircraft with a height below 18,000 ft shows another number.
    for (const [name, qnh] of [['high', 1050], ['low', 950]] as const) {
      const low = runs[name]!.flights().flatMap(({ aircraftId, position }) => position.altBaroFt !== undefined && position.altBaroFt < 18_000 ? [{ aircraftId, ...position, altBaroFt: position.altBaroFt }] : [])
      assert.ok(low.length > 0, 'nobody flies below 18,000 ft, so this proves nothing')
      for (const { aircraftId, altBaroFt, altCorrectedFt } of low) near(altCorrectedFt, expected(altBaroFt, qnh), `${aircraftId}, ${name} pressure`)
    }
    for (const name of ['none', 'old']) assert.ok(runs[name]!.flights().every((f) => f.position.altCorrectedFt === undefined || (f.position.altBaroFt ?? 0) >= 18_000))
  }
  // Nor does the weather reach what is recorded.
  for (const app of Object.values(runs)) await app.close()
  const files = readable(runs.none!.storage)
  assert.ok(files.length > 0)
  for (const name of ['high', 'low', 'old']) assert.deepEqual(readable(runs[name]!.storage), files, `${name} pressure is in the files`)
})
