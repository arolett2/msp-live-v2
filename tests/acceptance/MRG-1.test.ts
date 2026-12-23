// MRG-1: a receiver that hears the air and a public feed that hears the ground make one picture.
import assert from 'node:assert/strict'
import type { AircraftId, Batch, Ms, PollSource } from '@msp-live/model'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, createTestApp, scenarioSource, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { flightOf, START, watch } from '../fixtures/merge.ts'

const metresBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
  Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180))

const run = async (check: Check, priority: string[]): Promise<void> => {
  const pack = testPack('testfield')
  const make = () => createScenario('two-sources', 7, pack, { startMs: START })
  const truth = make()

  const all = make().movements(START + 15 * 60_000)
  const landing = all.find((movement) => movement.direction === 'arrival')
  const liftOff = all.find((movement) => movement.direction === 'departure')
  assert.ok(landing && liftOff, 'the scenario must have a landing and a lift-off within 15 minutes')
  const landerUntil = landing.wheelsAt + 60_000
  // 150 s after lift-off it is far above the 1,500 ft at which the ground feed stops hearing it.
  const leaverUntil = liftOff.wheelsAt + 150_000

  // What each source last said, as the app got it.
  const last: Record<string, { at: Ms; batch: Batch }> = {}
  const heard = (receiver: string): PollSource => {
    const source = scenarioSource(make(), { receiver, id: receiver, intervalMs: 2000, idleIntervalMs: 2000 })
    return { ...source, poll: async (ctx) => {
      const batch = await source.poll(ctx)
      last[receiver] = { at: ctx.now(), batch }
      return batch
    } }
  }
  const app = await createTestApp({
    pack: 'testfield', startMs: START, sources: [heard('air'), heard('ground')],
    settings: { sources: { air: { partial: true } }, priority: { positions: priority } },
  })
  check.after(() => app.close())

  const newest = new Map<AircraftId, Ms>()
  const types = new Map<AircraftId, string>()
  const lastListed = new Map<AircraftId, Ms>()
  const landerFrom: string[] = []; const leaverFrom: string[] = []
  const note = (list: string[], source: string) => { if (list.at(-1) !== source) list.push(source) }

  await watch(app, Math.max(landerUntil, leaverUntil) - START, (now) => {
    const flights = app.flights()
    assert.equal(new Set(flights.map((flight) => flight.aircraftId)).size, flights.length, 'an aircraft is listed twice')

    // Everything a source lists now is there.
    for (const { batch } of Object.values(last)) {
      for (const row of batch.positions ?? []) {
        const old = (batch.providerNow ?? now) - row.observedAt > 50_000
        const far = metresBetween(row, pack.center) > pack.range.feedNm * 1.2 * 1852
        if (old || far) continue
        lastListed.set(row.aircraftId, now)
        assert.ok(flights.some((flight) => flight.aircraftId === row.aircraftId), `${row.aircraftId} is listed by a source but missing at ${now - START} ms`)
      }
    }

    const airframes = new Set<string>()
    for (const flight of flights) {
      const { position, aircraftId: id } = flight
      const where = `${id} at ${now - START} ms from ${position.source}`
      // 35 s without it and it is gone; 60 s more for a row its source repeats until it is too old.
      assert.ok(now - (lastListed.get(id) ?? 0) <= 95_000, `${where}: no source lists it any more`)
      assert.ok(position.observedAt >= (newest.get(id) ?? 0), `${where}: observedAt went back`)
      assert.ok(position.observedAt <= now, `${where}: observedAt is in the future`)
      newest.set(id, position.observedAt)

      // The time is the true one: 'air' is 4 s fast, 'ground' answers with what was true 2 s ago.
      const real = truth.truthFor(id, position.observedAt)
      assert.ok(real, `${where}: there is no such aircraft`)
      const off = metresBetween(position, real)
      assert.ok(off <= 100 + 1.5 * real.groundSpeedKt * 0.514444, `${where}: ${Math.round(off)} m from where it was at observedAt`)
      assert.ok(!airframes.has(real.agent), `${where}: a second flight for one aircraft`)
      airframes.add(real.agent)
      assert.equal(flight.held, false, `${where}: held though both sources work`)

      // 'ground' leaves the type out of every third row.
      const type = types.get(id)
      if (type !== undefined) assert.equal(flight.typeCode?.value, type, `${where}: its type was lost`)
      else if (flight.typeCode) types.set(id, flight.typeCode.value)
      check.sample()
    }

    const lander = flightOf(app, landing.aircraftId)
    if (now <= landerUntil) {
      if (landerFrom.length > 0) assert.ok(lander, `the landing aircraft vanished at ${now - START} ms`)
      if (lander) note(landerFrom, lander.position.source)
    }
    const leaver = flightOf(app, liftOff.aircraftId)
    if (now <= leaverUntil) {
      if (leaverFrom.length > 0) assert.ok(leaver, `the departing aircraft vanished at ${now - START} ms`)
      if (leaver) note(leaverFrom, leaver.position.source)
    }
    if (now === landerUntil) assert.equal(lander?.position.ground, 'ground', 'the landed aircraft is not on the ground')
  })

  // Handed over once, and never back and forth where both hear it.
  assert.deepEqual(landerFrom, ['air', 'ground'])
  assert.deepEqual(leaverFrom, ['ground', 'air'])
  assert.ok(types.has(landing.aircraftId), 'the landing aircraft never had a type')
}

acceptance('MRG-1', 'one aircraft throughout a landing heard by two sources, the receiver first', { samples: 1000, timeoutMs: 90_000 },
  (check) => run(check, ['air', 'ground']))
acceptance('MRG-1', 'the same with the public feed first', { samples: 1000, timeoutMs: 90_000 },
  (check) => run(check, ['ground', 'air']))
