// CAM-5 in Node: what is on a runway and is not a take-off is refused, also when it was asked for by name.
// Old js/demo/takeoff.js findDeparture, whyNot, startTakeoff. The words come from packages/engine (ENG-3 tests them).
import assert from 'node:assert/strict'
import { chooseDeparture, firstTakeoffShot, whyNotDeparture } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { NOW, idOf, onRunway, pack } from '../fixtures/camera-rules.ts'

acceptance('CAM-5', 'a crossing, a landing rollout and a rejected take-off are refused with the reason', { samples: 16 }, (check) => {
  const cases: [phase: 'none' | 'rejected', why: string, speedKt: number, landedHere: boolean][] = [
    ['none', 'crossing the runway', 15, false], ['none', 'an arrival rolling out or taxiing in', 110, true],
    ['none', 'an arrival rolling out or taxiing in', 25, true], ['rejected', 'slowed from 90 to 45 kt on the runway', 45, false],
  ]
  for (const [phase, why, speedKt, landedHere] of cases) {
    const flight = onRunway({ phase, why }, { id: idOf(1), speedKt, landedHere, alongM: 1200 })
    assert.equal(chooseDeparture([flight], pack, NOW, { allowed: () => true }), undefined, why)
    assert.equal(chooseDeparture([flight], pack, NOW, { allowed: () => true, only: idOf(1) }), undefined, `asked for: ${why}`)
    assert.equal(firstTakeoffShot(flight), undefined, why)
    assert.equal(whyNotDeparture(flight, NOW), why)
    check.sample(4)
  }
})
