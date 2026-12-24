// CAM-6 in Node: what each beat of the Tour shows, from what is really there. Old js/demo/director.js and tour.js.
import assert from 'node:assert/strict'
import { BEATS, chooseBeat } from '@msp-live/viewer'
import type { TourScene } from '@msp-live/viewer'
import type { Flight } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import type { Made } from '../fixtures/camera-rules.ts'
import { NOW, climbing, flight, history, idOf, movement, onFinal, onRunway, scene, stand } from '../fixtures/camera-rules.ts'
import { MIN, SEC } from '../fixtures/resolving.ts'

const taxiing = (id: number, eastM: number, speedKt: number, more: Partial<Made> = {}) => flight({ id: idOf(id), at: stand(eastM), ground: true, speedKt, trackDeg: 30, ...more })
const parked = (id: number, eastM: number, more: Partial<Made> = {}) => flight({ id: idOf(id), at: stand(eastM), ground: true, ...more })
const out = (id: number, heightM: number, nm = 3, more: Partial<Made> = {}) => climbing({ phase: 'climb' }, nm, { id: idOf(id), heightM, ...more })
const branch = (name: 'hero' | 'surface' | 'runway' | 'timelapse', flights: Flight[], more: Parameters<typeof scene>[1] = {}) => {
  const beat = chooseBeat(name, scene(flights, more))
  assert.equal(beat.name, name)
  return [beat.branch, ...('subject' in beat ? [beat.subject] : [])]
}

acceptance('CAM-6', 'seven beats; the hero is an arrival, a departure, a recorded arrival, a taxiing aircraft or the terminal', { samples: 27 }, async (check) => {
  assert.deepEqual(BEATS.map(({ name }) => name), ['establishing', 'airspace', 'hero', 'surface', 'runway', 'timelapse', 'return']); check.sample()
  const seconds = BEATS.reduce((sum, beat) => sum + beat.seconds, 0)
  assert.ok(seconds >= 110 && seconds <= 130, `about two minutes: ${seconds} s`); check.sample()
  const nothing = scene([])
  assert.deepEqual([chooseBeat('establishing', nothing).branch, chooseBeat('airspace', nothing).branch, chooseBeat('return', nothing).branch], ['orbit', 'pull-back', 'first-view']); check.sample()

  await check.row('P-H15', () => {
    const last = movement('arrival', NOW - 40 * MIN), recorded = { history: history({ lastPlayableArrival: last }) }
    const arrival = onFinal(6, { id: idOf(1) }), departure = out(2, 800), taxi = taxiing(3, 0, 15), still = parked(4, 200)
    const chain: [flights: Flight[], more: Partial<TourScene>, want: unknown[]][] = [
      [[still, taxi, departure, arrival], recorded, ['arrival', idOf(1)]],
      [[still, taxi, departure], recorded, ['departure', idOf(2)]],
      [[still, taxi], recorded, ['recorded-arrival', last.aircraftId]],
      [[still, taxi], {}, ['taxiing', idOf(3)]],
      [[still], {}, ['terminal']],
      [[], {}, ['terminal']],
      [[], recorded, ['recorded-arrival', last.aircraftId]],
      [[], { traffic: undefined }, ['terminal']], // before the first message
    ]
    for (const [flights, more, want] of chain) { assert.deepEqual(branch('hero', flights, more), want); check.sample() }

    // 100 s before the recorded landing, and the page is told whether that history is made up.
    for (const simulated of [false, true]) {
      const beat = chooseBeat('hero', scene([], { history: history({ lastPlayableArrival: { ...last, simulated } }) }))
      assert.deepEqual(beat, { name: 'hero', branch: 'recorded-arrival', subject: last.aircraftId, at: last.t - 100 * SEC, simulated })
      check.sample()
    }
    // Over three hours old is not used.
    for (const [ago, want] of [[179, 'recorded-arrival'], [181, 'terminal']] as const) {
      assert.equal(branch('hero', [], { history: history({ from: NOW - 300 * MIN, lastPlayableArrival: movement('arrival', NOW - ago * MIN) }) })[0], want); check.sample()
    }
    const limits: [what: string, flight: Flight, want: string][] = [
      ['an arrival at 14.5 nm', onFinal(14.5, { heightM: 1300 }), 'arrival'], ['an arrival at 15.5 nm', onFinal(15.5, { heightM: 1300 }), 'terminal'],
      ['an arrival heard 16 s ago', onFinal(6, { ageMs: 16_000 }), 'terminal'],
      ['a departure 1,200 m up', out(1, 1200), 'departure'], ['a departure above 5,000 ft', out(1, 1500), 'terminal'], // the field is at 841 ft: 5,000 ft is 1,268 m above it
      ['a departure 17 nm out', out(1, 1200, 17), 'terminal'], ['a departure in level flight', out(1, 800, 3, { climbMs: 0 }), 'terminal'],
      ['one taxiing at 2 kt', taxiing(1, 0, 2), 'terminal'], ['one rolling at 45 kt', taxiing(1, 0, 45), 'terminal'],
      ['a vehicle', taxiing(1, 0, 15, { kind: 'vehicle' }), 'terminal'], ['one on a runway', onRunway({ phase: 'none' }, { speedKt: 15, alongM: 900 }), 'terminal'],
    ]
    for (const [what, one, want] of limits) { assert.equal(branch('hero', [one])[0], want, what); check.sample() }
    // The lowest departure is the best picture.
    assert.deepEqual(branch('hero', [out(5, 1100), out(6, 400), out(7, 900)]), ['departure', idOf(6)]); check.sample()
  })
})

acceptance('CAM-6', 'the surface shot takes one that moves, else one that stands clear of its neighbours', { samples: 11 }, async (check) => {
  await check.row('P-H16', () => {
    // Two A320s 20 m apart would be drawn through each other; the one alone is taken, wherever it is in the list.
    const crowded = [parked(1, 0), parked(2, 20)], alone = parked(3, 250)
    for (const order of [[...crowded, alone], [alone, ...crowded]]) { assert.deepEqual(branch('surface', order), ['parked', idOf(3)]); check.sample() }
    // How close is too close follows from their sizes: half of both. A 747 (71 m) needs more room than an A320 (38 m).
    const big = [parked(4, 0, { type: 'B744' }), parked(5, 60, { type: 'B744' })]
    assert.deepEqual(branch('surface', [...big, alone]), ['parked', idOf(3)]); check.sample()
    // At 60 m two A320s are clear of each other: one of them, nearer the middle of the field, will do.
    assert.equal(branch('surface', [parked(6, 0), parked(7, 60)])[0], 'parked'); check.sample()
    // With no other choice an overlapping one is still a real aircraft.
    assert.equal(branch('surface', crowded)[0], 'parked'); check.sample()
    // A vehicle beside it does not matter, and is never the subject.
    const van = flight({ id: idOf(8), at: stand(255), ground: true, kind: 'vehicle' })
    assert.deepEqual(branch('surface', [...crowded, alone, van]), ['parked', idOf(3)]); check.sample()
    assert.deepEqual(branch('surface', [van]), ['empty']); check.sample()
    assert.deepEqual(branch('surface', []), ['empty']); check.sample()
    assert.deepEqual(branch('surface', [onFinal(3), parked(9, 12_000)]), ['empty'], 'on another field'); check.sample()
    // One that moves comes first; of those, a normal taxi speed nearest 15 kt.
    assert.deepEqual(branch('surface', [alone, taxiing(10, 100, 34), taxiing(11, 400, 16), taxiing(12, -200, 6)]), ['moving', idOf(11)]); check.sample()
    assert.deepEqual(branch('surface', [alone, taxiing(10, 100, 34)]), ['moving', idOf(10)]); check.sample()
  })
})

acceptance('CAM-6', 'the runway beat and the time-lapse use what is known, and orbit when it is not enough', { samples: 14 }, async (check) => {
  const runway = (inUse: string[]) => { const beat = chooseBeat('runway', scene([], { inUse })); return [beat.branch, 'runway' in beat ? beat.runway : undefined] }
  for (const [inUse, want] of [[['30L', '30R'], ['in-use', '30L']], [['04', '30L'], ['in-use', '30L']], [['12R', '17'], ['in-use', '12R']], [['17'], ['in-use', '17']], [[], ['default', '30L']]] as [string[], string[]][]) {
    assert.deepEqual(runway(inUse), want); check.sample()
  }
  await check.row('P-H17', () => {
    const lapse = (more: Parameters<typeof history>[0] | undefined) => chooseBeat('timelapse', scene([], { history: more && history(more) }))
    const orbit = { name: 'timelapse', branch: 'orbit' }, to = NOW - 10 * SEC
    // The last hour in 19.5 s of the beat: 185x.
    const hour = lapse({ from: NOW - 5 * 60 * MIN, to })
    assert.deepEqual(hour, { name: 'timelapse', branch: 'last-hour', from: to - 60 * MIN, to, rate: 185, simulated: false }); check.sample()
    // What there is, when that is less: 21 min at 65x. The rate is never under 60.
    assert.deepEqual(lapse({ from: to - 21 * MIN, to }), { name: 'timelapse', branch: 'last-hour', from: to - 21 * MIN, to, rate: 65, simulated: false }); check.sample()
    assert.deepEqual(lapse({ from: to - 19 * MIN, to }), orbit); check.sample()
    assert.deepEqual(lapse(undefined), orbit); check.sample()
    const { from: _, to: __, ...empty } = history({ frames: 0 })
    assert.deepEqual(chooseBeat('timelapse', scene([], { history: empty })), orbit); check.sample()
    // A recording that stopped long ago is not "the last hour".
    assert.equal(lapse({ from: NOW - 260 * MIN, to: NOW - 179 * MIN }).branch, 'last-hour'); check.sample()
    assert.deepEqual(lapse({ from: NOW - 260 * MIN, to: NOW - 181 * MIN }), orbit); check.sample()
    // Made-up history is said to be made up.
    const made = lapse({ from: NOW - 5 * 60 * MIN, to, simulatedFrames: 2000, frames: 2000 })
    assert.equal(made.branch === 'last-hour' && made.simulated, true); check.sample()
  })
  check.sample()
})
