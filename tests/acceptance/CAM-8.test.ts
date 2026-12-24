// CAM-8 in Node: no runway, a gap that cannot be coasted through, one that is too long, and what is offered when there
// is nobody to film. Old js/demo/chase.js arrivalCam, replayLastArrival; js/demo/takeoff.js takeoffCam; SPEC.md C-03.
import assert from 'node:assert/strict'
import { arrivalOffers, arrivalReplayStart, chooseArrival, nextArrivalStep, takeoffOffers, takeoffReplayStart } from '@msp-live/viewer'
import type { Offer } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { NOW, arriving, idOf, movement, onFinal, pack } from '../fixtures/camera-rules.ts'
import { MIN, SEC } from '../fixtures/resolving.ts'

acceptance('CAM-8', 'an arrival with no known runway is not filmed, also when it is asked for', { samples: 4 }, (check) => {
  // Where it is and where it heads would fit 30L. The server does not say so, and the camera must not guess.
  const unknown = onFinal(6, { id: idOf(1), runway: undefined }), known = onFinal(9, { id: idOf(2) })
  const choose = (...[flights, only]: [Parameters<typeof chooseArrival>[0], string?]) => chooseArrival(flights, pack, NOW, { allowed: () => true, ...(only ? { only: only as never } : {}) })?.aircraftId
  assert.equal(choose([unknown]), undefined); check.sample()
  assert.equal(choose([unknown], idOf(1)), undefined); check.sample()
  assert.equal(choose([unknown, known]), idOf(2)); check.sample()
  assert.equal(choose([known, unknown], idOf(2)), idOf(2)); check.sample()
})

acceptance('CAM-8', 'lost after 20 s without a coast, and after 45 s with one', { samples: 11 }, async (check) => {
  await check.row('P-H05', () => {
    for (const shot of ['chase', 'side', 'threshold'] as const) {
      const nm = { chase: 5, side: 1, threshold: 0.2 }[shot]
      const at = (s: number) => nextArrivalStep(arriving(shot, nm, { reportAgeMs: s * SEC, pose: { ageS: s } }))
      assert.deepEqual(at(19.5), { do: 'stay' }, `${shot}: 19.5 s`)
      assert.deepEqual(at(20.5), { do: 'lose' }, `${shot}: 20.5 s`)
      assert.deepEqual(nextArrivalStep(arriving(shot, nm, { flight: undefined, reportAgeMs: 31 * SEC, pose: { ageS: 31 } })), { do: 'lose' }, `${shot}: dropped`)
      check.sample(3)
    }
  })
  const estimate = { sinceMs: 44 * SEC, runway: '30L', onSurface: false, altMslFt: 1500 }
  assert.deepEqual(nextArrivalStep(arriving('side', 1, { reportAgeMs: 44 * SEC, pose: { ageS: 44, estimate } })), { do: 'stay' }); check.sample()
  assert.deepEqual(nextArrivalStep(arriving('side', 1, { reportAgeMs: 46 * SEC, pose: { ageS: 46, coastEnded: true } })), { do: 'lose' }); check.sample()
})

const ids = (offers: Offer[]) => offers.map(({ id }) => id)
acceptance('CAM-8', 'the offers, their order, and where a recorded landing or take-off is opened', { samples: 21 }, async (check) => {
  const isSaid = (offers: Offer[]) => {
    for (const { id, label, note } of offers) {
      assert.ok(label.trim() && note.trim(), `${id} has a name and a note`)
      if (id === 'simulated') assert.match(`${label} ${note}`, /simulated/i)
    }
    check.sample()
  }
  // Recorded at 11:20 at the airport.
  const landed = movement('arrival', NOW - 40 * MIN), left = movement('departure', NOW - 40 * MIN, { callsign: 'EDV808', aliases: ['EDV808'], runway: '17' })
  await check.row('P-H07', () => {
    const offers = arrivalOffers(landed, NOW, pack)
    assert.deepEqual(ids(offers), ['last-recorded', 'simulated', 'watch']); check.sample()
    isSaid(offers)
    const last = `${offers[0]!.label} ${offers[0]!.note}`
    for (const says of [/11:20/, /DAL909/, /30L/]) { assert.match(last, says); check.sample() }
    assert.doesNotMatch(last, /simulated/i); check.sample()
    // Made-up history says that it is.
    assert.match(Object.values(arrivalOffers({ ...landed, simulated: true }, NOW, pack)[0]!).join(' '), /simulated/i); check.sample()
    assert.deepEqual(ids(arrivalOffers(movement('arrival', NOW - 179 * MIN), NOW, pack)), ['last-recorded', 'simulated', 'watch']); check.sample()
    assert.deepEqual(ids(arrivalOffers(movement('arrival', NOW - 181 * MIN), NOW, pack)), ['simulated', 'watch']); check.sample()
    assert.deepEqual(ids(arrivalOffers(undefined, NOW, pack)), ['simulated', 'watch']); check.sample()
    // 300 s before the landing; when it was not seen for so long, 5 s after it first was.
    assert.equal(arrivalReplayStart(landed), landed.t - 300 * SEC); check.sample()
    assert.equal(arrivalReplayStart(movement('arrival', NOW, { since: NOW - 120 * SEC })), NOW - 115 * SEC); check.sample()
  })
  await check.row('P-H12', () => {
    const offers = takeoffOffers(left, NOW, pack)
    assert.deepEqual(ids(offers), ['watch', 'last-recorded', 'simulated']); check.sample()
    isSaid(offers)
    const last = `${offers[1]!.label} ${offers[1]!.note}`
    for (const says of [/11:20/, /EDV808/]) { assert.match(last, says); check.sample() }
    assert.deepEqual(ids(takeoffOffers(movement('departure', NOW - 179 * MIN), NOW, pack)), ['watch', 'last-recorded', 'simulated']); check.sample()
    assert.deepEqual(ids(takeoffOffers(movement('departure', NOW - 181 * MIN), NOW, pack)), ['watch', 'simulated']); check.sample()
    assert.deepEqual(ids(takeoffOffers(undefined, NOW, pack)), ['watch', 'simulated']); check.sample()
    assert.equal(takeoffReplayStart(left), left.t - 70 * SEC); check.sample()
    assert.equal(takeoffReplayStart(movement('departure', NOW, { since: NOW - 40 * SEC })), NOW - 35 * SEC); check.sample()
  })
})
