import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, SourceHealth } from '@msp-live/model'
import { configureSources, createClaims, createLive, createPicture, createVirtualClock, diffLive, loadConfig, positionsState, TRACK_MS } from '@msp-live/server'
import type { LiveContent, RouteBook } from '@msp-live/server'
import { controlledSource, report } from '../../../tests/harness/sources.ts'
import { testPack } from '../../../tests/harness/test-app.ts'

const pack = testPack('testfield'), T0 = Date.UTC(2026, 0, 15, 18), SEC = 1000
const A: AircraftId = 'icao:a00001', B: AircraftId = 'icao:a00002'
const health = (more: Partial<SourceHealth> = {}): SourceHealth => ({ id: 'feed', name: 'Feed', provides: ['positions'], state: 'ok', consecutiveFailures: 0, requestsToday: 0, clockSuspect: false, attribution: '', ...more })
const make = (more: { visualsVersion?(): string; clockHeld?(): boolean } = {}) => {
  const clock = createVirtualClock(T0), picture = createPicture({ pack, priority: [], simulated: false, wanted: () => false })
  const both = [controlledSource(() => ({}), { id: 'feed' }).source, controlledSource(() => ({}), { id: 'board', provides: ['schedule'] }).source]
  const sources = configureSources(both.map((source) => ({ folder: source.id, source })), loadConfig('{}', {}).config, {})
  const claims = createClaims({ pack, sources, priority: {}, clock }), asked: string[] = []
  const routes: RouteBook = { want() {}, isWanted: () => false, claim: (callsign) => { asked.push(callsign); return { state: 'pending' } } }
  picture.setStandings([{ id: 'feed', mode: 'poll', provides: ['positions'], partial: false, active: true, working: true }], T0)
  const live = createLive({ pack, mode: 'live', picture, claims, routes, health: () => [health()], ...more })
  const send = (t: number, ids: AircraftId[], values = {}) => picture.batch({ source: 'feed', mode: 'poll', receivedAt: t, batch: { positions: ids.map((aircraftId, i) => report({ aircraftId, observedAt: t, callsign: `TST${i}`, ...values })) } })
  return { live, send, picture, claims, asked }
}

test('an update says what changed, once, and what went away', () => {
  const { live, send, picture, asked } = make()
  assert.deepEqual(live.update(T0)?.state, { sources: [health()], positions: { ok: true } })
  assert.equal(live.update(T0 + SEC), undefined)
  send(T0 + SEC, [A, B])
  const change = live.update(T0 + SEC)
  assert.deepEqual([change?.upsert.map((f) => f.aircraftId), change?.remove, change?.state], [[A, B], [], { counts: live.content().state.counts }])
  assert.equal(live.content().state.counts.passing, 2)
  assert.deepEqual(asked, ['TST0', 'TST1'])
  send(T0 + 3 * SEC, [A])
  const next = live.update(T0 + 3 * SEC)
  assert.deepEqual([next?.upsert.map((f) => f.aircraftId), next?.state], [[A], {}])
  picture.tick(T0 + 40 * SEC)
  assert.deepEqual(live.update(T0 + 40 * SEC)?.remove, [B])
  assert.deepEqual([live.track(A).length, live.track(B).length], [2, 0])
})

test('the clock being held is in the content only; a new visuals version is a change', () => {
  let version = 'v1', held = false
  const { live } = make({ visualsVersion: () => version, clockHeld: () => held })
  assert.equal(live.update(T0)?.state.visualsVersion, 'v1')
  held = true                          // nothing is updated while time stands still, and a snapshot must say it all the same
  assert.equal(live.content().state.clockHeld, true)
  assert.equal(live.update(T0), undefined)
  held = false
  assert.ok(!('clockHeld' in live.content().state))
  version = 'v2'
  assert.deepEqual(live.update(T0), { upsert: [], remove: [], state: { visualsVersion: 'v2' } })
})

test('a field that is withdrawn makes its flight news', () => {
  const { live, send } = make()
  send(T0, [A])
  live.update(T0)
  const after = live.content(), flight = after.flights.get(A)!, before: LiveContent = { ...after, flights: new Map([[A, { ...flight, squawk: flight.callsign! }]]) }
  assert.deepEqual(diffLive(before, after), { upsert: [flight], remove: [], state: {} })
  assert.equal(diffLive(after, { ...after, flights: new Map([[A, structuredClone(flight)]]) }), undefined)
})

test('the track is the last 15 minutes, one point for a report, without an altitude on the ground', () => {
  const { live, send } = make(), last = T0 + TRACK_MS + 60 * SEC
  for (let t = T0; t <= last; t += 30 * SEC) {
    send(t, [A], t === last ? { ground: 'ground', altBaroFt: 0 } : { altBaroFt: 9000 })
    live.update(t); live.update(t)
  }
  const track = live.track(A)
  assert.deepEqual([track.length, track[0]!.t, track[0]!.altFt, track.at(-1)!.t, 'altFt' in track.at(-1)!], [31, last - TRACK_MS, 9000, last, false])
  send(last + SEC, [A], { ground: 'unknown', altBaroFt: undefined })
  live.update(last + SEC)
  assert.equal(live.track(A).at(-1)!.t, last, 'no altitude and not from the ground: it would look like a landing')
})

test('two aircraft with one callsign: neither has the row; a vehicle that sends it too does not count', () => {
  const { live, send, claims } = make()
  claims.batch({ source: 'board', mode: 'poll', receivedAt: T0, batch: { schedule: [{ rowId: 'r', direction: 'arrival', airlineCode: 'DL', flightNumber: 100, place: {}, scheduledAt: T0, state: 'scheduled' }] } })
  const reasons = (): string[] => [...live.content().flights.values()].map(({ schedule }) => (schedule.state === 'unknown' ? schedule.reason : 'known'))
  send(T0, [A, B], { callsign: 'DAL100' })
  live.update(T0)
  assert.deepEqual(reasons(), ['ambiguous', 'ambiguous'])
  send(T0 + SEC, [B], { callsign: 'DAL100', category: 'C2' })
  live.update(T0 + SEC)
  assert.deepEqual(reasons(), ['known', 'not-applicable'])
})

test('positions as a whole: one working source is enough, else the first to be asked again', () => {
  assert.deepEqual(positionsState([]), { ok: false })
  const failing = health({ state: 'failing', lastOkAt: 5, retryAt: 30 }), weather = health({ provides: ['weather'], lastOkAt: 99 })
  assert.deepEqual(positionsState([failing, health({ state: 'resting', retryAt: 20, lastOkAt: 7 }), weather]), { ok: false, lastOkAt: 7, retryAt: 20 })
  assert.deepEqual(positionsState([failing, health({ lastOkAt: 9 })]), { ok: true, lastOkAt: 9 })
})

test('an aircraft that only the listing calls arriving gets the runway it points at, and loses it with the row', () => {
  const { live, send, claims } = make(), end = pack.runwayEnds[0]!, bearing = (end.trueBearingDeg * Math.PI) / 180
  // Level and too high for an arrival, 15 nm before the threshold and 3 km beside the centreline.
  const north = -15 * 1852 * Math.cos(bearing) - 3000 * Math.sin(bearing), east = -15 * 1852 * Math.sin(bearing) + 3000 * Math.cos(bearing)
  const place = { lat: end.threshold[1] + north / 111_320, lon: end.threshold[0] + east / (111_320 * Math.cos((end.threshold[1] * Math.PI) / 180)) }
  const list = (state: 'scheduled' | 'cancelled') => claims.batch({ source: 'board', mode: 'poll', receivedAt: T0, batch: { schedule: [{ rowId: 'r', direction: 'arrival', airlineCode: 'DL', flightNumber: 100, place: {}, scheduledAt: T0, state }] } })
  send(T0, [A], { ...place, altBaroFt: pack.elevationMslFt + 13_000, trackDeg: end.trueBearingDeg, groundSpeedKt: 194, callsign: 'DAL100' })
  const said = () => { live.update(T0); const { role, runway } = live.content().flights.get(A)!; return [role.value, role.basis, runway.state === 'known' ? `${runway.value.relation} ${runway.basis}` : runway.reason] }
  assert.deepEqual(said(), ['passing', 'inferred', 'not-applicable'])
  list('scheduled'); assert.deepEqual(said(), ['arriving', 'reported', 'likely inferred'])
  list('cancelled'); assert.deepEqual(said(), ['passing', 'inferred', 'not-applicable'])
})
