// ENG-4: the same scenarios at an airport that does not exist: 4,310 ft high, south of the equator, runway names of its
// own. A number or a name of MSP left in a rule shows here.
import assert from 'node:assert/strict'
import { createClassifier, createEngine } from '@msp-live/engine'
import { acceptance, testPack } from '../harness/index.ts'
import { JET, NM, follow, placeIn } from './support/engine-tracks.ts'
import type { Report } from './support/engine-tracks.ts'
import { LEAST, SINGLE_CASES, runCase, timeoutOf } from './support/scenario-run.ts'

for (const name of SINGLE_CASES) {
  acceptance('ENG-4', `${name}: the truth at every report after 15 s, at testfield`, { samples: LEAST[name], timeoutMs: timeoutOf(name) }, async (check) => {
    const ends = new Set(testPack('testfield').runwayEnds.map((end) => end.name))
    const movements = await runCase(check, name, 'testfield', ({ flights }) => {
      for (const { runway, takeoff } of flights) {
        if (runway.state === 'known') assert.ok(ends.has(runway.value.name), `runway ${runway.value.name}`)
        if (takeoff?.runway) assert.ok(ends.has(takeoff.runway), `runway ${takeoff.runway}`)
      }
      if (name === 'nearby-field') for (const flight of flights) assert.ok(!['arriving', 'departing'].includes(flight.role.value), `${flight.aircraftId} is ${flight.role.value}`)
    })
    if (name === 'round-trip') assert.equal(new Set(movements.map((m) => m.id)).size, 2)
  })
}

// The scenarios fly well inside the limits. Here a height is just inside and just outside, so that the airport's own
// elevation, and not another's, must be under it.
const FT = 0.3048
acceptance('ENG-4', 'heights are counted from this field, whichever altitude is reported', { samples: 8 }, (check) => {
  for (const packId of ['testfield', 'kmsp'] as const) {
    const pack = testPack(packId), place = placeIn(pack), runway = pack.simulator.defaultRunway
    // A runway is in use by an arrival lined up with it below 4,500 ft.
    const inUse = (heightFt: number, altitude: (heightFt: number) => Pick<Report, 'altFt' | 'geomFt'>): string[] => {
      const engine = createEngine(pack), t0 = Date.parse('2026-01-15T18:00:00Z')
      follow(engine, JET, [0, 5, 10].map((s): Report => ({ t: t0 + s * 1000, ...place.onRunway(runway, -(10.5 - s * 0.045) * NM), ground: 'air', ...altitude(heightFt - s * 2), kt: 170, track: place.end(runway).trueBearingDeg, fpm: -700 })))
      return engine.runwaysInUse(t0 + 10_000).map((r) => r.name)
    }
    const baro = (h: number) => ({ altFt: pack.elevationMslFt + h }), geometric = (h: number) => ({ geomFt: pack.ellipsoidHeightM / FT + h })
    for (const altitude of [baro, geometric]) {
      assert.deepEqual(inUse(4490, altitude), [runway], `${packId}: 4,490 ft`)
      assert.deepEqual(inUse(4550, altitude), [], `${packId}: 4,550 ft`)
      check.sample(2)
    }
  }
})

acceptance('ENG-4', 'a nearby field has its own elevation', { samples: 1 }, (check) => {
  const pack = testPack('testfield'), classifier = createClassifier(pack), place = placeIn(pack)
  for (const other of pack.nearbyFields) {
    // In its circuit, closer than 3 nm and less than 2,000 ft above it: descending toward us from its far side is one of
    // ours only outside that. The answers must change exactly there, wherever our own arrivals fly that low.
    const x = (other.lon - pack.center.lon) * Math.cos((pack.center.lat * Math.PI) / 180), y = other.lat - pack.center.lat
    const outward = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360, nm = Math.hypot(x, y) * 60 + 2.9
    const role = (aboveFt: number) => classifier.step(classifier.start(), { t: 1, onGround: false, ...place.out(other, outward, 2.9), altFt: other.elevationFt + aboveFt, trackDeg: (outward + 180) % 360, groundSpeedKt: 230, verticalRateFpm: -600 }).role
    const { arrMin, arrMax } = pack.classifier.bands, height = (aboveFt: number) => other.elevationFt + aboveFt - pack.elevationMslFt
    const ours = (aboveFt: number) => height(aboveFt) > arrMin.baseFt + arrMin.ftPerNm * nm && height(aboveFt) < arrMax.baseFt + arrMax.ftPerNm * nm
    if (!ours(1950) || !ours(2050)) continue
    assert.deepEqual([role(1950), role(2050)], ['passing', 'arriving'], other.id)
    check.sample()
  }
})
