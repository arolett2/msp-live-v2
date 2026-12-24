// The Tour's choices and words, beyond what CAM-6 asks. Invented aircraft.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, Flight, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { chooseBeat, tourWords } from '@msp-live/viewer'
import type { Beat, TourSight } from '@msp-live/viewer'
import { NOW, drawnAt, flight, history, idOf, movement, onFinal, scene, stand, traffic } from '../../../tests/fixtures/camera-rules.ts'
import { testPack } from '../../../tests/harness/index.ts'

const MIN = 60_000, pack = testPack('kmsp')
const taxiing = (id: number, speedKt = 15): Flight => flight({ id: idOf(id), at: stand(id * 100), ground: true, speedKt })
const parked = (id: number, more: { ageMs?: Ms; type?: string } = {}): Flight => flight({ id: idOf(id), at: stand(id * 100), ground: true, ...more })
const subject = (beat: Beat): AircraftId | undefined => ('subject' in beat ? beat.subject : undefined)

test('the filters and what is not drawn are respected', () => {
  const both = [taxiing(1), taxiing(2, 12)]
  assert.equal(subject(chooseBeat('surface', scene(both))), idOf(1))
  assert.equal(subject(chooseBeat('surface', scene(both, { allowed: ({ aircraftId }) => aircraftId !== idOf(1) }))), idOf(2))
  assert.equal(chooseBeat('surface', scene(both, { allowed: () => false })).branch, 'empty')
  assert.equal(chooseBeat('surface', scene([parked(3)], { allowed: () => false })).branch, 'empty')
  assert.equal(chooseBeat('surface', scene(both, { drawn: new Map() })).branch, 'empty')
})

test('a parked aircraft may be silent for long, a taxiing one may not', () => {
  assert.equal(chooseBeat('surface', scene([parked(1, { ageMs: 10 * MIN })])).branch, 'parked')
  assert.equal(chooseBeat('surface', scene([flight({ at: stand(0), ground: true, speedKt: 15, ageMs: 16_000 })])).branch, 'empty')
})

test('a recorded arrival does not begin before the aircraft is in the recording', () => {
  const t = NOW - 40 * MIN
  for (const [since, at] of [[t - 20 * MIN, t - 100_000], [t - 60_000, t - 55_000], [t - 2_000, t]] as const) {
    const beat = chooseBeat('hero', scene([], { history: history({ lastPlayableArrival: movement('arrival', t, { since }) }) }))
    assert.equal(beat.branch === 'recorded-arrival' && beat.at, at)
  }
})

const sight = (flights: Flight[], more: Partial<TourSight> & { inUse?: string[]; simulated?: boolean } = {}): TourSight => {
  const { inUse = [], simulated = false, ...rest } = more
  return { live: { ...traffic(flights, inUse), simulated }, pack, now: NOW, passedMs: 5000, someSimulated: false, photo: true, ...rest }
}
const all = (beat: Beat, seen: TourSight): string => {
  const { caption, third, badge } = tourWords(beat, seen)
  return [caption, third?.title, third?.sub, badge?.text].filter(Boolean).join(' | ')
}
const subjectOf = (of: Flight, name = 'DAL1', more: Partial<DrawnPose> = {}): NonNullable<TourSight['subject']> => ({ name, flight: of, pose: { ...drawnAt(of), ...more } })
const busy = [flight({ at: stand(0), role: 'arriving', heightM: 500 }), flight({ id: idOf(2), at: stand(50), role: 'departing', heightM: 500 }), parked(3), flight({ id: idOf(4), at: stand(0), kind: 'vehicle', ground: true })]
const EVERY: Beat[] = [
  { name: 'establishing', branch: 'orbit' }, { name: 'airspace', branch: 'pull-back' }, { name: 'hero', branch: 'terminal' }, { name: 'surface', branch: 'empty' },
  { name: 'runway', branch: 'default', runway: '30L' }, { name: 'timelapse', branch: 'orbit' }, { name: 'return', branch: 'first-view' },
]

test('quiet is said when it is quiet, and only then', () => {
  for (const beat of EVERY) {
    assert.match(all(beat, sight([])), /quiet/i, beat.name)
    assert.doesNotMatch(all(beat, sight(busy)), /quiet/i, beat.name)
    assert.doesNotMatch(all(beat, sight([], { live: undefined })), /quiet|no aircraft|\b0 /i, `${beat.name}: nothing is known yet`)
  }
})

test('the counts are those of the traffic, without vehicles, and run up at the start', () => {
  const [establishing, airspace] = EVERY as [Beat, Beat]
  assert.deepEqual(tourWords(establishing, sight(busy)).third?.sub, '↓ 1 arriving · ↑ 1 departing · • 1 on ground · → 0 passing')
  assert.match(tourWords(establishing, sight(busy, { passedMs: 0 })).third!.sub, /^↓ 0 arriving/)
  assert.equal(tourWords(airspace, sight(busy, { inUse: ['30L', '30R'] })).third?.title, '3 aircraft within 60 nm')
  assert.deepEqual(tourWords(airspace, sight(busy, { inUse: ['30L', '30R'] })).third?.sub, 'Landing 30L/30R')
})

test('aircraft that a filter hides are not said to be missing', () => {
  const empty: Beat = { name: 'surface', branch: 'empty' }
  assert.match(all(empty, sight([])), /no live aircraft on the ground/)
  assert.doesNotMatch(all(empty, sight(busy)), /no live aircraft/i)
})

test('made-up traffic is never called live', () => {
  const beats: Beat[] = [...EVERY, { name: 'surface', branch: 'moving', subject: idOf(1) }, { name: 'surface', branch: 'parked', subject: idOf(1) }]
  for (const beat of beats) assert.doesNotMatch(all(beat, sight([], { simulated: true })).replaceAll(pack.appName, ''), /\blive\b/i, `${beat.name} ${beat.branch}`)
})

test('a recording is badged as a replay, and as made up when it is', () => {
  const hero: Beat = { name: 'hero', branch: 'recorded-arrival', subject: idOf(9), at: NOW - 40 * MIN, simulated: false }
  const lapse: Beat = { name: 'timelapse', branch: 'last-hour', from: NOW - 60 * MIN, to: NOW, rate: 185, simulated: false }
  const words = (beat: Beat, simulated: boolean, more: Partial<TourSight> = {}) => tourWords(beat, sight([], { subject: subjectOf(flight({ id: idOf(9), at: stand(0) }), 'DAL909'), replay: { at: NOW - 40 * MIN, simulated }, ...more }))
  assert.deepEqual(words(lapse, false).badge, { text: 'REPLAY · 185x', simulated: false })
  assert.deepEqual(words(lapse, true).badge, { text: 'SIMULATED REPLAY · 185x', simulated: true })
  assert.equal(words(hero, false).caption, 'Replay: DAL909, recorded earlier')
  assert.match(words({ ...hero, simulated: true }, true).caption, /simulated history/)
  assert.equal(words(lapse, false).caption, 'Last hour in 20 seconds')
  assert.equal(words(lapse, false, { someSimulated: true }).caption, 'Last hour in 20 seconds (includes simulated history)')
  assert.equal(words({ ...lapse, from: NOW - 25 * MIN }, false).caption, 'Last 25 minutes in 20 seconds')
})

test('the caption says what the aircraft does now, not what it did when it was chosen', () => {
  const say = (branch: 'arrival' | 'departure' | 'taxiing', of: Flight, more: Partial<DrawnPose> = {}): string =>
    tourWords({ name: 'hero', branch, subject: of.aircraftId }, sight([of], { subject: subjectOf(of, 'DAL1', more) })).caption
  const near = onFinal(2)
  assert.equal(say('arrival', near), 'DAL1 on final')
  assert.equal(say('arrival', near, { onSurface: true }), 'DAL1 touching down')
  assert.equal(say('arrival', { ...near, landedHere: true }, { onSurface: true }), 'DAL1 has landed')
  assert.equal(say('arrival', { ...near, goAround: true }), 'DAL1 going around')
  assert.equal(say('taxiing', taxiing(1)), 'DAL1 taxiing')
  assert.equal(say('taxiing', taxiing(1, 0)), 'DAL1 on the ground')
  const gone = { name: 'DAL1', flight: near, pose: undefined }
  for (const beat of [{ name: 'hero', branch: 'arrival', subject: idOf(1) }, { name: 'surface', branch: 'moving', subject: idOf(1) }] as Beat[]) {
    assert.equal(tourWords(beat, sight([], { subject: gone })).caption, 'Lost contact with DAL1')
  }
})

test('the time-lapse speaks of trails only when they are shown', () => {
  const beat: Beat = { name: 'timelapse', branch: 'last-hour', from: NOW - 60 * MIN, to: NOW, rate: 185, simulated: false }
  assert.equal(tourWords(beat, sight([], { trails: true })).third?.sub, 'Last hour in 20 seconds · trails show 15 minutes')
  assert.equal(tourWords(beat, sight([], { trails: false })).third?.sub, 'Last hour in 20 seconds')
})
