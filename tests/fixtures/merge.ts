// Invented traffic for the MRG tests. Every aircraft flies north at a fixed speed, so a position says when it was true:
// `trueTime` reads that back, whatever the clocks and the merge did to the time beside it.
import assert from 'node:assert/strict'
import type { AircraftId, Flight, Ms, PollSource, PositionReport } from '@msp-live/model'
import { controlledSource, testPack } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'

export const START: Ms = Date.UTC(2026, 0, 15, 18) // the default start of createTestApp
export const POLL_MS = 2_000

let known: { lat: number; lon: number } | undefined
const center = () => (known ??= testPack('testfield').center) // on first use, so that a broken pack fails a part, not the file

const SPEED_KT = 60
const DEG_PER_MS = (SPEED_KT * 0.514444) / 111_320 / 1000 // slow, so that it stays in range for 15 minutes

// Aircraft are 0.02 degrees of longitude apart. `offset` tells apart what two sources say of one aircraft.
export const aircraft = (n: number): AircraftId => `icao:a${String(n).padStart(5, '0')}`
export const rowAt = (n: number, trueAt: Ms, more: Partial<PositionReport> = {}, offset = 0): PositionReport => ({
  aircraftId: aircraft(n), observedAt: trueAt, lat: center().lat - 0.1 + (trueAt - START) * DEG_PER_MS, lon: center().lon + 0.02 * n + offset,
  ground: 'air', method: 'adsb', altBaroFt: 3000, groundSpeedKt: SPEED_KT, trackDeg: 0, ...more,
})
export const trueTime = (lat: number): Ms => START + (lat - center().lat + 0.1) / DEG_PER_MS

// A place so many metres east and north of the airport.
export const placeM = (eastM: number, northM = 0): { lat: number; lon: number } => ({
  lat: center().lat + northM / 111_320, lon: center().lon + eastM / (111_320 * Math.cos((center().lat * Math.PI) / 180)),
})
export const eastOf = (flight: Flight): number => (flight.position.lon - center().lon) * 111_320 * Math.cos((center().lat * Math.PI) / 180)

// A positions source polled every 2 s, with or without a viewer. It keeps the times of its good answers.
export interface Feed { id: string; source: PollSource; down: boolean; good: Ms[]; tries: Ms[] }
export const feed = (id: string, rows: (now: Ms) => PositionReport[], providerNow: (now: Ms) => Ms | undefined = (now) => now): Feed => {
  const made: Feed = { id, down: false, good: [], tries: [], source: undefined as unknown as PollSource }
  made.source = controlledSource((now) => {
    made.tries.push(now)
    if (made.down) throw new Error('made to fail')
    made.good.push(now)
    const clock = providerNow(now)
    return { ...(clock === undefined ? {} : { providerNow: clock }), positions: rows(now) }
  }, { id, name: id, provides: ['positions'], intervalMs: POLL_MS, idleIntervalMs: POLL_MS }).source
  return made
}

// The flight, or undefined. Never two of one aircraft.
export const flightOf = (app: TestApp, id: AircraftId): Flight | undefined => {
  const found = app.flights().filter((flight) => flight.aircraftId === id)
  assert.ok(found.length <= 1, `${id} is listed ${found.length} times`)
  return found[0]
}
export const mustHave = (app: TestApp, id: AircraftId, when: string): Flight => {
  const flight = flightOf(app, id)
  assert.ok(flight, `${id} is missing ${when}`)
  return flight
}

// Moves time on one second at a time and looks after each.
export const watch = async (app: TestApp, ms: number, look: (now: Ms) => void = () => {}): Promise<void> => {
  for (let passed = 0; passed < ms; passed += 1000) { await app.advance(1000); look(app.clock.now()) }
}
// The same until something is so; fails when it is not by then.
export const watchUntil = async (app: TestApp, atMostMs: number, what: string, done: () => boolean, look: (now: Ms) => void = () => {}): Promise<void> => {
  for (let passed = 0; !done(); passed += 1000) {
    assert.ok(passed < atMostMs, `not within ${atMostMs / 1000} s: ${what}`)
    await app.advance(1000); look(app.clock.now())
  }
}

export const clockSuspect = (app: TestApp, sourceId: string): boolean => {
  const health = app.state().sources.find((source) => source.id === sourceId)
  assert.ok(health, `no health for ${sourceId}`)
  return health.clockSuspect
}

export const seconds = (from: Ms, to: Ms): string => `${((to - from) / 1000).toFixed(1)} s`

// Small seeded random numbers (mulberry32), so that a failing order can be run again.
export const seededRandom = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}
