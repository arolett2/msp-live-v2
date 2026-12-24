// CAM-3 in Node: which departure Takeoff Cam takes, why it refuses one that was asked for, and when each shot begins.
// The numbers are the old app's (js/demo/takeoff.js rank, whyNot, findDeparture, tick) as PARITY.md repeats them.
import assert from 'node:assert/strict'
import { chooseDeparture, firstTakeoffShot, nextTakeoffStep, whyNotDeparture } from '@msp-live/viewer'
import type { TakeoffStep } from '@msp-live/viewer'
import type { Flight } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import { NOW, climbing, departing, idOf, onFinal, onRunway, pack } from '../fixtures/camera-rules.ts'
import { MIN, SEC } from '../fixtures/resolving.ts'

const everyone = () => true
const left = (agoS: number) => ({ phase: 'airborne' as const, liftoff: { notBefore: NOW - (agoS + 2) * SEC, notAfter: NOW - agoS * SEC, groundSpeedKt: 150 } })

acceptance('CAM-3', 'Takeoff Cam ranks what is on the runway and says why it cannot film another', { samples: 38 }, async (check) => {
  await check.row('P-H08', () => {
    // Best first. Each is given with every worse one, in both orders.
    const ranked: [what: string, flight: Flight, rank: number][] = [
      ['the start of a roll', onRunway({ phase: 'roll' }, { id: idOf(10), speedKt: 79 }), 0],
      ['lined up', onRunway({ phase: 'lineup' }, { id: idOf(11), speedKt: 0, end: '17' }), 1],
      ['well into the roll', onRunway({ phase: 'roll' }, { id: idOf(12), speedKt: 81, end: '30R' }), 2],
      ['just off the ground', climbing(left(19), 1.4, { id: idOf(13) }), 3],
      ['climbing out low, the roll not seen', climbing({ phase: 'climb' }, 2.5, { id: idOf(14), end: '30R' }), 4],
    ]
    ranked.forEach(([what, flight, rank], i) => {
      for (const flights of [ranked.slice(i), ranked.slice(i).reverse()]) {
        const got = chooseDeparture(flights.map(([, one]) => one), pack, NOW, { allowed: everyone })
        assert.deepEqual([got?.aircraftId, got?.rank], [flight.aircraftId, rank], what)
        check.sample()
      }
    })
    assert.equal(chooseDeparture([ranked[1]![1]], pack, NOW, { allowed: everyone })?.runway, '17'); check.sample()
    // Of two alike, the slower: it has more of its take-off ahead of it.
    const fast = onRunway({ phase: 'roll' }, { id: idOf(1), speedKt: 60 }), slow = onRunway({ phase: 'roll' }, { id: idOf(2), speedKt: 20, end: '17' })
    for (const order of [[fast, slow], [slow, fast]]) { assert.equal(chooseDeparture(order, pack, NOW, { allowed: everyone })?.aircraftId, idOf(2)); check.sample() }

    const refused: [what: string, flight: Flight, why: string | RegExp | undefined][] = [
      ['left the ground 21 s ago', climbing(left(21), 1.5), undefined],
      ['climbing 3.3 nm out', climbing({ phase: 'climb' }, 4.4), undefined], // from the airport's centre, 1.1 nm past that threshold
      ['heard 16 s ago', onRunway({ phase: 'lineup' }, { ageMs: 16_000 }), 'no recent position report'],
      ['stopped its take-off', onRunway({ phase: 'rejected', why: 'slowed from 90 to 40 kt on the runway' }), 'slowed from 90 to 40 kt on the runway'],
      ['taxiing along the runway', onRunway({ phase: 'none', why: 'taxiing along the runway' }, { speedKt: 15 }), 'taxiing along the runway'],
      ['far from any runway', onRunway({ phase: 'none', why: 'not on a runway' }, { alongM: -900 }), 'not on a runway'],
      ['an arrival', onFinal(4), /^not taking off from (?!.*\bMSP\b)/], // this rule is not told which airport it is (SPEC.md C-28)
    ]
    for (const [what, flight, why] of refused) {
      for (const only of [undefined, flight.aircraftId]) {
        assert.equal(chooseDeparture([flight], pack, NOW, { allowed: everyone, ...(only ? { only } : {}) }), undefined, what)
        check.sample()
      }
      if (why instanceof RegExp) { assert.match(whyNotDeparture(flight, NOW), why, what); check.sample() }
      else if (why !== undefined) { assert.equal(whyNotDeparture(flight, NOW), why, what); check.sample() }
    }
    assert.ok(chooseDeparture([onRunway({ phase: 'lineup' }, { ageMs: 14_000 })], pack, NOW, { allowed: everyone }), 'heard 14 s ago'); check.sample()
    assert.ok(chooseDeparture([climbing({ phase: 'climb' }, 3.8)], pack, NOW, { allowed: everyone }), 'climbing 2.7 nm out'); check.sample()
    assert.equal(whyNotDeparture(undefined, NOW), 'not in range'); check.sample()

    // The filters bind the automatic choice only.
    assert.equal(chooseDeparture([slow], pack, NOW, { allowed: () => false }), undefined); check.sample()
    assert.equal(chooseDeparture([slow, fast], pack, NOW, { allowed: ({ aircraftId }) => aircraftId !== idOf(2) })?.aircraftId, idOf(1)); check.sample()
    assert.equal(chooseDeparture([slow, fast], pack, NOW, { allowed: () => false, only: idOf(1) })?.aircraftId, idOf(1)); check.sample()
  })
})

acceptance('CAM-3', 'lineup, roll, rotation from 95 kt, climb, and the end at 330 m, 22 s or 3.5 nm', { samples: 22 }, async (check) => {
  const stay: TakeoffStep = { do: 'stay' }, cut = (to: 'roll' | 'rotation' | 'climb'): TakeoffStep => ({ do: 'cut', to })
  const lined = onRunway({ phase: 'lineup' }), roll = (speedKt: number) => onRunway({ phase: 'roll' }, { speedKt }), up = climbing(left(3), 1.3)
  const high = (m: number) => ({ wheelHeightM: m, trackingHeightM: m })
  await check.row('P-H09', () => {
    const climb = (sinceS: number, heightM: number, distanceNm: number) =>
      nextTakeoffStep(departing('climb', climbing(left(sinceS), 1.3), { climbAt: NOW - sinceS * SEC, distanceNm, pose: high(heightM) }))
    const steps: [what: string, got: TakeoffStep, want: TakeoffStep][] = [
      ['lined up', nextTakeoffStep(departing('lineup', lined)), stay],
      ['the roll begins', nextTakeoffStep(departing('lineup', roll(8))), cut('roll')],
      ['at 94 kt', nextTakeoffStep(departing('roll', roll(94))), stay],
      ['at 96 kt', nextTakeoffStep(departing('roll', roll(96))), cut('rotation')],
      ['off the ground before 95 kt was reported', nextTakeoffStep(departing('roll', up, { pose: high(1) })), cut('rotation')],
      ['rotation, wheels on the runway', nextTakeoffStep(departing('rotation', roll(140))), stay],
      ['rotation, 11 m up', nextTakeoffStep(departing('rotation', up, { pose: high(11) })), stay],
      ['rotation, 13 m up', nextTakeoffStep(departing('rotation', up, { pose: high(13) })), cut('climb')],
      ['climb, 10 s', climb(10, 200, 1.5), stay],
      ['climb, 325 m', climb(10, 325, 1.5), stay], ['climb, 335 m', climb(10, 335, 1.5), { do: 'finish' }],
      ['climb, 21 s', climb(21, 200, 1.5), stay], ['climb, 23 s', climb(23, 200, 1.5), { do: 'finish' }],
      ['climb, 3.45 nm', climb(10, 200, 3.45), stay], ['climb, 3.55 nm', climb(10, 200, 3.55), { do: 'finish' }],
    ]
    for (const [what, got, want] of steps) { assert.deepEqual(got, want, what); check.sample() }
    const first: [Flight, string | undefined][] = [
      [lined, 'lineup'], [roll(94), 'roll'], [roll(96), 'rotation'], [up, 'climb'], [climbing({ phase: 'climb' }, 2), 'climb'],
      [onRunway({ phase: 'none', why: 'crossing the runway' }), undefined], [onRunway({ phase: 'rejected' }), undefined],
    ]
    for (const [flight, shot] of first) { assert.equal(firstTakeoffShot(flight), shot, `${flight.takeoff?.phase} at ${flight.position.groundSpeedKt} kt`); check.sample() }
  })
  // A long wait before it rolled does not end a take-off that has begun.
  assert.deepEqual(nextTakeoffStep(departing('roll', roll(50), { startedAt: NOW - 5 * MIN })), stay)
})
