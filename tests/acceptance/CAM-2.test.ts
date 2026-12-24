// CAM-2 in Node: what Arrival Cam does while its subject is only estimated. Old js/demo/chase.js tick, js/motion.js.
import assert from 'node:assert/strict'
import { nextArrivalStep } from '@msp-live/viewer'
import type { DrawnPose } from '@msp-live/motion'
import { acceptance } from '../harness/index.ts'
import { arriving, onFinal } from '../fixtures/camera-rules.ts'
import { SEC } from '../fixtures/resolving.ts'

const estimate = (sinceMs: number, onSurface: boolean): NonNullable<DrawnPose['estimate']> => ({ sinceMs, runway: '30L', onSurface, altMslFt: onSurface ? 841 : 1100 })

acceptance('CAM-2', 'a coasting subject is neither lost nor said to have landed', { samples: 12 }, (check) => {
  // Twenty seconds without a report ends it, unless it coasts, which lasts to 45 s.
  for (const s of [12, 21, 30, 44]) {
    const got = nextArrivalStep(arriving('side', 1.2, { reportAgeMs: s * SEC, pose: { ageS: s, estimate: estimate(s * SEC, false) } }))
    assert.deepEqual(got, { do: 'stay' }, `coasting for ${s} s`)
    check.sample()
  }
  assert.deepEqual(nextArrivalStep(arriving('side', 1.2, { reportAgeMs: 45_500, pose: { ageS: 45.5, coastEnded: true } })), { do: 'lose' }); check.sample()

  // The server drops an aircraft it has not heard for 30 s. Its last flight, or none, changes nothing while it coasts.
  for (const flight of [onFinal(0.3), undefined]) {
    const over = { flight, reportAgeMs: 35 * SEC }, down = { onSurface: true, wheelHeightM: 0, groundSpeedKt: 95, estimate: estimate(35 * SEC, true) }
    assert.deepEqual(nextArrivalStep(arriving('threshold', 0.1, { ...over, pose: { wheelHeightM: 20, estimate: estimate(35 * SEC, false) } })), { do: 'stay' })
    assert.deepEqual(nextArrivalStep(arriving('threshold', -0.27, { ...over, pose: down })), { do: 'cut', to: 'rollout' }, 'the drawn touchdown cuts')
    assert.deepEqual(nextArrivalStep(arriving('rollout', -0.4, { ...over, pose: down })), { do: 'stay' })
    check.sample(3)
  }
  // Rolled out on the estimate alone, over 30 s after the last report (old: the 10 s prediction and 20 s more): it may end, and never as a landing.
  const ended = nextArrivalStep(arriving('rollout', -0.9, { flight: onFinal(0.3), reportAgeMs: 40 * SEC, pose: { onSurface: true, wheelHeightM: 0, groundSpeedKt: 35, estimate: estimate(40 * SEC, true) } }))
  assert.deepEqual(ended, { do: 'finish', touchdownReported: false })
  check.sample()
})
