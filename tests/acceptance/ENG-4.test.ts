// ENG-4: the same scenarios at an airport that does not exist: 4,310 ft high, south of the equator, runway names of its
// own. A number or a name of MSP left in a rule shows here.
import assert from 'node:assert/strict'
import { acceptance, testPack } from '../harness/index.ts'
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
