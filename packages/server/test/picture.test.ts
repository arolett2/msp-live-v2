// The merge and the engine together, on invented reports at the made-up airport.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, Ms, PositionReport } from '@msp-live/model'
import { createPicture } from '@msp-live/server'
import type { Picture, PictureOptions, SourceStanding } from '@msp-live/server'
import { report } from '../../../tests/harness/sources.ts'
import { testPack } from '../../../tests/harness/test-app.ts'

const pack = testPack('testfield'), T0 = Date.UTC(2026, 0, 15, 18), SEC = 1000
const A: AircraftId = 'icao:a00001', B: AircraftId = 'icao:a00002'
const feed: SourceStanding = { id: 'feed', mode: 'poll', provides: ['positions'], partial: false, active: true, working: true }
const make = (more: Partial<PictureOptions> = {}): Picture => {
  const picture = createPicture({ pack, priority: [], simulated: false, wanted: () => false, ...more })
  picture.setStandings([feed], T0)
  return picture
}
const send = (picture: Picture, t: Ms, positions: PositionReport[]): void => picture.batch({ source: 'feed', mode: 'poll', receivedAt: t, batch: { positions } })
// On the ground at the airport, or 5,000 ft above it 10 nm out.
const parked = (id: AircraftId, t: Ms): PositionReport => ({ aircraftId: id, observedAt: t, lat: pack.center.lat, lon: pack.center.lon, ground: 'ground', groundSpeedKt: 0 })
const flying = (id: AircraftId, t: Ms, more: Partial<PositionReport> = {}): PositionReport => report({ aircraftId: id, observedAt: t, ...more })
const shown = (picture: Picture): AircraftId[] => [...picture.tracks().keys()]

test('an aircraft from the saved state is shown when a source has it again, also with the very same report', () => {
  const before = make()
  send(before, T0, [parked(A, T0 - SEC), flying(B, T0 - SEC)])
  const saved = JSON.parse(JSON.stringify(before.save(T0)))
  const after = make({ from: saved })
  assert.deepEqual(shown(after), [])
  assert.deepEqual(after.frame(T0).aircraft, [])
  send(after, T0, [parked(A, T0 - SEC)])
  assert.deepEqual(shown(after), [A])
  assert.deepEqual(after.status(A), before.status(A))
  // The other one is still known: saved again, and shown as it was once it is heard.
  assert.equal(after.save(T0).tracks.length, 2)
  send(after, T0 + 2 * SEC, [flying(B, T0 + 2 * SEC)])
  assert.deepEqual(shown(after).sort(), [A, B])
  assert.equal(after.status(B)!.phase.asOf, T0 - SEC)
})

test('a report over a minute old does not bring back a saved aircraft', () => {
  const before = make()
  send(before, T0, [parked(A, T0)])
  const after = make({ from: before.save(T0) })
  send(after, T0 + 61 * SEC, [parked(A, T0)])
  assert.deepEqual(shown(after), [])
})

test('the engine forgets a removed aircraft at once, and one that somebody was watching after 60 s', () => {
  for (const wanted of [false, true]) {
    const picture = make({ wanted: () => wanted })
    send(picture, T0, [flying(A, T0)])
    send(picture, T0 + SEC, [])
    picture.tick(T0 + 31 * SEC)
    assert.deepEqual([shown(picture), picture.status(A) !== undefined], [[], wanted])
    picture.tick(T0 + 90 * SEC)
    assert.equal(picture.status(A) !== undefined, wanted)
    picture.tick(T0 + 91 * SEC)
    assert.equal(picture.status(A), undefined)
  }
})

test('a watched aircraft that returns within the minute is kept', () => {
  const picture = make({ wanted: () => true })
  send(picture, T0, [flying(A, T0)])
  send(picture, T0 + SEC, [])
  picture.tick(T0 + 31 * SEC)
  send(picture, T0 + 60 * SEC, [flying(A, T0 + 60 * SEC)])
  picture.tick(T0 + 95 * SEC)
  assert.deepEqual([shown(picture), picture.status(A)?.phase.asOf], [[A], T0])
})

test('a frame has what is near, low or on the ground, with an altitude, and heard in the last 30 s', () => {
  const { historyNm, historyMaxAltFt } = pack.range, { center } = pack
  const picture = make(), id = (n: number): AircraftId => `icao:b0000${n}`
  const { altBaroFt: _, ...noHeight } = flying(id(4), T0)
  send(picture, T0, [
    flying(id(1), T0, { altBaroFt: historyMaxAltFt }), flying(id(2), T0, { altBaroFt: historyMaxAltFt + 25 }), flying(id(3), T0, { lat: center.lat + (historyNm + 1) / 60 }),
    noHeight, { ...noHeight, aircraftId: id(5), altGeomHaeFt: 6000 }, parked(id(6), T0), flying(id(7), T0 - 29 * SEC), flying(id(8), T0 - 30 * SEC),
  ])
  const frame = picture.frame(T0)
  assert.deepEqual(frame.aircraft.map((a) => a.aircraftId), [1, 5, 6, 7].map(id))
  assert.deepEqual([frame.t, frame.simulated, frame.aircraft[2]!.status], [T0, false, picture.status(id(6))])
  assert.equal(make({ simulated: true }).frame(T0).simulated, true)
})

test('recorded frames give the engine its memory, and no movement of their own', () => {
  const live = make(), end = pack.runwayEnds[0]!, frames = []
  const at = (alongM: number) => {
    const b = (end.trueBearingDeg * Math.PI) / 180
    return { lat: end.threshold[1] + (alongM * Math.cos(b)) / 111_320, lon: end.threshold[0] + (alongM * Math.sin(b)) / (111_320 * Math.cos((end.threshold[1] * Math.PI) / 180)) }
  }
  for (let t = T0; t <= T0 + 70 * SEC; t += 5 * SEC) {
    const alongM = (t - T0 - 60 * SEC) * 0.07, down = alongM > 0
    send(live, t, [{ aircraftId: A, observedAt: t, ...at(alongM), ground: down ? 'ground' : 'air', ...(down ? {} : { altBaroFt: pack.elevationMslFt + 50 - Math.round(alongM * 0.17) }), groundSpeedKt: 136, trackDeg: end.trueBearingDeg, baroRateFpm: down ? 0 : -720 }])
    frames.push(live.frame(t))
  }
  assert.deepEqual(live.takeMovements().map((m) => m.direction), ['arrival'])
  const again = make({ from: { frames } })
  assert.deepEqual([again.takeMovements(), shown(again)], [[], []])
  assert.equal(again.status(A)?.landedHere, true)
})

test('after a restart the merge decides who has gone: held while no source works, with the memory of the engine', () => {
  const before = make()
  send(before, T0 - 20 * SEC, [flying(A, T0 - 20 * SEC), flying(B, T0 - 20 * SEC)])
  send(before, T0, [flying(A, T0 - 20 * SEC), flying(B, T0)])
  const after = make({ from: JSON.parse(JSON.stringify(before.save(T0))) })
  send(after, T0 + 2 * SEC, [flying(A, T0 - 20 * SEC), flying(B, T0 + 2 * SEC)])
  after.setStandings([{ ...feed, working: false }], T0 + 4 * SEC)
  for (let s = 5; s <= 400; s++) after.tick(T0 + s * SEC)
  assert.deepEqual([...after.tracks().values()].map((t) => [t.aircraftId, t.held, after.status(t.aircraftId)?.phase.asOf]), [[A, true, T0 - 20 * SEC], [B, true, T0 - 20 * SEC]])
  // Working again without them, it takes 30 s as ever.
  after.setStandings([feed], T0 + 401 * SEC)
  send(after, T0 + 401 * SEC, [])
  after.tick(T0 + 430 * SEC); assert.equal(shown(after).length, 2)
  after.tick(T0 + 431 * SEC); assert.deepEqual([shown(after), after.status(A), after.status(B)], [[], undefined, undefined])
})

test('an aircraft that only the engine knows from before is let go after 90 s of working sources', () => {
  const live = make()
  send(live, T0, [flying(A, T0), flying(B, T0)])
  const again = make({ from: { frames: [live.frame(T0)] } })
  assert.ok(again.status(A) && again.status(B))
  send(again, T0 + 10 * SEC, [flying(B, T0 + 10 * SEC)])
  again.tick(T0 + 50 * SEC)
  again.setStandings([{ ...feed, working: false }], T0 + 50 * SEC)
  again.tick(T0 + 500 * SEC); assert.ok(again.status(A), 'nobody could say')
  again.setStandings([feed], T0 + 500 * SEC)
  again.tick(T0 + 540 * SEC); assert.ok(again.status(A))
  again.tick(T0 + 541 * SEC); assert.equal(again.status(A), undefined); assert.ok(again.status(B))
})
