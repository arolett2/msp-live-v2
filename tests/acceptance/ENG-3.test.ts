// ENG-3: a restart changes nothing. Two servers run the same made-up traffic side by side; one is restarted, the other
// never. Both poll at the same moments, because the restart takes no time on the virtual clock and falls on a poll.
import assert from 'node:assert/strict'
import { ENGINE_VERSION, aircraftIn, createEngine, seedEngine } from '@msp-live/engine'
import type { AircraftId, EngineCheckpoint, Flight, LivePicture, Ms, RecordedFrame } from '@msp-live/model'
import { createMemoryStorage } from '@msp-live/server'
import type { Storage } from '@msp-live/server'
import type { ScenarioName, Truth } from '@msp-live/source-kit'
import { acceptance, controlledSource, createTestApp, testPack } from '../harness/index.ts'
import { orbitReport, parkedReport } from '../fixtures/resolving.ts'
import type { Check, TestApp } from '../harness/index.ts'
import { JET, finalApproach, follow, inputOf, placeIn, rollout, statusOf, takeOff } from './support/engine-tracks.ts'
import type { Report } from './support/engine-tracks.ts'
import { START, appFor, newScenario } from './support/scenario-run.ts'

const POLL_MS = 2000, MIN = 60_000

// The first poll at which `is` has been true of some aircraft for 2 to 6 s, looked up in the scenario itself.
const momentOf = (name: ScenarioName, after: Ms, what: string, is: (truth: Truth) => boolean): Ms => {
  const scenario = newScenario(name, testPack('kmsp')), since = new Map<AircraftId, number>()
  for (let t = START; t < after + 20 * MIN; t += POLL_MS) for (const truth of scenario.truths(t)) {
    const polls = is(truth) ? (since.get(truth.aircraftId) ?? 0) + 1 : 0
    since.set(truth.aircraftId, polls)
    if (t >= after && polls === 2) return t
  }
  throw new Error(`${name} has no moment of ${what}`)
}
const rolling = (t: Truth): boolean => t.takeoff.value === 'roll' && t.groundSpeedKt > 60
const justUp = (t: Truth): boolean => t.takeoff.value === 'airborne' && t.liftedOffHere.value && t.heightFt < 1000
const shortFinal = (t: Truth): boolean => t.role.value === 'arriving' && t.heightFt > 100 && t.heightFt < 700
const rollingOut = (t: Truth): boolean => t.landedHere.value && t.onGround && t.groundSpeedKt > 40

const byId = (flights: Flight[]): Map<AircraftId, Flight> => new Map(flights.map((f) => [f.aircraftId, f]))
// What the engine decided, without the times at which it did.
const decided = ({ role, phase, goAround, liftedOffHere, landedHere, runway, takeoff }: Flight): string =>
  JSON.stringify([role.value, phase.value, goAround, liftedOffHere, landedHere, runway.state === 'known' ? runway.value : null, takeoff?.phase ?? 'none', takeoff?.runway ?? null])

interface Both { t: Ms; steady: Map<AircraftId, Flight>; restarted: Map<AircraftId, Flight>; lastRestart: Ms; apps: [TestApp, TestApp] }
// Runs both to `ends`, restarting the second at each of `at`; `compare` is called after every poll once there was one.
const sideBySide = async (check: Check, name: ScenarioName, at: Ms[], ends: Ms, storage: Storage, compare: (both: Both) => void): Promise<[TestApp, TestApp]> => {
  const steady = await appFor(name, 'kmsp')
  let other = await appFor(name, 'kmsp', { storage })
  check.after(() => steady.close()); check.after(() => other.close())
  let lastRestart = Infinity
  for (let t = START + POLL_MS; t <= ends; t += POLL_MS) {
    await steady.advance(POLL_MS); await other.advance(POLL_MS)
    assert.equal(other.clock.now(), t)
    if (lastRestart < t) compare({ t, steady: byId(steady.flights()), restarted: byId(other.flights()), lastRestart, apps: [steady, other] })
    if (at.includes(t)) { other = await other.restart(); lastRestart = t }
  }
  return [steady, other]
}
// Aircraft with a report since the restart. One that has left the sky is shown again only when it is heard.
const heardSince = (flights: Map<AircraftId, Flight>, t: Ms): Flight[] => [...flights.values()].filter((f) => f.position.observedAt > t)

const identical = (check: Check) => ({ t, steady, restarted, lastRestart }: Both): void => {
  const now = heardSince(steady, lastRestart), when = `${(t - lastRestart) / 1000} s after the restart`
  assert.deepEqual(heardSince(restarted, lastRestart).map((f) => f.aircraftId).sort(), now.map((f) => f.aircraftId).sort(), `who is there, ${when}`)
  for (const flight of now) assert.deepEqual(restarted.get(flight.aircraftId), flight, `${flight.aircraftId}, ${when}`)
  check.sample(now.length)
}
const sameMovements = ([steady, other]: [TestApp, TestApp]): void => {
  assert.ok(steady.history && other.history)
  assert.deepEqual(other.history.movements(), steady.history.movements(), 'the landings and lift-offs on record')
}

acceptance('ENG-3', 'busy traffic, restarted at five moments with its saved state: identical after the next report', { samples: 10_000, timeoutMs: 150_000 }, async (check) => {
  const at: Ms[] = []
  for (const [what, is] of [['a take-off roll', rolling], ['a rollout', rollingOut], ['a lift-off', justUp], ['a short final', shortFinal], ['another roll', rolling]] as const) {
    at.push(momentOf('rush', (at.at(-1) ?? START + MIN) + 1.5 * MIN, what, is))
  }
  assert.equal(new Set(at).size, 5)
  const apps = await sideBySide(check, 'rush', at, at.at(-1)! + 2 * MIN, createMemoryStorage(), (both) => {
    identical(check)(both)
    assert.deepEqual(both.apps[1].state().runwaysInUse, both.apps[0].state().runwaysInUse, 'the runways in use')
  })
  sameMovements(apps)
  assert.ok(apps[0].history!.movements().length >= 5)
})

// One restart in each case where a server that forgets would show it: what counts here happened before.
for (const [name, what, is] of [
  ['go-around', 'the climb of a go-around', (t: Truth) => t.goAround.value && t.heightFt > 900],
  ['early-airborne-flag', 'a roll whose flag has cleared', (t: Truth) => t.takeoff.value === 'roll' && t.groundSpeedKt > 110],
  ['rejected-takeoff', 'a roll', rolling],
  ['touch-and-go', 'the second flight', (t: Truth) => t.landedHere.value && !t.onGround],
  ['callsign-change', 'an approach after its first callsign', shortFinal],
  ['slow-flyer', 'a slow climb', (t: Truth) => !t.onGround && t.heightFt > 600],
] as [ScenarioName, string, (truth: Truth) => boolean][]) {
  acceptance('ENG-3', `restarted in ${what}: identical after the next report`, { samples: 10, timeoutMs: 60_000 }, async (check) => {
    const at = momentOf(name, START, what, is), ends = Math.max(newScenario(name, testPack('kmsp')).endsAt! - 2 * POLL_MS, at + 40_000)
    sameMovements(await sideBySide(check, name, [at], at + Math.ceil((ends - at) / POLL_MS) * POLL_MS, createMemoryStorage(), identical(check)))
  })
}

acceptance('ENG-3', 'restarted in a gap over the touchdown: the same partial clip, and still no landing', { samples: 10, timeoutMs: 60_000 }, async (check) => {
  const scenario = newScenario('gap-arrival', testPack('kmsp')), ends = scenario.endsAt!, [touchdown] = scenario.movements(ends)
  assert.ok(touchdown)
  const at = START + Math.floor((touchdown.wheelsAt - START) / POLL_MS) * POLL_MS
  const apps = await sideBySide(check, 'gap-arrival', [at], START + Math.floor((ends - START) / POLL_MS) * POLL_MS, createMemoryStorage(), identical(check))
  sameMovements(apps)
  assert.deepEqual(apps[1].history!.movements().map((m) => [m.direction, m.partial]), [['arrival', true]])
})

// Without the saved state: its file can be written and is never found again.
const forgetful = (storage: Storage): Storage => {
  const hidden = (name: string): boolean => name === 'engine-state.json'
  return { list: () => storage.list().filter(({ name }) => !hidden(name)), read: (name) => (hidden(name) ? undefined : storage.read(name)),
    write: (name, data) => storage.write(name, data), rename: (from, to) => storage.rename(from, to), remove: (name) => storage.remove(name) }
}

acceptance('ENG-3', 'the same five restarts with history only: at most 5% of reports differ', { samples: 10_000, timeoutMs: 150_000 }, async (check) => {
  const at: Ms[] = []
  for (const [what, is] of [['a take-off roll', rolling], ['a rollout', rollingOut], ['a lift-off', justUp], ['a short final', shortFinal], ['another roll', rolling]] as const) {
    at.push(momentOf('rush', (at.at(-1) ?? START + 3 * MIN) + 1.5 * MIN, what, is))
  }
  const examples: string[] = []
  let compared = 0, different = 0
  const [steady, other] = await sideBySide(check, 'rush', at, at.at(-1)! + 2 * MIN, forgetful(createMemoryStorage()), ({ steady, restarted, lastRestart }) => {
    for (const flight of heardSince(steady, lastRestart)) {
      const now = restarted.get(flight.aircraftId)
      assert.ok(now, `${flight.aircraftId} is gone after the restart`)
      compared++
      if (decided(now) !== decided(flight)) { different++; if (examples.length < 6) examples.push(`${decided(flight)} is ${decided(now)}`) }
    }
  })
  check.sample(compared)
  console.log(`history only: ${different} of ${compared} reports differ, ${((100 * different) / compared).toFixed(2)}%`)
  assert.ok(different / compared <= 0.05, `${different} of ${compared} reports differ, ${((100 * different) / compared).toFixed(1)}%:\n${examples.join('\n')}`)
  // Running through old frames makes no second record of anything, not even when a clip that was open is made longer.
  const ids = other.history!.movements().map((m) => m.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.length <= steady.history!.movements().length, `${ids.length} movements for ${steady.history!.movements().length}`)
})

acceptance('ENG-3', 'the engine goes on from its own saved text at any report', { samples: 100 }, (check) => {
  const pack = testPack('kmsp'), place = placeIn(pack), approach = finalApproach(place, '30L', START, { fromNm: 9, toNm: 0.1 }), down = approach.at(-1)!.t + 5000
  // A landing with a gap before it, a quiet stop, and a departure under the same id.
  const gap = approach.filter((r) => r.t < down - 40_000 || r.t > down - 15_000)
  const parked = Array.from({ length: 80 }, (_, i): Report => ({ t: down + 60_000 + i * 5000, lat: place.center.lat, lon: place.center.lon, ground: 'ground', kt: 0 }))
  for (const reports of [[...approach, ...rollout(place, '30L', down), ...parked, ...takeOff(place, '17', parked.at(-1)!.t + 5000).reports], [...gap, ...rollout(place, '30L', down)]]) {
    const steady = createEngine(pack)
    let other = createEngine(pack)
    const kept = [steady, other].map(() => new Map<string, unknown>())
    for (const report of reports) {
      const text = JSON.stringify(other.save())
      other = createEngine(pack, JSON.parse(text) as EngineCheckpoint)
      assert.equal(JSON.stringify(other.save()), text, 'saving what was just loaded gives the same text')
      steady.accept(inputOf(JET, report)); other.accept(inputOf(JET, report))
      assert.deepEqual(statusOf(other, JET.id), statusOf(steady, JET.id), `${(report.t - START) / 1000} s`)
      assert.deepEqual(other.runwaysInUse(report.t), steady.runwaysInUse(report.t))
      ;[steady, other].forEach((engine, i) => { for (const m of engine.takeMovements()) kept[i]!.set(m.id, m) })
      check.sample()
    }
    assert.ok(kept[0]!.size >= 1)
    assert.deepEqual([...kept[1]!], [...kept[0]!], 'movements')
  }
})

// A restart takes time. The state is used while it is under 10 minutes old.
acceptance('ENG-3', 'off for a while: what was known before is still known, unless the state is 10 minutes old', { samples: 2 }, async (check) => {
  for (const [offMs, known] of [[9 * MIN, true], [10 * MIN, false]] as const) {
    const storage = createMemoryStorage()
    const app = await appFor('rush', 'kmsp', { storage })
    await app.advance(3 * MIN)
    const inUse = app.state().runwaysInUse
    assert.ok(inUse.length > 0)
    await app.close()
    await app.advance(offMs)
    // Nothing but the files to go on, and the history hidden: only the saved state can tell which runways were in use.
    const again = await app.restart({ sources: [], storage: { ...storage, list: () => storage.list().filter(({ name }) => !name.startsWith('traffic-')) } })
    check.after(() => again.close())
    assert.deepEqual(again.state().runwaysInUse.map((r) => r.name), known ? inUse.map((r) => r.name) : [], `${offMs / MIN} minutes`)
    check.sample()
  }
})

// SPEC section 7: 30 s of good answers without it and an aircraft is removed, and 60 s later a wanted one is forgotten
// too. A restart in between changes nothing about that, so one that returns much later is as new as without a restart.
for (const memory of ['its saved state', 'history only'] as const) {
  acceptance('ENG-3', `an aircraft never heard again after a restart with ${memory} is forgotten, and starts anew when it returns`, { samples: 8 }, async (check) => {
    const pack = testPack('kmsp'), restartAt = START + 2 * MIN, returnAt = restartAt + 5 * MIN
    const STAYS = 'icao:a00001', PARKED = 'icao:a00002', FLYING = 'icao:a00003', WANTED = 'icao:a00004'
    const reports = (now: Ms) => {
      const there = (until: Ms): boolean => now < until || now >= returnAt
      return [orbitReport(STAYS, now, pack), ...(there(restartAt) ? [parkedReport(PARKED, now, pack), orbitReport(FLYING, now, pack)] : []),
        // Removed about 50 s before the restart, so that only the engine still knows it then.
        ...(there(restartAt - 80_000) ? [orbitReport(WANTED, now, pack)] : [])]
    }
    const storage = createMemoryStorage()
    const start = (storage: Storage) => createTestApp({ pack: 'kmsp', startMs: START, storage, sources: [controlledSource((now) => ({ positions: reports(now) }), { intervalMs: POLL_MS, idleIntervalMs: POLL_MS }).source] })
    const steady = await start(createMemoryStorage())
    let other = await start(memory === 'history only' ? forgetful(storage) : storage)
    check.after(() => steady.close()); check.after(() => other.close())
    const known = (): AircraftId[] => {
      const bytes = storage.read('engine-state.json')
      assert.ok(bytes, 'the state is saved')
      return aircraftIn((JSON.parse(Buffer.from(bytes).toString('utf8')) as { engine: EngineCheckpoint }).engine).sort()
    }
    for (let t = START; t < restartAt; t += 10_000) {
      for (const app of [steady, other]) {
        if (byId(app.flights()).has(WANTED)) assert.equal((await app.get(`/api/v1/flights/${WANTED}`)).status, 200)
        await app.advance(10_000)
      }
    }
    other = await other.restart()
    if (memory === 'its saved state') { assert.deepEqual(known(), [STAYS, PARKED, FLYING, WANTED], 'what was saved at the restart') }
    check.sample()

    await steady.advance(returnAt - restartAt - 10_000); await other.advance(returnAt - restartAt - 10_000)
    assert.deepEqual([...byId(other.flights()).keys()], [STAYS])
    assert.deepEqual(known(), [STAYS], 'what the engine still knows after 4 minutes of good answers without the others'); check.sample()

    await steady.advance(12_000); await other.advance(12_000)
    const [without, after] = [byId(steady.flights()), byId(other.flights())]
    for (const id of [PARKED, FLYING, WANTED] as const) {
      const flight = without.get(id)
      assert.ok(flight, `${id} is back`)
      assert.ok(flight.phase.asOf >= returnAt, `${id} starts anew without a restart`); check.sample()
      assert.deepEqual(after.get(id), flight, `${id} is back`); check.sample()
    }
  })
}

// The history has them already, from the live reports.
acceptance('ENG-3', 'recorded frames give no movement, not even a later end of one', { samples: 2 }, (check) => {
  const pack = testPack('kmsp'), place = placeIn(pack), approach = finalApproach(place, '30L', START, { fromNm: 6, toNm: 0.1 })
  const reports = [...approach, ...rollout(place, '30L', approach.at(-1)!.t + 5000)], recorder = createEngine(pack), engine = createEngine(pack)
  const frames = reports.map((report): RecordedFrame => {
    const { aircraftId, report: position } = inputOf(JET, report)
    recorder.accept(inputOf(JET, report))
    return { t: report.t, simulated: false, runwaysInUse: [], aircraft: [{ aircraftId, kind: 'jet', identity: {}, position, status: statusOf(recorder, aircraftId) }] }
  })
  assert.equal(recorder.takeMovements().length, 1)
  seedEngine(engine, frames)
  assert.equal(statusOf(engine, JET.id).landedHere, true, 'it went through them')
  assert.deepEqual(engine.takeMovements(), []); check.sample()
  const last = reports.at(-1)!
  follow(engine, JET, [{ ...last, t: last.t + 5000 }])
  assert.deepEqual(engine.takeMovements(), []); check.sample()
})

// js/seed.js, goneBefore: an aircraft last recorded on the ground that is missing from the frames of the next 2 minutes had
// gone. One in the air may only have been above or beyond what history keeps, so its rows count across the gap.
acceptance('ENG-3', 'seeding: missing for 2 minutes, one on the ground had gone, one in the air is remembered', { samples: 8 }, (check) => {
  const pack = testPack('kmsp'), place = placeIn(pack), STEP = 5000
  const approach = finalApproach(place, '30L', START, { fromNm: 12, toNm: 1 }) // 4 min 40 s
  const parked = approach.map(({ t }): Report => ({ t, ...place.move(place.center, 70, 600), ground: 'ground', kt: 0 }))
  // Frames every 5 s, but for `pause`. The aircraft is in those that `has` names; the rest are empty.
  const seeded = (reports: Report[], untilS: number, has: (s: number) => boolean, pause: (s: number) => boolean = () => false) => {
    const recorder = createEngine(pack), engine = createEngine(pack), frames: RecordedFrame[] = []
    for (let s = 0, i = 0; s <= untilS; s += STEP / 1000, i++) {
      if (pause(s)) continue
      const aircraft = []
      if (has(s)) {
        const { aircraftId, report: position } = inputOf(JET, reports[i]!)
        recorder.accept(inputOf(JET, reports[i]!))
        aircraft.push({ aircraftId, kind: 'jet' as const, identity: {}, position, status: statusOf(recorder, aircraftId) })
      }
      frames.push({ t: START + s * 1000, simulated: false, runwaysInUse: [], aircraft })
    }
    seedEngine(engine, frames)
    return engine.status(JET.id)
  }
  const early = (s: number): boolean => s <= 30, gap = (s: number): boolean => s <= 30 || s >= 200
  for (const [what, status, since] of [
    ['in the air, missing at the end', seeded(approach, 230, early), 0],
    ['in the air, back after 170 s', seeded(approach, 230, gap), 0],
    ['on the ground, missing for 110 s', seeded(parked, 140, early), 0],
    ['on the ground, back after 110 s', seeded(parked, 170, (s) => s <= 30 || s >= 140), 0],
    ['on the ground, missing for 200 s', seeded(parked, 230, early), undefined],
    ['on the ground, back after 170 s', seeded(parked, 230, gap), 200],
    // Nobody recorded for a while: that says nothing about it.
    ['on the ground, with no frames for 170 s', seeded(parked, 230, gap, (s) => s > 30 && s < 200), 0],
  ] as const) {
    assert.equal(status && (status.phase.asOf - START) / 1000, since, `${what}: known since`)
    check.sample()
  }
  assert.equal(seeded(approach, 230, early)?.role.value, 'arriving'); check.sample()
})

acceptance('ENG-3', 'a saved state of other rules or another airport is refused', { samples: 3 }, (check) => {
  const pack = testPack('kmsp'), engine = createEngine(pack)
  follow(engine, JET, finalApproach(placeIn(pack), '30L', START, { fromNm: 9, toNm: 7 }))
  const saved = JSON.parse(JSON.stringify(engine.save())) as EngineCheckpoint
  assert.deepEqual([saved.engineVersion, saved.packId], [ENGINE_VERSION, pack.id])
  assert.equal(statusOf(createEngine(pack, saved), JET.id).role.value, 'arriving'); check.sample()
  assert.throws(() => createEngine(pack, { ...saved, engineVersion: `${ENGINE_VERSION}x` })); check.sample()
  assert.throws(() => createEngine(testPack('testfield'), saved)); check.sample()
})

// C-22: the server decides once, so two tabs agree, whenever each was opened.
acceptance('ENG-3', 'two viewers, one opened later, always show the same statuses', { samples: 5000, step: 4, timeoutMs: 60_000 }, async (check) => {
  const app = await appFor('rush', 'kmsp')
  check.after(() => app.close())
  const first = app.viewer()
  await app.advance(3 * MIN)
  const second = app.viewer()
  const flights = (picture: LivePicture | undefined): Flight[] => { assert.ok(picture, 'no picture'); return [...picture.flights.values()].sort((a, b) => a.aircraftId.localeCompare(b.aircraftId)) }
  for (let i = 0; i < 60; i++) {
    await app.advance(1000)
    const one = flights(first.picture())
    assert.deepEqual(flights(second.picture()), one, `${i + 1} s after the second was opened`)
    check.sample(one.length)
  }
})
