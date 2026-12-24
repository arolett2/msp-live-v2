import assert from 'node:assert/strict'
import { test } from 'node:test'
import { angleBetweenDeg, createField, KT_MS, latLon, runwayOffset } from '@msp-live/model'
import type { AirportPack, Ms, PositionReport, SourceContext } from '@msp-live/model'
import { loadPack } from '@msp-live/server'
import { SCENARIOS } from '@msp-live/source-kit'
import type { Scenario, ScenarioName, Truth } from '@msp-live/source-kit'
import { createAirfield } from '../airfield.ts'
import simulator, { createScenario } from '../index.ts'

const START = Date.parse('2026-01-15T18:00:00Z')
const packs = ['kmsp', 'testfield'].map((id) => loadPack(new URL(`../../../airports/${id}`, import.meta.url).pathname))
const make = (name: ScenarioName, pack: AirportPack, seed = 7): Scenario => createScenario(name, seed, pack, { startMs: START })
const FOR_EVER = ['rush', 'thin', 'empty', 'arrival', 'departure', 'churn']
const s = (seconds: number): Ms => START + seconds * 1000

// Every truth of a run, one list for each half second.
const play = (scenario: Scenario, untilS = 900): Truth[][] => {
  const all: Truth[][] = []
  for (let t = START; t <= (scenario.endsAt ?? s(untilS)); t += 500) all.push(scenario.truths(t))
  return all
}
const only = (name: ScenarioName, pack: AirportPack): Truth[] => {
  const story = play(make(name, pack)).map((now) => now[0]).filter((truth) => truth !== undefined)
  assert.ok(story.length > 100, `${name} at ${pack.id} has a story`)
  return story
}
// Each value once for every time it began.
const runs = <T>(values: T[]): T[] => values.filter((value, i) => i === 0 || value !== values[i - 1])
const reportsOf = (scenario: Scenario, receiver?: string): PositionReport[] => {
  const all = new Map<Ms, PositionReport>()
  for (let t = START; t <= scenario.endsAt!; t += 500) for (const report of scenario.batch(t, receiver).positions!) all.set(report.observedAt, report)
  return [...all.values()]
}

for (const pack of packs) {
  test(`${pack.id}: a landing flares and touches about 500 m past the threshold`, () => {
    const story = only('arrival', pack), first = story.findIndex((truth) => truth.onGround)
    const end = pack.runwayEnds.find(({ name }) => name === pack.simulator.defaultRunway)!
    const { alongM } = runwayOffset(createField(pack.center), end, story[first]!)
    assert.ok(alongM >= 500 && alongM < 545, `${alongM} m`)
    const rates = story.slice(first - 8, first).map((truth) => truth.verticalRateFpm)
    assert.ok(rates.every((rate, i) => rate < 0 && (i === 0 || rate >= rates[i - 1]!)), `slower and slower: ${rates}`)
    assert.ok(rates.at(-1)! > -250, `${rates.at(-1)} ft/min at the end`)
  })
  const on = (name: string, body: () => void) => test(`${pack.id}: ${name}`, body)
  const { defaultRunway } = pack.simulator, field = createField(pack.center)

  on('equal arguments give equal worlds, however often each is asked', () => {
    for (const name of SCENARIOS) {
      const a = make(name, pack), b = make(name, pack)
      for (let t = START; t < s(90); t += 500) { a.truths(t); for (const { id } of a.receivers) a.batch(t, id) }
      for (const { id } of a.receivers) assert.deepEqual(a.batch(s(90), id), b.batch(s(90), id), name)
      assert.deepEqual(a.truths(s(60)), b.truths(s(60)), name)
      assert.deepEqual(a.movements(s(90)), b.movements(s(90)), name)
      assert.equal(a.endsAt, b.endsAt)
      assert.equal(a.endsAt === undefined, FOR_EVER.includes(name), `${name} says whether it ends`)
    }
    assert.notDeepEqual(make('rush', pack, 1).batch(START), make('rush', pack, 2).batch(START))
    // How often they report does not change what they do.
    const slow = createScenario('departure', 7, pack, { startMs: START, reportEveryMs: 5000 })
    assert.deepEqual(slow.truths(s(100)), make('departure', pack).truths(s(100)))
    assert.equal(slow.batch(s(103.5)).positions![0]!.observedAt, s(100))
  })

  on('everything moves as fast as it says, and nothing jumps', () => {
    let compared = 0
    for (const name of SCENARIOS) {
      let before = new Map<string, Truth>()
      const scenario = make(name, pack)
      for (let t = START; t <= (name === 'round-trip' ? s(900) : scenario.endsAt ?? s(400)); t += 500) {
        const now = new Map(scenario.truths(t).map((truth) => [truth.agent, truth]))
        for (const [agent, b] of now) {
          const a = before.get(agent)
          if (!a) continue
          compared++
          const movedM = Math.hypot(field.toXY(b).x - field.toXY(a).x, field.toXY(b).y - field.toXY(a).y)
          const fastestM = Math.max(a.groundSpeedKt, b.groundSpeedKt) * KT_MS * 0.5
          assert.ok(movedM <= fastestM + 0.01, `${name} ${agent} moved ${movedM} m at ${(t - START) / 1000} s, no more than ${fastestM} expected`)
          // On the ground a height is 0, also at a nearby field higher or lower than this one.
          if (name !== 'nearby-field' || a.onGround === b.onGround) assert.ok(Math.abs(b.heightFt - a.heightFt) <= 25, `${name} ${agent} height at ${(t - START) / 1000} s`)
          if (!b.onGround) assert.ok(angleBetweenDeg(a.trackDeg, b.trackDeg) <= 2, `${name} ${agent} turned at ${(t - START) / 1000} s`)
        }
        before = now
      }
    }
    assert.ok(compared > 100_000)
  })

  on('no single case rests near a limit of the rules', () => {
    for (const name of SCENARIOS.filter((n) => !['rush', 'thin', 'churn', 'empty'].includes(n))) {
      const rests = new Map<string, { value: number; steps: number }>()
      for (const now of play(make(name, pack), 400)) for (const truth of now) {
        for (const [what, value, limits] of [['speed', truth.groundSpeedKt, [3, 30, 80]], ['rate', Math.abs(truth.verticalRateFpm), [300]]] as const) {
          const key = truth.agent + what, last = rests.get(key), steps = last && Math.abs(last.value - value) < 0.01 ? last.steps + 1 : 0
          rests.set(key, { value, steps })
          if (steps > 4) for (const limit of limits) assert.ok(Math.abs(value - limit) >= 0.15 * limit, `${name}: ${what} rests at ${value}`)
        }
      }
    }
  })

  on('reports say what is true, unless the scenario is about a fault', () => {
    for (const name of SCENARIOS) {
      const scenario = make(name, pack), odd = name === 'early-airborne-flag' || name === 'late-ground-flag'
      for (let t = START; t < s(300); t += 1000) for (const { id } of scenario.receivers) {
        const batch = scenario.batch(t, id)
        for (const report of batch.positions!) {
          const truth = scenario.truthFor(report.aircraftId, scenario.trueTime(report.observedAt, id))
          assert.ok(truth, `${name} ${report.aircraftId}`)
          assert.ok(report.observedAt <= batch.providerNow!)
          assert.ok(Math.abs(report.lat - truth.lat) < 1e-6 && Math.abs(report.lon - truth.lon) < 1e-6)
          assert.equal(report.callsign, truth.callsign)
          if (!odd) assert.equal(report.ground, truth.onGround ? 'ground' : 'air')
          assert.equal(report.altBaroFt === undefined, report.ground === 'ground')
          if (!truth.onGround) assert.ok(Math.abs(report.altBaroFt! - pack.elevationMslFt - truth.heightFt) <= 0.5)
        }
      }
    }
  })

  on('rush, thin, empty and churn have the old numbers of aircraft', () => {
    const count = (list: Truth[], role: string) => list.filter((truth) => truth.role.value === role).length
    const rush = make('rush', pack), start = rush.truths(START), later = rush.truths(s(1800))
    if (pack.simulator.taxiPaths.length === 0) assert.ok(start.length >= 155 && start.length <= 175, `${start.length} at the start`)
    assert.ok(start.length > 100)
    for (const now of [start, later]) {
      assert.equal(count(now, 'vehicle'), 6)
      assert.equal(count(now, 'passing'), 33)
      assert.equal(now.filter((truth) => truth.kind === 'heli').length, 1)
      assert.ok(Math.abs(count(now, 'arriving') - 10) <= 2, `${count(now, 'arriving')} arriving`)
    }
    const vehicles = rush.batch(s(1800), rush.receivers[0]!.id).positions!.filter(({ category }) => category === 'C1' || category === 'C2')
    assert.ok(vehicles.some(({ category }) => category === 'C1') && vehicles.some(({ category }) => category === 'C2'), 'emergency and service vehicles')
    const moved = rush.movements(s(1800))
    for (const runway of pack.simulator.arrivalRunways) { // one every 2.8 nm at 140 to 170 kt
      const landings = moved.filter((m) => m.direction === 'arrival' && m.runway === runway).length
      assert.ok(landings >= 23 && landings <= 36, `${landings} landings on ${runway}`)
    }
    assert.ok(Math.abs(moved.filter((m) => m.direction === 'departure').length - 45) <= 3)
    const thin = make('thin', pack).truths(START).length
    assert.ok(thin >= 18 && thin <= 24, `${thin} in thin`)
    assert.deepEqual(make('empty', pack).batch(s(60)), { providerNow: s(60), positions: [] })
    const churn = make('churn', pack), first = churn.batch(s(1.5)).positions!, next = churn.batch(s(2)).positions!
    assert.equal(first.length, 40); assert.equal(next.length, 40)
    const old = new Set(first.map((r) => r.aircraftId))
    assert.ok(next.every((r) => !old.has(r.aircraftId)), 'all are new after 2 s')
  })

  on('arrival and departure repeat with a new aircraft', () => {
    const arrival = play(make('arrival', pack), 800).flat()
    assert.deepEqual(runs(arrival.slice(0, 700).map((truth) => truth.role.value)), ['arriving', 'ground', 'arriving'])
    assert.deepEqual(runs(arrival.map((truth) => truth.agent)).length, 3)
    assert.ok(arrival.every((truth) => truth.runway.value === defaultRunway))
    const first = arrival[0]!, end = pack.runwayEnds.find((e) => e.name === defaultRunway)!
    assert.ok(Math.abs(runwayOffset(field, end, first).alongM + 12 * 1852) < 1)
    const departure = play(make('departure', pack), 400).flat()
    assert.deepEqual(runs(departure.map((truth) => truth.takeoff.value)), ['lineup', 'roll', 'airborne', 'none'])
    assert.equal(departure.find((truth) => truth.takeoff.value === 'roll')!.t, s(28.5))
    assert.deepEqual(runs(departure.map((truth) => truth.role.value)), ['ground', 'departing'])
    assert.deepEqual(runs(departure.map((truth) => truth.phase.value)), ['on-runway', 'takeoff-roll', 'climbing'])
    assert.deepEqual(runs(departure.map((truth) => truth.runway.value)), [defaultRunway, 'any'])
  })

  on('go-around: down to 100 ft, up, once round and one landing, arriving throughout', () => {
    const scenario = make('go-around', pack), story = play(scenario).map(([truth]) => truth!)
    assert.deepEqual(runs(story.map((truth) => truth.role.value)), ['arriving', 'ground'])
    assert.deepEqual(runs(story.map((truth) => truth.goAround.value)), [false, true, false])
    assert.ok(story.every((truth) => truth.runway.value === defaultRunway))
    const flagged = story.findIndex((truth) => truth.goAround.value), lowest = Math.min(...story.slice(0, flagged).map((truth) => truth.heightFt))
    assert.ok(lowest > 85 && lowest < 115, `${lowest} ft`)
    assert.ok(story[flagged]!.heightFt >= lowest + 800 && story[flagged]!.heightFt < lowest + 820)
    assert.deepEqual(scenario.movements(scenario.endsAt!).map(({ direction, runway, record }) => ({ direction, runway, record })), [{ direction: 'arrival', runway: defaultRunway, record: 'movement' }])
  })

  on('rejected take-off: 90 kt, brakes, off the runway, no movement', () => {
    const scenario = make('rejected-takeoff', pack), story = play(scenario).map(([truth]) => truth!)
    assert.deepEqual(runs(story.map((truth) => truth.takeoff.value)), ['lineup', 'roll', 'rejected', 'none'])
    assert.deepEqual(runs(story.map((truth) => truth.role.value)), ['ground', 'departing', 'ground'])
    assert.deepEqual(runs(story.map((truth) => truth.phase.value)), ['on-runway', 'takeoff-roll', 'on-runway', 'taxiing', 'stopped'])
    assert.deepEqual(runs(story.map((truth) => truth.runway.value)), [defaultRunway, 'none'])
    assert.ok(Math.abs(Math.max(...story.map((truth) => truth.groundSpeedKt)) - 90) < 0.01)
    const slow = story.find((truth) => truth.takeoff.value === 'none')!
    assert.ok(slow.groundSpeedKt < 30 && slow.groundSpeedKt > 27)
    // The take-off rule reads slow and aligned on the first 40% of a runway as lined up.
    const runway = pack.runwayEnds.find((e) => e.name === defaultRunway)!
    assert.ok(runwayOffset(field, runway, slow).alongM > 0.46 * runway.lengthM)
    assert.deepEqual(scenario.movements(scenario.endsAt!), [])
  })

  on('overflight, vehicle and crossing are never ours to count', () => {
    const over = play(make('overflight', pack))
    assert.deepEqual([...new Set(over.flat().map((truth) => Math.round(truth.heightFt)))].sort((a, b) => a - b), [9000, 16000, 37000])
    assert.ok(over.flat().every((truth) => truth.role.value === 'passing' && truth.phase.value === 'level' && truth.runway.value === 'none'))
    assert.ok(Math.min(...over.flat().filter((truth) => truth.heightFt < 10_000).map((truth) => field.nmFromCenter(truth))) < 0.2, 'over the field')

    const vehicle = only('vehicle', pack), runway = pack.runwayEnds.find((e) => e.name === defaultRunway)!
    assert.ok(vehicle.every((truth) => truth.role.value === 'vehicle' && truth.phase.value === 'vehicle' && truth.runway.value === 'any' && truth.takeoff.value === 'none'))
    const beside = vehicle.map((truth) => runwayOffset(field, runway, truth).acrossM)
    assert.ok(beside.filter((m) => m < 1).length > 100 && beside.filter((m) => m > 70).length > 100, 'on the runway and off it')

    const crossing = only('runway-crossing', pack)
    assert.deepEqual(runs(crossing.map((truth) => truth.phase.value)), ['stopped', 'taxiing', 'stopped'])
    assert.ok(crossing.every((truth) => truth.role.value === 'ground' && truth.takeoff.value === 'none' && truth.runway.value === 'none'))
    const angle = angleBetweenDeg(crossing[0]!.trackDeg, runway.trueBearingDeg)
    assert.ok(angle >= 60 && angle <= 120)
    const across = crossing.map((truth) => runwayOffset(field, runway, truth)).filter(({ acrossM }) => acrossM < 5)
    assert.ok(across.length > 0 && across.every(({ alongM }) => alongM > 0 && alongM < runway.lengthM), 'over the runway itself')
    for (const name of ['overflight', 'vehicle', 'runway-crossing'] as const) assert.deepEqual(make(name, pack).movements(s(2000)), [])
  })

  on('touch-and-go: 6 s on the runway, a landing and a lift-off', () => {
    const scenario = make('touch-and-go', pack), story = play(scenario).map(([truth]) => truth).filter((truth) => truth !== undefined)
    assert.deepEqual(runs(story.map((truth) => truth.role.value)), ['arriving', 'ground', 'airborne'])
    assert.ok(story.every((truth) => truth.takeoff.value === 'none'))
    const [down, up] = scenario.movements(scenario.endsAt!)
    assert.deepEqual([down!.direction, up!.direction, up!.wheelsAt - down!.wheelsAt], ['arrival', 'departure', 6000])
    assert.ok(story.at(-1)!.landedHere.value && story.at(-1)!.liftedOffHere.value)
  })

  on('nearby fields: one landing and one leaving at each, none of them ours', () => {
    const scenario = make('nearby-field', pack), all = play(scenario)
    assert.equal(all[0]!.length, 2 * pack.nearbyFields.length)
    for (const truth of all.flat()) {
      assert.equal(truth.role.value, truth.onGround ? 'ground' : 'passing')
      assert.ok(truth.runway.value === 'none' && truth.takeoff.value === 'none' && !truth.landedHere.value && !truth.liftedOffHere.value)
    }
    const agents = new Map<string, boolean[]>()
    for (const truth of all.flat()) agents.set(truth.agent, [...runs([...(agents.get(truth.agent) ?? []), truth.onGround])])
    assert.deepEqual([...agents.values()].map(String).sort(), [...Array(pack.nearbyFields.length).fill('false,true'), ...Array(pack.nearbyFields.length).fill('true,false')])
    const last = all.at(-1)!.filter((truth) => truth.onGround)
    for (const place of pack.nearbyFields) assert.ok(last.some((truth) => field.nmBetween(truth, place) < 1), `one stands at ${place.id}`)
    assert.deepEqual(scenario.movements(scenario.endsAt!), [])
  })

  on('early and late ground flags', () => {
    const early = make('early-airborne-flag', pack), [left] = make('early-airborne-flag', pack).movements(s(300)), rolling = reportsOf(make('early-airborne-flag', pack)).filter((r) => r.observedAt < left!.wheelsAt)
    const cleared = rolling.filter((r) => r.ground === 'air')
    assert.ok(Math.abs(left!.wheelsAt - cleared[0]!.observedAt - 12_000) <= 1000)
    assert.ok(Math.abs(cleared[0]!.groundSpeedKt! - 100) < 5)
    assert.ok(cleared.every((r) => r.altBaroFt === pack.elevationMslFt && r.baroRateFpm === 0))
    assert.ok(cleared.every((r) => early.truthFor(r.aircraftId, r.observedAt)?.takeoff.value === 'roll'))

    const late = make('late-ground-flag', pack), landed = make('late-ground-flag', pack).movements(s(400))[0]!.wheelsAt
    let judged = 0
    for (let t = landed - 5000; t < landed + 20_000; t += 500) {
      const [report] = late.batch(t).positions!, truth = late.truthFor(report!.aircraftId, report!.observedAt)!
      assert.equal(truth.onGround, report!.observedAt >= landed)
      const wrong = truth.onGround && report!.observedAt < landed + 8000
      assert.equal(report!.ground, wrong || !truth.onGround ? 'air' : 'ground')
      assert.deepEqual(truth.phase.also, wrong ? ['climbing', 'descending', 'level'] : undefined)
      if (wrong) judged++
    }
    assert.equal(judged, 16)
  })

  on('callsign-change: none, a wrong one, the right one, one landing', () => {
    const scenario = make('callsign-change', pack), story = only('callsign-change', pack), callsigns = runs(story.map((truth) => truth.callsign))
    assert.equal(callsigns.length, 3)
    assert.equal(callsigns[0], undefined)
    assert.notEqual(callsigns[1], callsigns[2])
    assert.equal(new Set(story.map((truth) => truth.aircraftId)).size, 1)
    assert.deepEqual(scenario.movements(scenario.endsAt!).map((m) => m.callsign), [callsigns[2]])
  })

  on('round-trip: gone for 150 min, back with the same callsign', () => {
    const scenario = make('round-trip', pack), moves = scenario.movements(scenario.endsAt!)
    assert.deepEqual(moves.map((m) => m.direction), ['departure', 'arrival'])
    assert.deepEqual([moves[0]!.aircraftId, moves[0]!.callsign, moves[0]!.agent], [moves[1]!.aircraftId, moves[1]!.callsign, moves[1]!.agent])
    const there = play(make('round-trip', pack)).map((now) => now.length)
    assert.deepEqual(runs(there), [1, 0, 1])
    assert.equal(there.filter((n) => n === 0).length, 150 * 120)
    const back = play(make('round-trip', pack)).at(-1)![0]!
    assert.ok(back.landedHere.value && !back.liftedOffHere.value)
  })

  on('slow-flyer: 65 kt, plain from 500 ft', () => {
    const scenario = make('slow-flyer', pack), flying = play(scenario).map(([truth]) => truth).filter((truth) => truth !== undefined && !truth.onGround) as Truth[]
    assert.ok(flying.every((truth) => Math.abs(truth.groundSpeedKt - 65) < 0.01 && truth.role.value === 'airborne' && truth.kind === 'light'))
    const low = flying.filter((truth) => truth.heightFt < 500), plain = flying.filter((truth) => truth.role.also === undefined)
    assert.ok(low.length > 50 && low.every((truth) => truth.role.also?.join() === 'ground,departing' && truth.phase.also?.join() === 'uncertain'))
    assert.ok(plain[0]!.heightFt >= 500 && plain[0]!.heightFt < 600)
    assert.deepEqual(scenario.movements(scenario.endsAt!).map((m) => m.record), ['nothing'])
    assert.ok(field.nmFromCenter(flying.at(-1)!) > 6)
  })

  on('gaps: 30 s without a report around the wheels', () => {
    for (const [name, beforeS, afterS] of [['gap-arrival', 15, 15], ['gap-departure', 10, 20]] as const) {
      const [moved] = make(name, pack).movements(s(600)), times = reportsOf(make(name, pack)).map((r) => r.observedAt)
      const last = times.filter((t) => t < moved!.wheelsAt).at(-1)!, next = times.find((t) => t > moved!.wheelsAt)!
      assert.equal(moved!.record, 'partial')
      assert.ok(moved!.wheelsAt - last >= beforeS * 1000 && moved!.wheelsAt - last < beforeS * 1000 + 1000, name)
      assert.ok(next - moved!.wheelsAt >= afterS * 1000 && next - moved!.wheelsAt < afterS * 1000 + 1000, name)
    }
  })

  on('two receivers: what each hears, its clock, its delay and its missing types', () => {
    const scenario = make('two-sources', pack), truth = make('two-sources', pack)
    assert.deepEqual(scenario.receivers, [{ id: 'air', partial: true }, { id: 'ground', partial: false }])
    assert.equal(scenario.truths(START).length, 8)
    let both = 0, rows = 0, typeless = 0
    for (let t = START; t < s(500); t += 1000) {
      const air = scenario.batch(t, 'air'), ground = scenario.batch(t, 'ground')
      assert.equal(air.providerNow, t + 4000); assert.equal(ground.providerNow, t)
      const fresh = (list: PositionReport[], receiver: string, at: Ms) => list.filter((r) => at - scenario.trueTime(r.observedAt, receiver) < 1000)
      const inAir = fresh(air.positions!, 'air', t), near = fresh(ground.positions!, 'ground', t - 2000)
      for (const r of inAir) assert.ok(truth.truthFor(r.aircraftId, t)!.heightFt > 290 && r.typeCode)
      for (const r of near) { assert.ok(truth.truthFor(r.aircraftId, t - 2000)!.heightFt <= 1500); rows++; if (!r.typeCode) typeless++ }
      both += inAir.filter((r) => near.some((n) => n.aircraftId === r.aircraftId)).length
      assert.ok(ground.positions!.every((r) => r.observedAt <= t - 2000))
    }
    assert.ok(both > 400, `${both} heard by both`)
    assert.ok(Math.abs(typeless / rows - 1 / 3) < 0.03, `${typeless} of ${rows} without a type`)
    assert.throws(() => scenario.batch(s(600), 'main'), /no receiver "main"/)
  })

  on('time goes one way for reports, and 120 s back for truths', () => {
    const scenario = make('thin', pack)
    scenario.batch(s(300))
    assert.throws(() => scenario.batch(s(299)), RangeError)
    assert.throws(() => scenario.batch(START - 1), RangeError)
    assert.deepEqual(scenario.truths(s(180)), make('thin', pack).truths(s(180)))
    assert.throws(() => scenario.truths(s(179)), RangeError)
    // Asked for truths first, it still answers for earlier reports.
    const ahead = make('thin', pack)
    ahead.truths(s(100))
    assert.deepEqual(ahead.batch(s(50)), make('thin', pack).batch(s(50)))
  })
}

test('a pack without usable taxiways still has every scenario', () => {
  const [pack] = packs, bare: AirportPack = { ...pack!, simulator: { ...pack!.simulator, taxiPaths: [] }, geometry: { ...pack!.geometry, taxiways: [], gates: [], terminals: [] } }
  for (const name of SCENARIOS) assert.ok(make(name, bare).truths(s(30)).length > 0 || name === 'empty', name)
  assert.ok(latLon(bare.runwayEnds[0]!.threshold))
})

test('the plugin starts its scenario at the first poll and keeps it for its config object', async () => {
  let now = START
  const context = (config: SourceContext['config']): SourceContext =>
    ({ config, pack: packs[1]!, now: () => now, signal: new AbortController().signal, log: () => {}, fetch: () => Promise.reject(new Error('no request expected')) })
  const one = context({ scenario: 'arrival', seed: 7 }), two = context({ scenario: 'arrival', seed: 7 })
  const first = await simulator.poll(one)
  assert.deepEqual(first, make('arrival', packs[1]!).batch(START))
  now += 10_000
  assert.deepEqual(await simulator.poll(one), make('arrival', packs[1]!).batch(now))
  assert.deepEqual((await simulator.poll(two)).positions, first.positions!.map((r) => ({ ...r, observedAt: now })), 'another app starts afresh')
  now -= 3000 // the computer's clock was set back
  assert.equal((await simulator.poll(one)).positions!.length, 1)
  await assert.rejects(simulator.poll(context({ scenario: 'nonsense', seed: 7 })), /no scenario "nonsense"/)
})

test('after a long pause the plugin goes on five minutes later, at the right time', async () => {
  const pack = packs[1]!
  let now = START
  const ctx: SourceContext = { config: { scenario: 'thin', seed: 7 }, pack, now: () => now, signal: new AbortController().signal, log: () => {}, fetch: () => Promise.reject(new Error('no request expected')) }
  await simulator.poll(ctx)
  now += 180_000                       // a three-minute outage is played in full
  assert.deepEqual(await simulator.poll(ctx), make('thin', pack).batch(s(180)))
  now += 8 * 3_600_000                 // the computer slept
  const reference = make('thin', pack)
  const shifted = (scenarioS: number) => {
    const { positions, ...rest } = reference.batch(s(scenarioS)), by = now - s(scenarioS)
    return { ...rest, providerNow: now, positions: positions!.map((r) => ({ ...r, observedAt: r.observedAt + by })) }
  }
  assert.deepEqual(await simulator.poll(ctx), shifted(480))
  now += 2000
  assert.deepEqual(await simulator.poll(ctx), shifted(482), 'and then at the usual speed')
})

test('rush: no departure starts on top of another', () => {
  for (const pack of packs) {
    const rush = make('rush', pack), field = createField(pack.center)
    let pairs = 0
    for (let t = START; t <= s(300); t += 1000) {
      const waiting = rush.truths(t).filter((truth) => truth.takeoff.value === 'lineup')
      waiting.forEach((a, i) => waiting.slice(i + 1).forEach((b) => { pairs++; assert.ok(field.nmBetween(a, b) * 1852 > 100, `${pack.id}: ${a.agent} and ${b.agent} at ${(t - START) / 1000} s`) }))
    }
    assert.ok(pairs > 0)
  }
})

// Landed aircraft follow a taxiway to its end and stop there.
test('no taxiway that is used comes near a runway', () => {
  for (const pack of packs) {
    const { field, taxiways } = createAirfield(pack)
    assert.ok(taxiways.length > 5)
    for (const { points } of taxiways) for (const p of points) for (const end of pack.runwayEnds) {
      const { alongM, acrossM } = runwayOffset(field, end, field.toLatLon(p))
      assert.ok(acrossM > 60 || alongM < -150 || alongM > end.lengthM + 150, `${pack.id}: ${acrossM.toFixed(0)} m beside ${end.name}`)
    }
  }
})
