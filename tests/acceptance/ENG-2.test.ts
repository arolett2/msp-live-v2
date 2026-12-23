// ENG-2: every single-case scenario through the whole server at MSP, compared with what the made-up aircraft really did.
import assert from 'node:assert/strict'
import { climbSeen, createClassifier } from '@msp-live/engine'
import type { ClassifierSample } from '@msp-live/engine'
import type { Role } from '@msp-live/model'
import { acceptance, testPack } from '../harness/index.ts'
import { placeIn } from './support/engine-tracks.ts'
import { LEAST, SINGLE_CASES, runCase, timeoutOf } from './support/scenario-run.ts'

for (const name of SINGLE_CASES) {
  acceptance('ENG-2', `${name}: role, phase, runway, take-off and movements are the truth at every report after 15 s`, { samples: LEAST[name], timeoutMs: timeoutOf(name) }, async (check) => {
    const movements = await runCase(check, name, 'kmsp')
    if (name === 'round-trip') assert.equal(new Set(movements.map((m) => m.id)).size, 2)
  })
}

acceptance('ENG-2', 'traffic of nearby fields is never counted as ours', { samples: 500, timeoutMs: 40_000 }, async (check) => {
  const pack = testPack('kmsp'), place = placeIn(pack), seen = new Map<string, Set<Role>>()
  await check.row('P-B02', async () => {
    await runCase(check, 'nearby-field', 'kmsp', ({ flights, app }) => {
      for (const flight of flights) seen.set(flight.aircraftId, (seen.get(flight.aircraftId) ?? new Set()).add(flight.role.value))
      const { counts } = app.state()
      assert.deepEqual([counts.arriving, counts.departing], [0, 0], 'counted as ours')
    })
    // One landing and one taking off at each field, first report to last.
    assert.equal(seen.size, 2 * pack.nearbyFields.length)
    for (const [id, roles] of seen) assert.ok(!roles.has('arriving') && !roles.has('departing'), `${id}: ${[...roles].join(' ')}`)

    // The numbers of the circuit: closer than 3 nm to the field and less than 2,000 ft above it (js/classify.js,
    // atOtherField). From the far side, descending slowly toward MSP, it is one of ours just outside either.
    const stp = pack.nearbyFields.find((field) => field.id === 'STP')
    assert.ok(stp)
    const role = (nm: number, aboveFt: number): Role | undefined => {
      const at = place.out(stp, 45, nm), track = 236
      const sample: ClassifierSample = { t: 1, onGround: false, ...at, altFt: stp.elevationFt + aboveFt, trackDeg: track, groundSpeedKt: 230, verticalRateFpm: -600 }
      const classifier = createClassifier(pack)
      return classifier.step(classifier.start(), sample).role
    }
    assert.deepEqual([role(2.9, 1950), role(2.9, 2050), role(3.1, 1950)], ['passing', 'arriving', 'arriving'])
  })
})

acceptance('ENG-2', 'a cleared ground flag during the roll is not flying; the climb is', { samples: 100, timeoutMs: 40_000 }, async (check) => {
  await check.row('P-B05', async () => {
    let cleared = 0
    const [movement] = await runCase(check, 'early-airborne-flag', 'kmsp', ({ flights, truthOf }) => {
      for (const flight of flights) {
        const truth = truthOf(flight)
        if (flight.position.ground !== 'air' || !truth?.onGround) continue
        // The flag says airborne and the wheels are on the runway.
        cleared++
        assert.deepEqual([flight.phase.value, flight.role.value, flight.takeoff?.phase, flight.liftedOffHere && flight.takeoff?.liftoff !== undefined], ['takeoff-roll', 'departing', 'roll', false])
      }
    })
    assert.ok(cleared >= 4, `the flag was clear on the runway at ${cleared} looks`)
    assert.equal(movement?.direction, 'departure')
    // 60 ft above the height it had on the runway, or 500 fpm (js/takeoffrule.js, climbSeen).
    assert.deepEqual([climbSeen(975, 1034, 499), climbSeen(975, 1035, 0), climbSeen(975, 975, 500), climbSeen(undefined, 5000, 499)], [false, true, true, false])
  })
})
