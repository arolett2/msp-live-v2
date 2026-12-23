// One scenario through the whole server, compared with its truth at every report: ENG-2 at one airport, ENG-4 at another.
import assert from 'node:assert/strict'
import type { AirportPack, AircraftId, Flight, Movement, Ms } from '@msp-live/model'
import type { Scenario, ScenarioName, Truth } from '@msp-live/source-kit'
import { createScenario } from '../../../sources/simulator/index.ts'
import { createTestApp, createTruthChecker, movementProblems, scenarioSource, testPack } from '../../harness/index.ts'
import type { Check, TestApp, TestAppOptions } from '../../harness/index.ts'

export type PackId = 'kmsp' | 'testfield'
export const START = Date.parse('2026-01-15T18:00:00Z'), SEED = 11
const POLL_MS = 2000, PRESENT_AFTER_MS = 6000, CONFIRMED_AFTER_MS = 20_000

// The cases that play out on their own; two-sources needs two sources and is run beside them.
export const SINGLE_CASES = [
  'arrival', 'departure', 'go-around', 'rejected-takeoff', 'overflight', 'vehicle', 'runway-crossing', 'touch-and-go', 'nearby-field',
  'early-airborne-flag', 'late-ground-flag', 'callsign-change', 'round-trip', 'slow-flyer', 'gap-arrival', 'gap-departure', 'two-sources',
] as const satisfies ScenarioName[]

export const newScenario = (name: ScenarioName, pack: AirportPack, startMs: Ms = START): Scenario => createScenario(name, SEED, pack, { startMs })

// Each receiver's source has a scenario of its own, as two receivers have clocks of their own. It polls at one speed with
// and without a viewer, so that nothing here depends on who is watching.
export const appFor = (name: ScenarioName, packId: PackId, options: Pick<TestAppOptions, 'storage'> = {}): Promise<TestApp> =>
  createTestApp({ ...options, pack: packId, startMs: START, sources: newScenario(name, testPack(packId)).receivers.map((receiver) =>
    scenarioSource(newScenario(name, testPack(packId)), { receiver: receiver.id, intervalMs: POLL_MS, idleIntervalMs: POLL_MS })) })

export interface Moment { t: Ms; app: TestApp; flights: Flight[]; truthOf(flight: Flight): Truth | undefined; truths: Truth[] }

export const runCase = async (check: Check, name: ScenarioName, packId: PackId, each: (moment: Moment) => void = () => {}): Promise<Movement[]> => {
  const pack = testPack(packId), truth = newScenario(name, pack), sent = newScenario(name, pack), checker = createTruthChecker(truth)
  const app = await appFor(name, packId)
  check.after(() => app.close())
  const heardSince = new Map<AircraftId, Ms>(), problems: string[] = []
  const ends = truth.endsAt ?? START + 15 * 60_000
  let t = START
  // To the end, and on until every landing and lift-off has had time to be confirmed.
  const waiting = (): boolean => truth.movements(t).some((m) => t - m.wheelsAt < CONFIRMED_AFTER_MS)
  while (t < ends || waiting()) {
    assert.ok(t < ends + 10 * 60_000, `${name} does not come to rest`)
    await app.advance(1000)
    t += 1000
    const flights = app.flights()
    assert.equal(new Set(flights.map((f) => f.aircraftId)).size, flights.length, 'an aircraft is there twice')
    for (const flight of flights) problems.push(...checker.check(flight))
    // Who is heard must be there: the checker sees only what the server shows.
    const heard = new Set(sent.receivers.flatMap(({ id }) => {
      const batch = sent.batch(t, id)
      return (batch.positions ?? []).filter((row) => (batch.providerNow ?? t) - row.observedAt < 5000).map((row) => row.aircraftId)
    }))
    for (const id of heardSince.keys()) if (!heard.has(id)) heardSince.delete(id)
    for (const id of heard) {
      if (!heardSince.has(id)) heardSince.set(id, t)
      if (t - heardSince.get(id)! >= PRESENT_AFTER_MS && !flights.some((f) => f.aircraftId === id)) problems.push(`${id} is heard at ${(t - START) / 1000} s and not shown`)
    }
    each({ t, app, flights, truths: truth.truths(t), truthOf: (flight) => truth.truthFor(flight.aircraftId, flight.position.observedAt) })
    assert.deepEqual(problems.slice(0, 5), [], `${name} at ${packId}`)
  }
  check.sample(checker.judged)
  assert.ok(app.history, 'this traffic is recorded')
  const movements = app.history.movements()
  assert.deepEqual(movementProblems(movements, truth.movements(t)), [], `${name} at ${packId}: movements`)
  assert.ok(movements.every((m) => !m.simulated))
  // Who landed here says which runways are in use.
  const landed = movements.filter((m) => m.direction === 'arrival' && !m.partial && t - m.t < 15 * 60_000).map((m) => m.runway!)
  const inUse = app.state().runwaysInUse.map((r) => r.name)
  for (const runway of landed) assert.ok(inUse.includes(runway), `${runway} is in use: ${inUse.join(' ')}`)
  return movements
}

// The reports of one run judged, at the least: about half of what the shortest case has.
export const LEAST: Record<typeof SINGLE_CASES[number], number> = {
  arrival: 200, departure: 200, 'go-around': 200, 'rejected-takeoff': 30, overflight: 300, vehicle: 50, 'runway-crossing': 20, 'touch-and-go': 100, 'nearby-field': 500,
  'early-airborne-flag': 100, 'late-ground-flag': 100, 'callsign-change': 100, 'round-trip': 300, 'slow-flyer': 50, 'gap-arrival': 100, 'gap-departure': 100, 'two-sources': 500,
}
export const timeoutOf = (name: ScenarioName): number => (name === 'round-trip' ? 100_000 : 40_000)
