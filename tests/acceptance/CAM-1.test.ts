// CAM-1 in Node: which arrival Arrival Cam takes, and when each shot begins. The numbers are the old app's
// (js/demo/chase.js findArrival, tick, startChase) as PARITY.md repeats them.
import assert from 'node:assert/strict'
import { chooseArrival, firstArrivalShot, nextArrivalStep } from '@msp-live/viewer'
import type { ArrivalStep } from '@msp-live/viewer'
import type { Flight } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import { NOW, arriving, endNamed, idOf, onFinal, pack } from '../fixtures/camera-rules.ts'
import { NM, onCentreline } from '../fixtures/resolving.ts'

const everyone = () => true
const takes = (...flights: Flight[]) => chooseArrival(flights, pack, NOW, { allowed: everyone })?.aircraftId

acceptance('CAM-1', 'Arrival Cam takes the arrival nearest to its threshold, within the limits, that the filters allow', { samples: 31 }, async (check) => {
  await check.row('P-H01', () => {
    const cases: [what: string, flight: Flight, taken: boolean][] = [
      ['at 0.55 nm', onFinal(0.55), false], ['at 0.65 nm', onFinal(0.65), true],
      ['at 24.8 nm', onFinal(24.8, { heightM: 1500 }), true], ['at 25.2 nm', onFinal(25.2, { heightM: 1500 }), false],
      ['heard 14 s ago', onFinal(8, { ageMs: 14_000 }), true], ['heard 16 s ago', onFinal(8, { ageMs: 16_000 }), false],
      // 300 m + 8%: 1,782 m at 10 nm, 596 m at 2 nm, 3,263 m at 20 nm.
      ['1,750 m up at 10 nm', onFinal(10, { heightM: 1750 }), true], ['1,815 m up at 10 nm', onFinal(10, { heightM: 1815 }), false],
      ['580 m up at 2 nm', onFinal(2, { heightM: 580 }), true], ['615 m up at 2 nm', onFinal(2, { heightM: 615 }), false],
      ['3,230 m up at 20 nm', onFinal(20, { heightM: 3230 }), true], ['3,300 m up at 20 nm', onFinal(20, { heightM: 3300 }), false],
      ['climbing out along the same line', onFinal(5, { role: 'departing', climbMs: 8 }), false],
      ['passing over level', onFinal(5, { role: 'passing', climbMs: 0 }), false],
      ['descending, not yet called an arrival', onFinal(5, { role: 'passing' }), true],
      ['on the ground', onFinal(0.7, { ground: true, role: 'ground' }), false],
      ['flying toward a runway that is only likely', onFinal(9, { relation: 'likely' }), true],
    ]
    for (const [what, flight, taken] of cases) {
      assert.equal(takes(flight), taken ? flight.aircraftId : undefined, `an arrival ${what} is ${taken ? '' : 'not '}filmed`)
      check.sample()
    }

    // Nearest to its own threshold: not the first given, not the nearest to the airport's centre.
    const far = onFinal(9, { id: idOf(1) }), near = onFinal(6, { id: idOf(2) }), other = onFinal(4, { id: idOf(3), end: '17' })
    for (const order of [[far, near, other], [other, near, far], [near, other, far]]) {
      const chosen = chooseArrival(order, pack, NOW, { allowed: everyone })
      assert.deepEqual([chosen?.aircraftId, chosen?.runway], [idOf(3), '17'])
      assert.ok(Math.abs(chosen!.distanceM - 4 * NM) < 40, `4 nm to go, not ${chosen!.distanceM} m`)
      check.sample()
    }
    assert.equal(takes(far, near), idOf(2)); check.sample()
    // The limits come before the choice: one that is nearer and too high does not leave the camera with nobody.
    assert.equal(takes(onFinal(3, { id: idOf(4), heightM: 2500 }), near), idOf(2)); check.sample()
    // The runway is the one the server knows, also where another end is as near to the line it flies.
    const parallel = onFinal(6, { runway: '30R', relation: 'likely' })
    assert.equal(chooseArrival([parallel], pack, NOW, { allowed: everyone })?.runway, '30R'); check.sample()

    // An automatic choice obeys the filters; one that was asked for does not need to.
    const allowed = (flight: Flight) => flight.aircraftId !== idOf(2)
    assert.equal(chooseArrival([far, near], pack, NOW, { allowed })?.aircraftId, idOf(1)); check.sample()
    assert.equal(chooseArrival([far, near], pack, NOW, { allowed: () => false }), undefined); check.sample()
    assert.equal(chooseArrival([far, near], pack, NOW, { allowed, only: idOf(2) })?.aircraftId, idOf(2)); check.sample()
    assert.equal(chooseArrival([far, near], pack, NOW, { allowed: () => false, only: idOf(1) })?.aircraftId, idOf(1)); check.sample()
    // Asked for by name, it is that one or none, and every other limit still holds.
    assert.equal(chooseArrival([far, near], pack, NOW, { allowed: everyone, only: idOf(7) }), undefined); check.sample()
    assert.equal(chooseArrival([near, onFinal(28, { id: idOf(5), heightM: 1500 })], pack, NOW, { allowed: everyone, only: idOf(5) }), undefined); check.sample()
    assert.equal(chooseArrival([], pack, NOW, { allowed: everyone }), undefined); check.sample()
    // Past the threshold there is no approach left to film.
    assert.equal(takes(onFinal(1, { at: onCentreline(endNamed('30L'), -1.2 * NM) })), undefined); check.sample()
  })
})

acceptance('CAM-1', 'the four shots begin at 2.5 nm, 0.35 nm and the drawn touchdown, and end at 40 kt', { samples: 22 }, async (check) => {
  const stay: ArrivalStep = { do: 'stay' }, cut = (to: 'side' | 'threshold' | 'rollout'): ArrivalStep => ({ do: 'cut', to })
  const down = { onSurface: true, wheelHeightM: 0, trackingHeightM: 3 }
  await check.row('P-H02', () => {
    const steps: [what: string, got: ArrivalStep, want: ArrivalStep][] = [
      ['chase at 12 nm', nextArrivalStep(arriving('chase', 12)), stay],
      ['chase at 2.52 nm', nextArrivalStep(arriving('chase', 2.52)), stay],
      ['chase at 2.48 nm', nextArrivalStep(arriving('chase', 2.48)), cut('side')],
      ['side at 2.48 nm', nextArrivalStep(arriving('side', 2.48)), stay],
      ['side at 0.36 nm', nextArrivalStep(arriving('side', 0.36)), stay],
      ['side at 0.34 nm', nextArrivalStep(arriving('side', 0.34)), cut('threshold')],
      ['threshold at 0.34 nm', nextArrivalStep(arriving('threshold', 0.34)), stay],
      ['threshold, past the numbers and still in the air', nextArrivalStep(arriving('threshold', -0.2, { pose: { wheelHeightM: 1, trackingHeightM: 4 } })), stay],
      ['threshold, drawn on the ground', nextArrivalStep(arriving('threshold', -0.27, { pose: { ...down, groundSpeedKt: 130 } })), cut('rollout')],
      ['rollout at 42 kt', nextArrivalStep(arriving('rollout', -0.8, { pose: { ...down, groundSpeedKt: 42 } })), stay],
    ]
    for (const [what, got, want] of steps) { assert.deepEqual(got, want, what); check.sample() }
    // The drawn touchdown cuts, whatever the last report still says, and a report alone does not.
    const reportedDown = onFinal(0, { ground: true, role: 'ground', landedHere: true })
    assert.deepEqual(nextArrivalStep(arriving('threshold', -0.2, { flight: reportedDown, pose: { wheelHeightM: 2 } })), stay); check.sample()
    // At 38 kt it is over, and says whether a report showed the landing.
    for (const landedHere of [true, false]) {
      const flight = landedHere ? reportedDown : onFinal(0)
      assert.deepEqual(nextArrivalStep(arriving('rollout', -0.9, { flight, pose: { ...down, groundSpeedKt: 38 } })), { do: 'finish', touchdownReported: landedHere })
      check.sample()
    }
    // Slow in the air is not the end of a landing.
    assert.notEqual(nextArrivalStep(arriving('side', 1, { pose: { groundSpeedKt: 35 } })).do, 'finish'); check.sample()

    // It starts with the shot that fits.
    const first: [nm: number, onSurface: boolean, shot: string][] = [
      [9, false, 'chase'], [2.52, false, 'chase'], [2.48, false, 'side'], [0.36, false, 'side'], [0.34, false, 'threshold'], [-0.1, false, 'threshold'], [-0.3, true, 'rollout'], [0.1, true, 'rollout'],
    ]
    for (const [nm, onSurface, shot] of first) { assert.equal(firstArrivalShot(nm * NM, onSurface), shot, `${nm} nm, ${onSurface ? 'down' : 'flying'}`); check.sample() }
  })
})
