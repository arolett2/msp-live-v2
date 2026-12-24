import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recordedOffer } from '../src/camera/arrival.ts'
import { nextArrivalStep } from '@msp-live/viewer'
import type { ArrivalProgress } from '@msp-live/viewer'
import type { DrawnPose } from '@msp-live/motion'
import { movement, pack } from '../../../tests/fixtures/camera-rules.ts'

const NM = 1852
const at = (shot: ArrivalProgress['shot'], nm: number, pose: Partial<DrawnPose> = {}): ArrivalProgress =>
  ({ shot, distanceM: nm * NM, flight: undefined, reportAgeMs: 1000, pose: { onSurface: false, groundSpeedKt: 140, coastEnded: false, ...pose } as DrawnPose })

test('a shot whose time has passed in a gap is left out, and none comes twice', () => {
  assert.deepEqual(nextArrivalStep(at('chase', 0.2)), { do: 'cut', to: 'threshold' })
  assert.deepEqual(nextArrivalStep(at('side', -0.3, { onSurface: true })), { do: 'cut', to: 'rollout' })
  assert.deepEqual(nextArrivalStep(at('threshold', 1)), { do: 'stay' })
  assert.deepEqual(nextArrivalStep(at('rollout', -0.5)), { do: 'stay' }, 'a bounce')
})
test('one that flies on past the runway ends the film, and is no landing', () => {
  assert.deepEqual(nextArrivalStep(at('threshold', -1.9)), { do: 'stay' })
  assert.deepEqual(nextArrivalStep(at('threshold', -2.1)), { do: 'finish', touchdownReported: false })
})
test('an offer names one without a callsign by its address, and leaves out a runway nobody knows', () => {
  const { callsign: _, ...nameless } = movement('arrival', Date.UTC(2026, 0, 15, 18))
  assert.equal(recordedOffer({ ...nameless, simulated: true }, 'arrival', '', pack).note, 'C00109 (simulated history)')
})
