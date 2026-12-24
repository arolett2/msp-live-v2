import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Flight } from '@msp-live/model'
import { NOW, drawnAt, flight, onFinal, onRunway, pack, stand } from '../../../tests/fixtures/camera-rules.ts'
import { lowerThirdWords } from '../src/ui/captions.ts'
import type { LowerThirdFacts } from '../src/ui/captions.ts'

const partsOf = (one: Flight, more: Partial<LowerThirdFacts> = {}): Record<string, string> =>
  lowerThirdWords({ flight: one, pose: drawnAt(one), now: NOW, pack, ...more }).sub as Record<string, string>

test('an arrival: what it is, where to, and how far; its age only when it is old', () => {
  const one = onFinal(5, { callsign: 'DAL12', heightM: 304.8 })
  assert.deepEqual(partsOf(one), { airline: 'Delta Air Lines', type: 'A320', route: 'to MSP', runway: 'Rwy 30L', altitude: '1,841 ft', speed: '140 kt', distance: '5.0 nm to threshold' })
  assert.equal(partsOf(one, { now: NOW + 8000 })['age'], 'report 9 s old')
  assert.equal(partsOf(one, { ageFrom: -1 })['age'], 'report 1 s old')
})
test('while it is only estimated, its height, speed and runway are the estimate\'s and it has not landed', () => {
  const one = onFinal(1), estimate = { sinceMs: 12_000, runway: '30L', onSurface: false, altMslFt: 1234 }
  const flying = partsOf(one, { now: NOW + 12_000, pose: { ...drawnAt(one), groundSpeedKt: 131, estimate } })
  assert.deepEqual([flying['altitude'], flying['speed'], flying['estimate'], flying['age']], ['1,230 ft', '131 kt', 'position estimated', undefined])
  const down = partsOf(one, { pose: { ...drawnAt(one), onSurface: true, estimate: { ...estimate, onSurface: true } } })
  assert.deepEqual([down['state'], down['altitude'], down['estimate']], ['on the runway', undefined, 'position estimated · touchdown not observed'])
})
test('a runway the flight no longer names stays the camera\'s, as a likely one', () => {
  const one = onFinal(3, { runway: undefined })
  assert.equal(partsOf(one)['runway'], undefined)
  assert.deepEqual([partsOf(one, { runway: '30L' })['runway'], partsOf(one, { runway: '30L' })['distance']], ['likely Rwy 30L', '3.0 nm to threshold'])
})
test('on the ground it says what it does, and neither a height nor a threshold', () => {
  const says = (one: Flight) => { const { state, altitude, distance } = partsOf(one); return [state, altitude, distance] }
  assert.deepEqual(says(flight({ at: stand(0), ground: true })), ['parked', undefined, undefined])
  assert.deepEqual(says(flight({ at: stand(0), ground: true, speedKt: 12 })), ['taxiing', undefined, undefined])
  const rolling = { ...flight({ at: stand(0), ground: true, speedKt: 90, role: 'arriving' }), landedHere: true }
  assert.deepEqual([partsOf(rolling, { runway: '30L' })['runway'], partsOf(rolling, { runway: '30L' })['distance']], ['likely Rwy 30L', undefined], 'rolling out')
  assert.deepEqual(says(onRunway({ phase: 'lineup' })), ['lined up', undefined, undefined])
  assert.deepEqual(says({ ...onRunway({ phase: 'roll' }), position: { ...onRunway({ phase: 'roll' }).position, ground: 'air' } }), ['take-off roll', undefined, undefined], 'an early airborne flag')
})
