// ENG-7: C-02. An aircraft that was on the ground is flying from the second report in a row that says airborne and at
// least 500 ft above the field, however slow it is. The old app waited for 80 kt.
import assert from 'node:assert/strict'
import { createEngine } from '@msp-live/engine'
import { acceptance, testPack } from '../harness/index.ts'
import { follow, placeIn, statusOf } from './support/engine-tracks.ts'
import type { Report, Who } from './support/engine-tracks.ts'
import { LEAST, runCase, timeoutOf } from './support/scenario-run.ts'
import type { PackId } from './support/scenario-run.ts'

const TRAINER: Who = { id: 'icao:f00007', callsign: 'TST7', typeCode: 'C172', category: 'A1' }
const T0 = Date.parse('2026-01-15T18:00:00Z')

for (const packId of ['kmsp', 'testfield'] as PackId[]) {
  acceptance('ENG-7', `slow-flyer at ${packId}: flying by its second report at 500 ft`, { samples: LEAST['slow-flyer'], timeoutMs: timeoutOf('slow-flyer') }, async (check) => {
    const { elevationMslFt } = testPack(packId), run = new Map<string, { reports: number; last: number }>()
    let flying = 0, slowest = Infinity
    await runCase(check, 'slow-flyer', packId, ({ flights }) => {
      for (const { aircraftId, position, role } of flights) {
        const mine = run.get(aircraftId) ?? { reports: 0, last: 0 }
        if (position.observedAt === mine.last) continue
        const high = position.ground === 'air' && position.altBaroFt !== undefined && position.altBaroFt - elevationMslFt >= 500
        run.set(aircraftId, { reports: high ? mine.reports + 1 : 0, last: position.observedAt })
        if (!high || mine.reports < 1) continue
        flying++
        slowest = Math.min(slowest, position.groundSpeedKt ?? Infinity)
        assert.ok(role.value !== 'ground' && role.value !== 'vehicle', `report ${mine.reports + 1} at 500 ft or more: ${role.value}`)
      }
    })
    assert.ok(flying >= 10 && slowest < 75, `${flying} such reports, the slowest at ${slowest} kt`)
  })

  acceptance('ENG-7', `exactly two reports in a row, exactly 500 ft, at ${packId}`, { samples: 12 }, (check) => {
    const pack = testPack(packId), place = placeIn(pack), [end] = pack.runwayEnds
    const on: Report = { t: T0, ...place.onRunway(end!.name, 600, 250), ground: 'ground', kt: 12, track: end!.trueBearingDeg }
    const up = (heightFt: number | undefined, kt = 62, side: Report['ground'] = 'air'): Omit<Report, 't'> =>
      ({ ...place.onRunway(end!.name, 1800, 250), ground: side, kt, track: end!.trueBearingDeg, fpm: 0, ...(heightFt === undefined ? {} : { altFt: pack.elevationMslFt + heightFt }) })
    // The role after each report, ground reports first.
    const roles = (...reports: Omit<Report, 't'>[]): string => {
      const engine = createEngine(pack), said: string[] = []
      follow(engine, TRAINER, [on, { ...on, t: T0 + 5000 }, ...reports.map((r, i) => ({ ...r, t: T0 + 10_000 + i * 5000 }))], (status, _, i) => { if (i > 1) said.push(status.role.value === 'ground' ? 'ground' : 'flying') })
      assert.deepEqual(engine.takeMovements(), [], 'at under 70 kt nothing confirms a lift-off')
      return said.join(' ')
    }
    const is = (got: string, want: string, why: string): void => { assert.equal(got, want, why); check.sample() }
    is(roles(up(500), up(500)), 'ground flying', 'the second report at 500 ft')
    is(roles(up(499), up(499), up(499), up(499)), 'ground ground ground ground', '499 ft is not enough')
    is(roles(up(499), up(500), up(500)), 'ground ground flying', 'the first counts from 500 ft')
    is(roles(up(520), up(480), up(520), up(520)), 'ground ground ground flying', 'they must follow each other')
    is(roles(up(700), { ...on, kt: 12 }, up(700), up(700)), 'ground ground ground flying', 'a report on the ground between them starts it again')
    is(roles(up(700, 5), up(700, 5)), 'ground flying', 'however slow')
    is(roles(up(undefined), up(undefined), up(undefined)), 'ground ground ground', 'an unknown height proves nothing')
    // 80 kt is still enough on its own, at any height, as before.
    is(roles(up(100, 90), up(100, 90)), 'ground flying', 'two reports over 80 kt')
    is(roles(up(100, 80), up(100, 80)), 'ground ground', 'exactly 80 kt is not over it')
    // Only a report that says airborne counts.
    is(roles(up(900, 62, 'unknown'), up(900, 62, 'unknown'), up(900, 62, 'unknown')), 'ground ground ground', 'reports that do not say')

    // Taxiing, with one odd height: on the ground throughout, and no word of a flight.
    const engine = createEngine(pack), taxi = Array.from({ length: 20 }, (_, i): Report => {
      const at = { t: T0 + i * 5000, ...place.onRunway(end!.name, 600 + i * 38, 250), kt: 15, track: end!.trueBearingDeg }
      return i === 9 ? { ...at, ground: 'air', altFt: pack.elevationMslFt + 1400 } : { ...at, ground: 'ground' }
    })
    follow(engine, TRAINER, taxi, (status, _, i) => {
      assert.equal(status.role.value, 'ground', `report ${i}`)
      assert.ok(status.phase.value === 'taxiing' || (i === 9 && status.phase.value === 'uncertain'), `report ${i}: ${status.phase.value}`)
    })
    check.sample()
    assert.equal(statusOf(engine, TRAINER.id).liftedOffHere, false)
    assert.deepEqual(engine.takeMovements(), [])
    check.sample()
  })
}
