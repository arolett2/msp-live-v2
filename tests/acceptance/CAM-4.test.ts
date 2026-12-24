// CAM-4 in Node: how a departure ends when nothing more is heard of it, or it does not go. Old js/demo/takeoff.js tick.
import assert from 'node:assert/strict'
import { nextTakeoffStep } from '@msp-live/viewer'
import type { TakeoffShot, TakeoffStep } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { NOW, climbing, departing, onRunway } from '../fixtures/camera-rules.ts'
import { SEC } from '../fixtures/resolving.ts'

const end = (reason: 'lost' | 'rejected' | 'abandoned' | 'holding'): TakeoffStep => ({ do: 'end', reason })

acceptance('CAM-4', 'lost after 20 s in every shot, rejected, abandoned, or holding over four minutes', { samples: 21 }, async (check) => {
  await check.row('P-H10', () => {
    // No shot waits longer than another, and what the page draws in the meantime does not matter.
    for (const shot of ['lineup', 'roll', 'rotation', 'climb'] as TakeoffShot[]) {
      const heard = (ageMs: number) => shot === 'climb'
        ? climbing({ phase: 'airborne', liftoff: { notBefore: NOW - ageMs - 2000, notAfter: NOW - ageMs, groundSpeedKt: 150 } }, 1.3, { ageMs })
        : onRunway({ phase: shot === 'lineup' ? 'lineup' : 'roll' }, { ageMs, speedKt: { lineup: 0, roll: 60, rotation: 120 }[shot] })
      const at = (ageMs: number) => nextTakeoffStep(departing(shot, heard(ageMs), { ...(shot === 'climb' ? { climbAt: NOW - 5 * SEC } : {}), pose: { ageS: ageMs / SEC } }))
      assert.deepEqual(at(19_500), { do: 'stay' }, `${shot}: 19.5 s`)
      assert.deepEqual(at(20_500), end('lost'), `${shot}: 20.5 s`)
      assert.deepEqual(nextTakeoffStep(departing(shot, undefined)), end('lost'), `${shot}: the server has dropped it`)
      check.sample(3)
    }
    const rejected = onRunway({ phase: 'rejected', why: 'slowed from 90 to 40 kt on the runway' }, { speedKt: 40 }), turnedOff = onRunway({ phase: 'none', why: 'left the runway without taking off' }, { speedKt: 12 })
    for (const shot of ['roll', 'rotation'] as TakeoffShot[]) { assert.deepEqual(nextTakeoffStep(departing(shot, rejected)), end('rejected')); check.sample() }
    for (const [shot, rollSeen] of [['lineup', false], ['roll', true]] as const) { assert.deepEqual(nextTakeoffStep(departing(shot, turnedOff, { rollSeen })), end('abandoned')); check.sample() }
    // After 20 s without a report the server takes its word back, a moment before the page has counted to 20: still lost, never "abandoned".
    const silent = { phase: 'none', why: 'no report for 20 s' } as const
    assert.deepEqual(nextTakeoffStep(departing('roll', onRunway(silent, { ageMs: 20_300 }))), end('lost')); check.sample()
    assert.notDeepEqual(nextTakeoffStep(departing('roll', onRunway(silent, { ageMs: 19_700 }))), end('abandoned')); check.sample()
    // Four minutes from the camera's own start, while it stands there.
    const waits = (s: number, startedAgoS = s) => nextTakeoffStep(departing('lineup', onRunway({ phase: 'lineup' }), { rollSeen: false, startedAt: NOW - startedAgoS * SEC }))
    assert.deepEqual(waits(238), { do: 'stay' }); check.sample()
    assert.deepEqual(waits(242), end('holding')); check.sample()
    // It rolls at last: that is a take-off, not a hold.
    assert.deepEqual(nextTakeoffStep(departing('lineup', onRunway({ phase: 'roll' }, { speedKt: 9 }), { rollSeen: false, startedAt: NOW - 242 * SEC })), { do: 'cut', to: 'roll' }); check.sample()
  })
})
