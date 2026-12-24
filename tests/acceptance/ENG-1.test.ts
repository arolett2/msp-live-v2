// ENG-1: the old rule tests on invented tracks (SPEC.md, Appendix A). The expected answers are the old app's: they were
// written in scripts/qa-classify.cjs, takeoff, movements, legs, identity and flight .offline.mjs, or found by running its
// modules on these same tracks. "Twin" marks an invented track with the fault that the old test showed on a recording;
// the recordings themselves are in ENG-1P. All traffic here is made up.
import assert from 'node:assert/strict'
import { TAKEOFF, callsignAt, climbSeen, createClassifier, createEngine, createRunwaysInUse, legDirectionAt, pavementAt, runwayAhead, runwayUnder, splitLegs, startTakeoff, stepTakeoff, takeoffIsStale, toThresholdM } from '@msp-live/engine'
import type { ClassifierSample, Leg, MovementSample, TakeoffTrack } from '@msp-live/engine'
import { createField } from '@msp-live/model'
import type { AircraftId, Ms, RecordedStatus, Role } from '@msp-live/model'
import { acceptance, testPack } from '../harness/index.ts'
import { JET, NM, finalApproach, follow, inputOf, placeIn, roleOf, rollout, statusOf, takeOff, takeoffOf } from './support/engine-tracks.ts'
import type { Point, Report, Who } from './support/engine-tracks.ts'
import { FINALS, FIRST_REPORTS, NEAR_FIELDS, STORIES, finalFrom, nearFieldFrom, seenFrom } from './support/classifier-cases.ts'

const T0 = Date.parse('2026-01-15T18:00:00Z'), MIN = 60_000
const kmsp = () => { const pack = testPack('kmsp'); return { pack, place: placeIn(pack), field: createField(pack.center) } }

// ---------------------------------------------------------------- arriving, departing, ground, passing

// The fourteen scripted tracks of qa-classify.cjs. Altitudes are above sea level, as they were there.
interface Script { at(t: number): Omit<Report, 't'>; role(t: number): Role; category?: string; goAround?: true }
const scripts = (): Record<string, Script> => {
  const { place } = kmsp(), here = place.center
  // Two smaller airports nearby. Their positions are public facts.
  const downtown: Point = { lat: 44.9345, lon: -93.06 }, flyingCloud: Point = { lat: 44.8272, lon: -93.4571 }
  const fly = (from: Point, track: number, kt: number, t: number): Point => place.out(from, track, (kt * t) / 3600)
  const air = (at: Point, altFt: number, kt: number, track: number, fpm: number): Omit<Report, 't'> => ({ ...at, ground: 'air', altFt: Math.round(altFt), kt, track, fpm })
  const always = (role: Role) => (): Role => role
  return {
    'downwind: level at 3,000 ft, pointing away from the field': { at: (t) => air(fly(place.out(here, 30, 5), 300, 210, t), 3000, 210, 300, 0), role: always('arriving') },
    'go-around: down to 59 ft above the field, then climbs away': {
      at: (t) => t < 30 ? air(fly(place.out(here, 120, 4), 300, 150, t), 2100 - t * 40, 150, 300, -750)
        : air(fly(place.out(here, 120, 4 - (150 * 30) / 3600), 300, 160, t - 30), 900 + (t - 30) * 30, 160, 300, 1800),
      role: always('arriving'), goAround: true },
    'overflight, level at 9,000 ft over the field': { at: (t) => air(fly(place.out(here, 200, 9), 20, 380, t), 9000, 380, 20, 0), role: always('passing') },
    'overflight, level at 16,000 ft straight out from the field': { at: (t) => air(fly(place.out(here, 130, 0.5), 130, 420, t), 16000, 420, 130, 0), role: always('passing') },
    'final in a strong headwind, 120 kt from 8 nm': { at: (t) => air(fly(place.out(here, 121.4, 8), 301.4, 120, t), 3040 - t * 10.6, 120, 301.4, -640), role: always('arriving') },
    'overflight at 40,000 ft': { at: (t) => air(fly(place.out(here, 250, 6), 70, 460, t), 40000, 460, 70, 0), role: always('passing') },
    'landing at the downtown airport 4 nm away': { at: (t) => air(fly(place.out(downtown, 270, 4), 90, 120, t), 2000 - t * 10, 120, 90, -600), role: always('passing') },
    'taxiing, with one report in the air': {
      at: (t) => ({ ...fly(place.out(here, 90, 0.6), 0, 15, t), kt: 15, track: 0, heading: 0, ...(Math.floor(t / 2) === 10 ? { ground: 'air' as const, altFt: 875 } : { ground: 'ground' as const }) }),
      role: always('ground') },
    'first seen at 1,500 ft, climbing out': { at: (t) => air(fly(place.out(here, 300, 1.5), 300, 170, t), 1500 + t * 35, 170, 300, 2100), role: always('departing') },
    'crosswind turn just after take-off': { at: (t) => air(fly(place.out(here, 300, 3), 210, 190, t), 2500 + t * 30, 190, 210, 1800), role: always('departing') },
    'first seen 12.5 nm south, high, on a track that passes 11 nm from the field': { at: (t) => air(fly(place.out(here, 180, 12.5), 118, 290, t), 9300 + t * 40, 290, 118, 2400), role: always('departing') },
    'climbing 18 nm out, far below any climb from here': { at: (t) => air(fly(place.out(flyingCloud, 270, 8), 270, 250, t), 4500 + t * 40, 250, 270, 2400), role: always('passing') },
    'an airport vehicle': { at: (t) => ({ ...fly(place.out(here, 45, 0.8), 90, 20, t), ground: 'ground', kt: 20, track: 90 }), role: always('vehicle'), category: 'C2' },
    // Two reports in the air, at 40 s and 42 s, before it counts as departing.
    'take-off: rolls, leaves the ground at 40 s': {
      at: (t) => t < 40 ? { ...fly(place.out(here, 120, 0.8), 300, Math.min(150, t * 4), t), ground: 'ground', kt: Math.min(150, t * 4), track: 300 }
        : air(fly(place.out(here, 120, 0.8), 300, 150, t), 900 + (t - 40) * 35, 155, 300, 2000),
      role: (t) => (t < 42 ? 'ground' : 'departing') },
  }
}

const sampleOf = (r: Report, category = 'A3'): ClassifierSample => ({
  t: r.t, onGround: r.ground === 'ground', lat: r.lat, lon: r.lon, groundSpeedKt: r.kt ?? 0, verticalRateFpm: r.fpm ?? 0, category,
  ...(r.altFt === undefined ? {} : { altFt: r.altFt }), ...(r.track === undefined ? {} : { trackDeg: r.track }),
})

acceptance('ENG-1', 'the classifier gives the old answer on every scripted track', { samples: 14 * 45 }, (check) => {
  const { pack } = kmsp()
  for (const [name, script] of Object.entries(scripts())) {
    const classifier = createClassifier(pack)
    let state = classifier.start()
    assert.equal(state.role, undefined, 'no role before the first report')
    for (let t = 0; t <= 100; t += 2) {
      state = classifier.step(state, sampleOf({ t: T0 + t * 1000, ...script.at(t) }, script.category))
      if (t <= 10) continue
      assert.equal(state.role, script.role(t), `${name}, at ${t} s`)
      check.sample()
    }
    assert.equal(state.goAround, script.goAround === true, `${name}: go-around`)
  }
})

acceptance('ENG-1', 'the engine gives the same roles, says how it knows and since when', { samples: 13 * 45 }, (check) => {
  const { pack } = kmsp()
  // The last script is left out: its roll is on no runway in particular. Take-offs through the engine are below.
  for (const [name, script] of Object.entries(scripts()).slice(0, -1)) {
    const engine = createEngine(pack), who: Who = { ...JET, category: script.category ?? 'A3' }
    let since: Ms | undefined
    for (let t = 0; t <= 100; t += 2) {
      engine.accept(inputOf(who, { t: T0 + t * 1000, ...script.at(t) }))
      const { role, goAround } = statusOf(engine, who.id), want = script.role(t)
      if (t <= 10) { since = role.asOf; continue }
      assert.equal(role.value, want, `${name}, at ${t} s`)
      assert.equal(role.source, 'engine')
      assert.equal(role.basis, want === 'ground' || want === 'vehicle' ? 'observed' : 'inferred', `${name}: basis`)
      assert.equal(role.asOf, since, `${name}: asOf is when the role was established, not when it was last confirmed`)
      if (t === 100) assert.equal(goAround, script.goAround === true, `${name}: go-around`)
      check.sample()
    }
  }
})

acceptance('ENG-1', 'one verdict a report, held for 10 s, sticky, within 45 nm', { samples: 1 }, async (check) => {
  const { pack, place } = kmsp()
  // From the north-east, where no nearby field is close; `off` turns it away from the field.
  const flying = (t: number, nm: number, heightFt: number, kt: number, fpm: number, off = 0): Report =>
    ({ t: T0 + t * 1000, ...place.out(place.center, 20, nm), ground: 'air', altFt: place.altFt(heightFt), kt, track: 200 + off, fpm })
  const run = (reports: Report[]): (Role | undefined)[] => {
    const classifier = createClassifier(pack)
    let state = classifier.start()
    return reports.map((r) => (state = classifier.step(state, sampleOf(r))).role)
  }
  const inbound = (t: number) => flying(t, 25 - t * 0.05, 6500, 250, -1500), slow = (t: number) => flying(t, 25 - t * 0.05, 6500, 70, -1500)
  await check.row('P-B01', () => {
    // The first report is taken at its word.
    assert.deepEqual(run([inbound(0)]), ['arriving'])
    // Slower than 80 kt can not be ours. The class changes 10 s after the first report that says so, not before.
    const seconds = (from: number, to: number, f: (t: number) => Report) => Array.from({ length: to - from + 1 }, (_, i) => f(from + i))
    const held = run([...seconds(0, 19, inbound), ...seconds(20, 32, slow)])
    assert.deepEqual(held.slice(20, 30), Array(10).fill('arriving'), 'changed before 10 s')
    assert.deepEqual(held.slice(30), Array(3).fill('passing'), 'not changed at 10 s')
    // Five seconds apart, it is the time that counts, not the number of reports.
    assert.deepEqual(run([inbound(0), slow(5), slow(10), slow(15)]), ['arriving', 'arriving', 'arriving', 'passing'])
    // One report that agrees with the class starts the 10 s again.
    const broken = run([inbound(0), ...seconds(1, 8, slow), inbound(9), ...seconds(10, 20, slow)])
    assert.deepEqual([broken[18], broken[19], broken[20]], ['arriving', 'arriving', 'passing'])
    // The same report again, however often, adds nothing.
    const again = createClassifier(pack)
    let state = again.start()
    for (const r of [inbound(0), slow(5), ...Array<Report>(20).fill(slow(5)), slow(3)]) state = again.step(state, sampleOf(r))
    assert.equal(state.role, 'arriving'); assert.equal(state.samples, 2)
    // 45 nm.
    assert.deepEqual([run([flying(0, 44.9, 15000, 300, -1500)]), run([flying(0, 45.1, 15000, 300, -1500)])], [['arriving'], ['passing']])
    // Climbing out, it is dropped once past 45 nm, after the same 10 s.
    const out = (t: number) => flying(t, 44.5 + t * 0.1, 18000, 400, 1500, 180)
    const leaving = run(seconds(0, 20, out))
    assert.deepEqual([leaving[0], leaving[5], leaving[15], leaving[16]], ['departing', 'departing', 'departing', 'passing'])
    // Sticky: level flight away from the field for up to 5 minutes is still a downwind leg, and longer is not.
    const downwind = run([flying(0, 5, 3000, 200, -900), ...seconds(5, 330, (t) => flying(t, 5 + t * 0.055, 3000, 200, 0, 180))])
    const away = downwind.findIndex((role) => role !== 'arriving')
    assert.ok(away >= 300 && away <= 320, `level and outbound: arriving until ${away} s`)
    assert.equal(downwind.at(-1), 'passing')
    // A departure that levels off, or turns back level, is still departing.
    assert.deepEqual(new Set(run([flying(0, 9, 6000, 280, 2200, 180), ...seconds(1, 120, (t) => flying(t, 9 + t * 0.07, 6000, 280, 0, t < 60 ? 180 : 0))])), new Set(['departing']))
  })
  check.sample()
})

acceptance('ENG-1', 'the classifier\'s limits are the old ones, and what it remembers of a flight', { samples: FIRST_REPORTS.length + FINALS.length + NEAR_FIELDS.length + STORIES.length + 1 }, (check) => {
  const { pack } = kmsp(), classifier = createClassifier(pack)
  const first = [...FIRST_REPORTS.map(([what, seen, role]) => [what, seenFrom(pack, T0, seen), role] as const),
    ...FINALS.map(([what, seen, role]) => [`on final, ${what}`, finalFrom(pack, T0, seen), role] as const),
    ...NEAR_FIELDS.map(([what, seen, role]) => [`another field: ${what}`, nearFieldFrom(pack, T0, seen), role] as const)]
  for (const [what, sample, role] of first) {
    assert.equal(classifier.step(classifier.start(), sample).role, role, what)
    check.sample()
  }
  for (const { what, reports, goAround } of STORIES) {
    let state = classifier.start()
    for (const [at, seen, role] of reports) {
      state = classifier.step(state, seenFrom(pack, T0 + at * 1000, seen))
      assert.equal(state.role, role, `${what}: at ${at} s`)
    }
    assert.equal(state.goAround, goAround === true, `${what}: go-around`)
    check.sample()
  }
  // On its base leg an arrival of ours passes low over another field, and is not landing there.
  let state = classifier.step(classifier.start(), seenFrom(pack, T0, { nm: 21, off: 0, heightFt: 7000, kt: 250, fpm: -1500 }))
  const past = { field: 'FCM', bearing: 150, aboveFt: 2100, kt: 200, fpm: -900 }
  for (const [s, out] of [[200, 5], [215, 4.5], [230, 4], [245, 6.5], [260, 7]] as const) {
    state = classifier.step(state, nearFieldFrom(pack, T0 + s * 1000, { ...past, out }))
    assert.equal(state.role, 'arriving', `passing another field, at ${s} s`)
  }
  check.sample()
})

// ---------------------------------------------------------------- take-off

type Step = [alongM: number, acrossM: number, offDeg: number, kt: number, altFt?: number, fpm?: number]
// Steps 5 s apart on runway 17, straight through the rule, as the old test did.
const steps = (rows: Step[], arrived = false): { track: TakeoffTrack; phases: string[] } => {
  const { pack, place, field } = kmsp(), bearing = place.end('17').trueBearingDeg
  let track = startTakeoff()
  const phases = rows.map(([along, across, off, kt, altFt, fpm = 0], i) => {
    const on = pavementAt(field, pack.runwayEnds, place.onRunway('17', along, across), bearing + off)
    track = stepTakeoff(track, { t: i * 5000, onGround: altFt === undefined, groundSpeedKt: kt, verticalRateFpm: fpm, arrived, lowNear: true,
      ...(altFt === undefined ? {} : { altFt }), ...(on ? { on } : {}) })
    return track.phase
  })
  return { track, phases }
}
const all = (phases: string[], phase: string): boolean => phases.length > 0 && phases.every((p) => p === phase)

acceptance('ENG-1', 'the take-off rule refuses what is not a take-off, and never claims an unseen lift-off', { samples: 11 }, (check) => {
  const refused = (name: string, rows: Step[], why: RegExp | undefined, arrived = false): void => {
    const { track, phases } = steps(rows, arrived)
    assert.ok(all(phases, 'none'), `${name}: ${phases.join(' ')}`)
    if (why) assert.match(track.why, why, name)
    assert.equal(track.liftoff, undefined, name)
    check.sample()
  }
  refused('crossing at right angles', [[900, -80, 90, 15], [900, -40, 90, 15], [900, 0, 90, 16], [900, 40, 90, 15], [900, 90, 90, 15]], /crossing|not on a runway/)
  refused('a diagonal crossing that speeds up', [[880, -50, 40, 25], [900, -10, 40, 32], [920, 30, 40, 36]], undefined)
  refused('an arrival rolling out, through line-up speed', [[-300, 0, 0, 135, 900, -700], [200, 0, 0, 128, 860, -300], [700, 0, 0, 110], [1100, 0, 0, 80], [1400, 0, 0, 50], [1600, 0, 0, 28]], /arrival/)
  refused('known to have landed', [[1650, 0, 0, 28], [1700, 0, 0, 20]], undefined, true)
  refused('a slow taxi far down the runway', [[1800, 0, 0, 14], [1840, 0, 0, 15], [1880, 0, 0, 14]], /taxiing along/)

  const landedBefore = steps([[900, 0, 0, 105], [1250, 0, 0, 82], [1500, 0, 0, 55], [1650, 0, 0, 28], [1700, 0, 0, 20]])
  assert.ok(!landedBefore.phases.includes('roll') && !landedBefore.phases.includes('airborne'), `first seen fast and slowing: ${landedBefore.phases.join(' ')}`)
  check.sample()

  const backTaxi = steps([[300, 0, 0, 14], [340, 0, 0, 15], [380, 0, 0, 14], [420, 0, 0, 15]])
  assert.ok(all(backTaxi.phases, 'lineup'), `a slow taxi at the start is lined up, not rolling: ${backTaxi.phases.join(' ')}`)
  assert.equal(backTaxi.track.runway, '17')
  check.sample()

  const rejected = steps([[60, 0, 0, 8], [90, 0, 0, 30], [200, 0, 0, 58], [400, 0, 0, 84], [620, 0, 0, 62], [760, 0, 0, 35], [820, 0, 0, 15]])
  assert.ok(rejected.phases.includes('roll'))
  assert.equal(rejected.track.phase, 'rejected'); assert.equal(rejected.track.liftoff, undefined)
  assert.match(rejected.track.why, /slowed from 84 to 62 kt/)
  check.sample()

  const flagCleared = steps([[60, 0, 0, 8], [90, 0, 0, 32], [200, 0, 0, 60], [420, 0, 0, 88], [700, 0, 0, 104, 975, 0], [980, 0, 0, 80, 975, 0], [1200, 0, 0, 50]])
  assert.equal(flagCleared.track.phase, 'rejected', 'rejected after the ground flag had cleared'); assert.equal(flagCleared.track.liftoff, undefined)
  check.sample()

  const early = steps([[60, 0, 0, 12], [130, 0, 0, 36], [330, 0, 0, 60], [600, 0, 0, 78], [900, 0, 0, 90, 975, 0], [1300, 0, 0, 120, 975, 0], [1750, 0, 0, 140, 975, 64], [2250, 0, 0, 155, 1000, 900]])
  assert.deepEqual(early.phases, ['lineup', 'roll', 'roll', 'roll', 'roll', 'roll', 'roll', 'airborne'], 'the roll lasts until the climb is seen, not until the ground flag clears')
  assert.deepEqual(early.track.liftoff, { notBefore: 30_000, notAfter: 35_000, groundSpeedKt: 155 })
  check.sample()

  const late = steps([[2600, 0, 0, 160, 1500, 2400], [3100, 0, 0, 162, 1800, 2600]])
  assert.equal(late.track.phase, 'climb'); assert.equal(late.track.liftoff, undefined, 'first seen already climbing: the lift-off was not observed')
  check.sample()
})

acceptance('ENG-1', 'line-up, roll, airborne, climb and rejected change at their numbers', { samples: 1 }, async (check) => {
  const { pack, place, field } = kmsp(), length = place.end('17').lengthM, bearing = place.end('17').trueBearingDeg
  const last = (rows: Step[]): string => steps(rows).phases.at(-1)!
  await check.row('P-B04', () => {
    // Crossing at 25 degrees or more; between 15 and 25 it is turning.
    assert.match(steps([[300, 0, 25.5, 12]]).track.why, /crossing/); assert.equal(last([[300, 0, 25.5, 12]]), 'none')
    assert.match(steps([[300, 0, 24.5, 12]]).track.why, /turning/); assert.equal(last([[300, 0, 24.5, 12]]), 'none')
    assert.equal(last([[300, 0, 15.5, 12]]), 'none'); assert.equal(last([[300, 0, 14.5, 12]]), 'lineup'); assert.equal(last([[300, 0, -14.5, 12]]), 'lineup')
    // 60 m either side of the centreline, and 150 m beyond each end.
    const on = (along: number, across: number) => pavementAt(field, pack.runwayEnds, place.onRunway('17', along, across), bearing)?.end
    assert.deepEqual([on(300, 58), on(300, -58), on(300, 62), on(-140, 0), on(-160, 0), on(length + 140, 0), on(length + 160, 0)], ['17', '17', undefined, '17', undefined, '17', undefined])
    const pavement = pavementAt(field, pack.runwayEnds, place.onRunway('17', 500, 20), bearing + 5)!
    for (const [got, want, slack] of [[pavement.alongM, 500, 5], [pavement.acrossM, 20, 2], [pavement.offHeadingDeg, 5, 0.1], [pavement.lengthM, length, 5]] as const) assert.ok(Math.abs(got - want) <= slack, `${got} for ${want}`)
    assert.equal(pavementAt(field, pack.runwayEnds, place.onRunway('17', 500), bearing + 180)?.end, '35', 'the end it is best aligned with')
    // Under 30 kt lined up, but only in the first 40% of the runway.
    assert.equal(last([[length * 0.39, 0, 0, 29]]), 'lineup'); assert.equal(last([[length * 0.41, 0, 0, 29]]), 'none')
    // A roll: 30 kt, and 2 kt faster than a report at most 12 s before.
    assert.equal(last([[100, 0, 0, 27], [150, 0, 0, 29.5]]), 'lineup'); assert.equal(last([[100, 0, 0, 27], [150, 0, 0, 30]]), 'roll')
    assert.equal(last([[100, 0, 0, 29], [150, 0, 0, 30.5]]), 'lineup'); assert.equal(last([[100, 0, 0, 40]]), 'none')
    const rolling: Step[] = [[100, 0, 0, 20], [200, 0, 0, 40]]
    // A lift-off: 60 ft above the height on the runway, or 500 fpm.
    const climbing = (altFt: number, fpm: number): string => last([...rolling, [500, 0, 0, 100, 950, 0], [900, 0, 0, 130, altFt, fpm]])
    assert.deepEqual([climbing(1009, 0), climbing(1010, 0), climbing(950, 499), climbing(950, 500)], ['roll', 'airborne', 'roll', 'airborne'])
    // Rejected: from 50 kt or more, 15 kt slower on the runway.
    assert.equal(last([...rolling, [300, 0, 0, 50], [400, 0, 0, 36]]), 'roll'); assert.equal(last([...rolling, [300, 0, 0, 50], [400, 0, 0, 35]]), 'rejected')
    assert.equal(last([...rolling, [300, 0, 0, 49], [400, 0, 0, 34]]), 'roll')
    assert.equal(last([...rolling, [300, 0, 0, 55], [400, 90, 60, 50]]), 'rejected', 'left the runway at speed')
    assert.equal(last([...rolling, [300, 0, 0, 45], [400, 90, 60, 42]]), 'none', 'left the runway below 50 kt')
    // Stale after 20 s without a report.
    const { track } = steps(rolling)
    assert.deepEqual([takeoffIsStale(track, 5000 + 20_000), takeoffIsStale(track, 5000 + 20_001), takeoffIsStale(startTakeoff(), T0)], [false, true, false])
    assert.equal(TAKEOFF.staleMs, 20_000)
    // The same through the engine: a roll outlives a gap of 20 s and not one of 21 s.
    const afterGap = (gapS: number): string => {
      const { reports } = takeOff(place, '17', T0), engine = createEngine(pack), rolled = reports.slice(0, 5)
      assert.equal(takeoffOf(follow(engine, JET, rolled)), 'roll')
      return takeoffOf(follow(engine, JET, [{ ...rolled.at(-1)!, t: rolled.at(-1)!.t + gapS * 1000, ...place.onRunway('17', 900), kt: 95 }]))
    }
    assert.deepEqual([afterGap(20), afterGap(21)], ['roll', 'none'])
  })
  check.sample()
})

acceptance('ENG-1', 'twin: a departure whose ground flag clears 15 s before it climbs', { samples: 4 * 30 }, (check) => {
  const { pack, place } = kmsp()
  for (const runway of ['17', '12R', '30L', '30R']) {
    const engine = createEngine(pack), { reports, flagCleared, lastOnRunway, climbSeen: seen } = takeOff(place, runway, T0)
    const phases: string[] = []
    follow(engine, JET, reports, (status, r) => {
      const phase = takeoffOf(status)
      if (phases.at(-1) !== phase) phases.push(phase)
      const nm = Math.hypot((r.lat - place.center.lat) * 60, (r.lon - place.center.lon) * 60 * Math.cos((place.center.lat * Math.PI) / 180))
      if (r.t > T0 + 5000 && r.t <= lastOnRunway) {
        assert.equal(phase, 'roll', `${(r.t - flagCleared) / 1000} s after the flag cleared`)
        assert.equal(status.phase.value, 'takeoff-roll'); assert.equal(status.phase.basis, 'observed')
        assert.deepEqual([status.role.value, status.role.basis], ['departing', 'observed'], 'rolling is a departure, not flying')
        assert.ok(status.runway.state === 'known' && status.runway.value.name === runway && status.runway.basis === 'observed', JSON.stringify(status.runway))
        // On it, while the feed says so; once the flag clears only the roll says which runway it is.
        assert.equal(status.runway.value.relation, r.ground === 'ground' ? 'on' : 'rolling')
        assert.equal(status.takeoff?.liftoff, undefined, 'the flag is not the lift-off')
        assert.equal(engine.takeMovements().length, 0, 'the flag is not the lift-off')
      }
      if (r.t >= seen) {
        assert.equal(status.phase.value, 'climbing')
        assert.equal(status.role.value, 'departing')
        assert.equal(status.liftedOffHere, true)
        if (nm < 5.9) assert.equal(phase, 'airborne')
        if (nm > 6.1) assert.equal(status.takeoff, undefined, 'nothing is said about a take-off beyond 6 nm')
      }
      check.sample()
    })
    assert.deepEqual(phases.filter((p) => p !== 'none'), ['lineup', 'roll', 'airborne'], runway)
    const engineAgain = createEngine(pack), near = follow(engineAgain, JET, reports.filter((r) => r.t <= seen + 5000))
    assert.equal(near.takeoff?.runway, runway)
    assert.deepEqual(near.takeoff?.liftoff, { notBefore: lastOnRunway, notAfter: seen, groundSpeedKt: 161 }, 'between two reports, never exact')
    const [movement, ...more] = engine.takeMovements()
    assert.ok(movement && more.length === 0, 'one lift-off')
    assert.deepEqual([movement.direction, movement.runway, movement.t, movement.notBefore, movement.partial, movement.callsign], ['departure', runway, seen, lastOnRunway, false, 'TST101'])
  }
})

acceptance('ENG-1', 'twin: an arrival is never a take-off, and is recorded once at its first report on the ground', { samples: 4 * 40 }, (check) => {
  const { pack, place } = kmsp()
  for (const runway of ['17', '12L', '30L', '30R']) {
    const engine = createEngine(pack)
    const approach = finalApproach(place, runway, T0, { fromNm: 13, toNm: 0.1 }), contact = approach.at(-1)!.t + 5000, reports = [...approach, ...rollout(place, runway, contact)]
    let since: Ms | undefined
    const end = follow(engine, JET, reports, (status, r) => {
      assert.equal(takeoffOf(status), 'none', `at ${(r.t - contact) / 1000} s from touchdown`)
      if (r.t < contact) {
        since ??= status.role.asOf
        assert.deepEqual([status.role.value, status.role.asOf, status.phase.value], ['arriving', since, 'descending'])
        assert.equal(status.landedHere, false)
      } else {
        assert.equal(status.landedHere, true)
        // One report on the ground at 125 kt does not end an arrival; the second does (js/classify.js, gndRun).
        if (r.t > contact) assert.deepEqual([status.role.value, status.role.basis], ['ground', 'observed'])
        assert.ok(status.runway.state === 'known' && status.runway.value.name === runway && status.runway.value.relation === 'landed', JSON.stringify(status.runway))
        if (r.kt! >= 30) assert.equal(status.phase.value, 'on-runway', 'rolling out')
      }
      check.sample()
    })
    assert.equal(end.liftedOffHere, false)
    const [movement, ...more] = engine.takeMovements()
    assert.ok(movement && more.length === 0, 'one landing')
    assert.equal(movement.id, `${JET.id}.${contact}.arrival`)
    assert.deepEqual([movement.runway, movement.t, movement.notBefore, movement.since, movement.partial, movement.simulated, movement.registration, movement.typeCode], [runway, contact, contact - 5000, T0, false, false, 'N0TEST', 'A320'])
    assert.ok(movement.end >= contact)
  }
})

acceptance('ENG-1', 'twins: no landing or lift-off from a rejected roll or a flickering flag at the gate', { samples: 4 }, (check) => {
  const { pack, place } = kmsp()
  // Down runway 30R to 101 kt with the flag clear, then braking without a climb (movements.offline.mjs, rejectedRoll).
  const bearing = place.end('30R').trueBearingDeg
  let along = 120, before = 0
  const roll = [10, 31, 54, 78, 101, 82, 60, 38, 16].map((kt, i): Report => {
    along += ((before + kt) / 2) * 0.514444 * 5; before = kt
    const flying = i === 4 || i === 5
    return { t: T0 + i * 5000, ...place.onRunway('30R', along), ground: flying ? 'air' : 'ground', kt, track: bearing, heading: bearing, fpm: 0, ...(flying ? { altFt: 875 } : {}) }
  })
  const engine = createEngine(pack), seen: string[] = []
  const end = follow(engine, JET, roll, (status) => { seen.push(takeoffOf(status)) })
  assert.ok(seen.includes('roll') && seen.includes('rejected') && !seen.includes('airborne') && !seen.includes('climb'), seen.join(' '))
  assert.deepEqual(engine.takeMovements(), [], 'a rejected roll is no movement'); check.sample()
  assert.deepEqual([end.role.value, end.liftedOffHere], ['ground', false]); check.sample()

  // Standing still, with four reports in the air at 1 kt (movements.offline.mjs, lowSpeed).
  const gate = { lat: 44.88, lon: -93.22 }
  const flicker = ([[0, undefined], [23, 825], [29, 750], [33, 725], [39, 800], [43, undefined]] as const).map(([s, altFt]): Report =>
    ({ t: T0 + s * 1000, ...gate, ground: altFt === undefined ? 'ground' : 'air', kt: altFt === undefined ? 0 : 1, fpm: 0, ...(altFt === undefined ? {} : { altFt }) }))
  const parked = createEngine(pack)
  follow(parked, JET, flicker, (status, r) => {
    assert.equal(status.role.value, 'ground')
    // It says neither "flying" nor "stopped" while the flag is unclear.
    if (r.ground === 'air') assert.deepEqual([status.phase.value, status.phase.basis], ['uncertain', 'inferred'])
  })
  assert.deepEqual(parked.takeMovements(), [], 'a flicker at the gate is no movement'); check.sample()
  const [leg, ...others] = splitLegs(JET.id, flicker.map((r) => movementSample(r, 'TST2')), pack)
  assert.ok(leg && others.length === 0)
  assert.deepEqual([leg.liftoffs, leg.landings], [[], []]); check.sample()
})

acceptance('ENG-1', 'twin: a gap over the touchdown leaves a partial clip and no landing, also when the aircraft was taken away in it', { samples: 4 }, (check) => {
  const { pack, place } = kmsp()
  const approach = finalApproach(place, '12L', T0, { fromNm: 8, toNm: 0.1 }), contact = approach.at(-1)!.t + 5000
  // The server lets go of an aircraft after 30 s without it, and a clip may still have a gap of up to 5 minutes. The old
  // recorder kept its own memory, so taking the aircraft away changed nothing there.
  for (const [simulated, taken] of [[false, false], [true, false], [false, true], [true, true]] as const) {
    const engine = createEngine(pack, undefined, { simulated })
    follow(engine, JET, approach.filter((r) => r.t < contact - 45_000))
    if (taken) engine.remove(JET.id)
    follow(engine, JET, rollout(place, '12L', contact))
    const found = engine.takeMovements(), newest = new Map(found.map((m) => [m.id, m]))
    assert.equal(newest.size, 1, 'one clip'); const [clip] = newest.values()
    assert.ok(clip)
    assert.deepEqual([clip.partial, clip.direction, clip.callsign, clip.simulated], [true, 'arrival', 'TST101', simulated])
    assert.ok(clip.end < contact, 'it ends before the gap')
    // The last report before the gap is 50 s before contact: reports are 5 s apart, and 45 s before is left out.
    assert.equal(clip.id, `${JET.id}.${contact - 50_000}.arrival${simulated ? '.s' : ''}.partial`)
    assert.equal(clip.gapMs, 50_000)
    assert.deepEqual(engine.takeMovements(), [], 'given once')
    check.sample()
  }
})

// ---------------------------------------------------------------- runways

acceptance('ENG-1', 'a runway is assigned within 20 degrees and 1,000 m, stays once aligned, and says when it is a guess', { samples: 1 }, async (check) => {
  const { pack, place, field } = kmsp(), bearing = place.end('17').trueBearingDeg
  const ahead = (nm: number, across: number, off = 0) => {
    const found = runwayAhead(field, pack.runwayEnds, place.onRunway('17', -nm * NM, across), bearing + off)
    return found ? `${found.end.name} ${found.aligned ? 'aligned' : 'near'}` : undefined
  }
  const flying = (t: number, runway: string, nm: number, across: number): Report =>
    ({ t: T0 + t * 1000, ...place.onRunway(runway, -nm * NM, across), ground: 'air', altFt: place.altFt(nm * 318), kt: 140, track: place.end(runway).trueBearingDeg, fpm: -740 })
  const runwayOf = (status: RecordedStatus) => (status.runway.state === 'known' ? `${status.runway.value.name} ${status.runway.value.relation} ${status.runway.basis}` : 'unknown')
  await check.row('P-B08', () => {
    // East of runway 17 lie the parallel ones, so the boundaries across are taken on both sides.
    assert.deepEqual([ahead(6, 0, 19.5), ahead(6, 0, -19.5), ahead(6, 0, 20.5), ahead(6, 0, -20.5)], ['17 aligned', '17 aligned', undefined, undefined], '20 degrees')
    assert.deepEqual([ahead(6, 990), ahead(6, -990), ahead(6, 1010), ahead(6, -1010)], ['17 aligned', '17 aligned', '17 near', '17 near'], '1,000 m')
    assert.deepEqual([ahead(6, 5950), ahead(6, 6050)], ['17 near', undefined], '6,000 m')
    assert.deepEqual([ahead(24.9, 0), ahead(25.1, 0)], ['17 aligned', undefined], '25 nm')
    assert.deepEqual([ahead(-590 / NM, 0), ahead(-610 / NM, 0)], ['17 aligned', undefined], '600 m past the threshold')
    assert.ok(Math.abs(toThresholdM(field, place.end('17'), place.onRunway('17', -4000, 300)) - 4000) < 10)
    assert.ok(Math.abs(toThresholdM(field, place.end('17'), place.onRunway('17', 700)) + 700) < 5, 'negative once past it')
    // Runway under the wheels: 25 degrees, 45 m, 100 m beyond the ends.
    const under = (along: number, across: number, off = 0) => runwayUnder(field, pack.runwayEnds, place.onRunway('17', along, across), bearing + off), length = place.end('17').lengthM
    assert.deepEqual([under(900, 43), under(900, 47), under(900, 0, 24.5), under(900, 0, 25.5), under(-95, 0), under(-110, 0), under(length + 95, 0), under(length + 110, 0)],
      ['17', undefined, '17', undefined, '17', undefined, '17', undefined])

    // Through the engine: lined up is observed; merely near is likely, a guess.
    const lined = createEngine(pack)
    assert.equal(runwayOf(follow(lined, JET, [flying(0, '17', 8, 0), flying(5, '17', 7.8, 0)])), '17 aligned observed')
    const near = createEngine(pack)
    assert.equal(runwayOf(follow(near, JET, [flying(0, '17', 8, 1500), flying(5, '17', 7.8, 1500)])), '17 likely inferred')
    assert.equal(runwayOf(follow(near, JET, [flying(10, '17', 7.6, 600)])), '17 aligned observed', 'a guess is replaced')
    // Sticky: once aligned, being 1,500 m off again takes nothing away ...
    assert.equal(runwayOf(follow(lined, JET, [flying(10, '17', 7.6, -1500), flying(15, '17', 7.4, -1500)])), '17 aligned observed')
    // ... but lining up with another runway does.
    const sidestep = createEngine(pack)
    assert.equal(runwayOf(follow(sidestep, JET, [flying(0, '30L', 8, 0), flying(5, '30L', 7.8, 0)])), '30L aligned observed')
    assert.equal(runwayOf(follow(sidestep, JET, [flying(10, '30R', 7.6, 0), flying(15, '30R', 7.4, 0)])), '30R aligned observed')
    // An aircraft that is neither arriving nor descending has no runway.
    const over = createEngine(pack), level = (t: number): Report => ({ ...flying(t, '17', 8 - t * 0.04, 0), altFt: place.altFt(9000), kt: 300, fpm: 0 })
    assert.equal(runwayOf(follow(over, JET, [level(0), level(5), level(10)])), 'unknown')
  })
  check.sample()
})

acceptance('ENG-1', 'a runway is in use for 20 minutes after an arrival lined up with it, or landed on it', { samples: 12 }, (check) => {
  const { pack, place } = kmsp(), names = (engine: { runwaysInUse(now: Ms): { name: string }[] }, now: Ms) => engine.runwaysInUse(now).map((r) => r.name)
  const same = (got: unknown, want: unknown, what: string): void => { assert.deepEqual(got, want, what); check.sample() }
  // The list alone.
  const list = createRunwaysInUse()
  list.note('30L', T0); list.note('12R', T0 + 1000); list.note('9', T0 + 2000)
  same(list.at(T0 + 3000), [{ name: '9', lastEvidenceAt: T0 + 2000, basis: 'inferred' }, { name: '12R', lastEvidenceAt: T0 + 1000, basis: 'inferred' }, { name: '30L', lastEvidenceAt: T0, basis: 'inferred' }], 'numbers in number order')
  same([list.at(T0 + 20 * MIN - 1).length, list.at(T0 + 20 * MIN).length, list.at(T0 + 21 * MIN).length], [3, 2, 0], '20 minutes')
  same(createRunwaysInUse([{ name: '30L', lastEvidenceAt: T0, basis: 'inferred' }]).at(T0 + 1000).map((r) => r.name), ['30L'], 'carried on from before')
  // 12 nm from the threshold and 4,500 ft above the field.
  const on = (t: number, nm: number, heightFt: number, runway = '30L'): Report =>
    ({ t: T0 + t * 1000, ...place.onRunway(runway, -nm * NM), ground: 'air', altFt: place.altFt(heightFt), kt: 170, track: place.end(runway).trueBearingDeg, fpm: -700 })
  const far = createEngine(pack)
  follow(far, JET, [on(0, 12.4, 3900), on(5, 12.2, 3850), on(10, 12.05, 3800)])
  same(names(far, T0 + 10_000), [], 'beyond 12 nm')
  follow(far, JET, [on(15, 11.9, 3750)])
  same(far.runwaysInUse(T0 + 15_000), [{ name: '30L', lastEvidenceAt: T0 + 15_000, basis: 'inferred' }], 'within 12 nm')
  const high = createEngine(pack)
  follow(high, JET, [on(0, 11, 4900), on(5, 10.8, 4700), on(10, 10.6, 4550)])
  same(names(high, T0 + 10_000), [], 'above 4,500 ft')
  follow(high, JET, [on(15, 10.4, 4450)])
  same(names(high, T0 + 15_000), ['30L'], 'below 4,500 ft')
  same([names(high, T0 + 15_000 + 20 * MIN - 1), names(high, T0 + 15_000 + 20 * MIN)], [['30L'], []], 'forgotten after 20 minutes')
  // An aircraft that has gone does not take its evidence with it.
  follow(far, { ...JET, id: 'icao:f00002' }, [on(20, 8, 2500, '17'), on(25, 7.8, 2450, '17')])
  far.remove(JET.id)
  same(names(far, T0 + 25_000), ['17', '30L'], 'the aircraft is gone, the runway is not')
  // A departure is no evidence of landings.
  const leaving = createEngine(pack), { reports } = takeOff(place, '12R', T0)
  follow(leaving, JET, reports)
  same(names(leaving, reports.at(-1)!.t), [], 'departures')
  // A landing counts though the approach was never lined up.
  const offset = createEngine(pack), approach = finalApproach(place, '17', T0, { fromNm: 7, toNm: 1 }).map((r) => ({ ...r, ...place.move(r, place.end('17').trueBearingDeg + 90, 1300) }))
  follow(offset, JET, approach)
  same(names(offset, approach.at(-1)!.t), [], 'only near')
  const contact = approach.at(-1)!.t + 15_000
  follow(offset, JET, rollout(place, '17', contact))
  same(names(offset, contact + 30_000), ['17'], 'landed on it')
})

// ---------------------------------------------------------------- what the engine says of a flight (flight.offline.mjs)

acceptance('ENG-1', 'a go-around stays an arrival that climbs, and claims no landing', { samples: 20 }, (check) => {
  const { pack, place } = kmsp(), engine = createEngine(pack)
  const approach = finalApproach(place, '12L', T0, { fromNm: 8, toNm: 0.4 }), last = approach.at(-1)!, bearing = place.end('12L').trueBearingDeg
  const lowest = 0.4 * 318
  const climb = Array.from({ length: 24 }, (_, i): Report => ({ t: last.t + (i + 1) * 5000, ...place.onRunway('12L', -0.4 * NM + 360 * (i + 1)), ground: 'air', altFt: place.altFt(lowest + 150 * (i + 1)), kt: 150, track: bearing, fpm: 1800 }))
  assert.equal(follow(engine, JET, approach).goAround, false)
  let badge: number | undefined
  follow(engine, JET, climb, (status, r, i) => {
    assert.equal(status.role.value, 'arriving', `${i * 5} s into the climb`)
    if (i > 0) assert.equal(status.phase.value, 'climbing')
    assert.deepEqual([status.landedHere, status.liftedOffHere], [false, false])
    assert.ok(status.runway.state === 'known' && status.runway.value.name === '12L' && status.runway.basis === 'observed')
    if (status.goAround) badge ??= r.altFt! - place.altFt(lowest)
    else assert.equal(badge, undefined, 'the badge went off again in the climb')
    check.sample()
  })
  // It shows 800 ft above the lowest point of the final.
  assert.ok(badge !== undefined && badge > 800 && badge <= 1050, `shown ${badge} ft above the lowest point`)
  assert.deepEqual(engine.takeMovements(), [])
})

acceptance('ENG-1', 'through a gap the engine repeats the last report and invents nothing', { samples: 30 }, (check) => {
  const { pack, place } = kmsp(), engine = createEngine(pack)
  const approach = finalApproach(place, '12L', T0, { fromNm: 6, toNm: 1.1 }).map((r) => ({ ...r, ...place.move(r, place.end('12L').trueBearingDeg - 90, 1300) }))
  const before = structuredClone(follow(engine, JET, approach)), last = approach.at(-1)!.t
  assert.equal(before.phase.value, 'descending')
  assert.ok(before.runway.state === 'known' && before.runway.value.relation === 'likely' && before.runway.basis === 'inferred')
  for (let s = 1; s <= 30; s++) {
    engine.tick(last + s * 1000)
    const now = statusOf(engine, JET.id)
    assert.deepEqual([now.role, now.phase, now.runway, now.landedHere], [before.role, before.phase, before.runway, false], `${s} s after the last report`)
    check.sample()
  }
  assert.deepEqual(engine.takeMovements(), [])
  engine.remove(JET.id)
  assert.equal(engine.status(JET.id), undefined)
})

acceptance('ENG-1', 'a report that does not say whether it is on the ground proves neither a landing nor a lift-off', { samples: 5 }, (check) => {
  const { pack, place } = kmsp()
  const silent = (reports: Report[]): Report[] => reports.map((r) => ({ ...r, ground: 'unknown' as const }))
  // Landing: nothing until a report says "ground", and then the landing.
  const landing = createEngine(pack), approach = finalApproach(place, '30L', T0, { fromNm: 6, toNm: 0.1 }), contact = approach.at(-1)!.t + 5000, rolling = rollout(place, '30L', contact)
  follow(landing, JET, [...approach, ...silent(rolling.slice(0, 3))], (status) => { assert.equal(status.landedHere, false); assert.notEqual(status.role.value, 'ground') })
  assert.deepEqual(landing.takeMovements(), []); check.sample()
  assert.equal(follow(landing, JET, rolling.slice(3)).landedHere, true)
  const found = landing.takeMovements()
  assert.deepEqual(found.map((m) => [m.direction, m.t]), [['arrival', contact + 15_000]]); check.sample()
  // On the ground: it keeps the side it was on, even at a height and speed that would look like flying.
  const taxi = createEngine(pack), parked: Report = { t: T0, ...place.onRunway('30L', 300, 200), ground: 'ground', kt: 0 }
  follow(taxi, JET, [parked, { ...parked, t: T0 + 5000 }, ...silent([10, 15, 20].map((s) => ({ ...parked, t: T0 + s * 1000, kt: 90, altFt: place.altFt(900) })))],
    (status) => assert.equal(status.role.value, 'ground'))
  assert.deepEqual(taxi.takeMovements(), []); check.sample()
  // With no side known, the rules read it as in the air.
  const fresh = createEngine(pack)
  assert.equal(follow(fresh, JET, silent(finalApproach(place, '30L', T0, { fromNm: 8, toNm: 5 }))).role.value, 'arriving'); check.sample()
  // It does not break a run of reports in the air either: the second one that says "air" counts.
  const lift = createEngine(pack), ground = (t: number): Report => ({ ...parked, t: T0 + t * 1000, kt: 30 })
  const up = (t: number, side: Report['ground']): Report => ({ t: T0 + t * 1000, ...place.onRunway('30L', 2500 + t * 60, 200), ground: side, altFt: place.altFt(300 + 30 * t), kt: 130, track: place.end('30L').trueBearingDeg, fpm: 1800 })
  assert.notEqual(follow(lift, JET, [ground(0), ground(5), up(10, 'air'), up(15, 'unknown'), up(20, 'air')]).role.value, 'ground'); check.sample()
})

acceptance('ENG-1', 'after a landing and a stop it departs: nothing of the landing is said any more', { samples: 3 }, (check) => {
  const { pack, place } = kmsp(), engine = createEngine(pack), approach = finalApproach(place, '30L', T0, { fromNm: 8, toNm: 0.1 }), contact = approach.at(-1)!.t + 5000
  const landed = follow(engine, JET, [...approach, ...rollout(place, '30L', contact)])
  assert.ok(landed.landedHere && landed.runway.state === 'known' && landed.runway.value.name === '30L'); check.sample()
  const parked = Array.from({ length: 60 }, (_, i): Report => ({ t: contact + 60_000 + i * 5000, ...place.center, ground: 'ground', kt: 0 }))
  follow(engine, JET, parked)
  const { reports, climbSeen: seen } = takeOff(place, '17', parked.at(-1)!.t + 5000)
  let rolls = 0
  const up = follow(engine, JET, reports.filter((r) => r.t <= seen + 15_000), (status, r) => {
    if (takeoffOf(status) !== 'roll') return
    rolls++
    assert.ok(status.runway.state === 'known' && status.runway.value.name === '17', `${(r.t - seen) / 1000} s: ${JSON.stringify(status.runway)}`)
    assert.equal(status.landedHere, false)
  })
  assert.ok(rolls >= 5, `${rolls} reports of the roll`); check.sample()
  assert.deepEqual([up.role.value, up.liftedOffHere, up.landedHere], ['departing', true, false]); check.sample()
})

acceptance('ENG-1', 'one report on the ground at speed does not make it an aircraft that lifted off here', { samples: 1 }, (check) => {
  const { pack, place } = kmsp(), engine = createEngine(pack), approach = finalApproach(place, '12L', T0, { fromNm: 6, toNm: 0.3 })
  const odd = approach.length - 4
  follow(engine, JET, approach.map(({ altFt, ...r }, i): Report => (i === odd ? { ...r, ground: 'ground', fpm: 0 } : { ...r, altFt: altFt! })), (status, _, i) => {
    assert.equal(status.liftedOffHere, false, `report ${i - odd} from the odd one`)
  })
  check.sample()
})

acceptance('ENG-1', 'a landing within 2.5 nm of the centre is ours, one farther out is not', { samples: 2 }, (check) => {
  const { pack, place } = kmsp()
  for (const [nm, ours] of [[2.4, true], [2.6, false]] as const) {
    const engine = createEngine(pack), at = (i: number, off: number): Point => place.out(place.center, 20, nm + (5 - i) * off)
    const reports = Array.from({ length: 10 }, (_, i): Report => (i < 5
      ? { t: T0 + i * 5000, ...at(i, 0.15), ground: 'air', altFt: place.altFt(100 + (5 - i) * 60), kt: 110, track: 200, fpm: -720 }
      : { t: T0 + i * 5000, ...at(5, 0), ground: 'ground', kt: 40 - 4 * i, track: 200 }))
    follow(engine, JET, reports)
    assert.deepEqual(engine.takeMovements().map((m) => m.direction), ours ? ['arrival'] : [], `${nm} nm`)
    check.sample()
  }
})

// The old LEG rule: renamed on the ground, what follows is the next flight, however short the stop.
acceptance('ENG-1', 'a new callsign on the ground begins the next flight at once', { samples: 2 }, (check) => {
  const { pack, place } = kmsp(), approach = finalApproach(place, '30L', T0, { fromNm: 6, toNm: 0.1 }), contact = approach.at(-1)!.t + 5000
  const down = [...approach, ...rollout(place, '30L', contact)], stop = Array.from({ length: 20 }, (_, i): Report => ({ t: contact + 40_000 + i * 5000, ...place.center, ground: 'ground', kt: 0 }))
  const { reports } = takeOff(place, '17', stop.at(-1)!.t + 5000)
  for (const callsign of ['TST202', JET.callsign!]) {
    const engine = createEngine(pack), next = { ...JET, callsign }
    follow(engine, JET, down); follow(engine, next, [...stop, ...reports])
    const found = engine.takeMovements().find((m) => m.direction === 'departure')!, renamed = callsign !== JET.callsign
    assert.deepEqual(found.aliases, [callsign])
    assert.equal(found.since, renamed ? stop[0]!.t : T0, renamed ? 'renamed' : 'the same callsign, 2.5 minutes after the landing')
    check.sample()
  }
})

acceptance('ENG-1', 'faster after more than 12 s says nothing about acceleration', { samples: 2 }, (check) => {
  const { pack, place } = kmsp(), track = place.end('17').trueBearingDeg
  for (const [seconds, phase] of [[12, 'roll'], [13, 'lineup']] as const) {
    const engine = createEngine(pack), on = (t: Ms, along: number, kt: number): Report => ({ t, ...place.onRunway('17', along), ground: 'ground', kt, track, heading: track })
    assert.equal(takeoffOf(follow(engine, JET, [on(T0, 60, 6), on(T0 + 5000, 80, 10), on(T0 + (5 + seconds) * 1000, 250, 45)])), phase, `${seconds} s`)
    check.sample()
  }
})

// ---------------------------------------------------------------- flights and callsigns (legs, identity)

const movementSample = (r: Report, callsign: string): MovementSample => ({
  t: r.t, lat: r.lat, lon: r.lon, onGround: r.ground === 'ground', groundSpeedKt: r.kt ?? 0,
  ...(r.altFt === undefined ? {} : { altFt: r.altFt }), ...(r.fpm === undefined ? {} : { verticalRateFpm: r.fpm }), ...(callsign ? { callsign } : {}),
})
// Track pieces of legs.offline.mjs, a report every 5 s: departures climb out to the north and arrivals come from there.
const GATE = { lat: 44.881, lon: -93.205 }, STRIP = { lat: 44.884, lon: -93.22 }
const every5s = (minutes: number, f: (k: number) => Omit<Report, 't'>, t0: Ms, callsign: string): MovementSample[] =>
  Array.from({ length: (minutes * 60) / 5 }, (_, k) => movementSample({ t: t0 + k * 5000, ...f(k) }, callsign))
const ground = (t0: Ms, minutes: number, callsign: string, at: Point = GATE, kt = 0) => every5s(minutes, () => ({ ...at, ground: 'ground', kt }), t0, callsign)
const climbing = (t0: Ms, minutes: number, callsign: string) => every5s(minutes, (k) => ({ lat: STRIP.lat + 0.004 * (k + 1), lon: STRIP.lon, ground: 'air', altFt: 950 + 150 * k, kt: Math.min(300, 150 + 3 * k) }), t0, callsign)
const descending = (t0: Ms, minutes: number, callsign: string) => { const n = (minutes * 60) / 5; return every5s(minutes, (k) => ({ lat: STRIP.lat + 0.004 * (n - k), lon: STRIP.lon, ground: 'air', altFt: 950 + 150 * (n - 1 - k), kt: Math.min(300, 150 + 3 * (n - 1 - k)) }), t0, callsign) }
const circling = (t0: Ms, minutes: number, callsign: string, nm = 15) => every5s(minutes, (k) => {
  const a = ((t0 + k * 5000) / 600_000) * 2 * Math.PI
  return { lat: 44.8848 + (nm / 60) * Math.cos(a), lon: -93.2223 + (nm / 42.5) * Math.sin(a), ground: 'air', altFt: 6000, kt: 250 }
}, t0, callsign)
const outAndBack = (t0: Ms, awayMin: number, callsign = 'TST123') => {
  const back = t0 + (35 + awayMin) * MIN
  return [...ground(t0, 20, callsign), ...ground(t0 + 20 * MIN, 5, callsign, STRIP, 15), ...climbing(t0 + 25 * MIN, 10, callsign), ...descending(back, 15, callsign), ...ground(back + 15 * MIN, 10, callsign, STRIP, 20)]
}
const LEG_ID: AircraftId = 'icao:d00001'

acceptance('ENG-1', 'a day of reports is cut into the flights the old app found', { samples: 16 }, (check) => {
  const { pack } = kmsp(), cut = (reports: MovementSample[]): Leg[] => splitLegs(LEG_ID, reports, pack), liftoff = (leg: Leg) => leg.liftoffs.find((e) => e.here)?.t, landing = (leg: Leg) => leg.landings.find((e) => e.here)?.t
  const is = (ok: boolean, name: string, legs: Leg[]): void => { assert.ok(ok, `${name}: ${JSON.stringify(legs)}`); check.sample() }
  // Twin of the recorded round trip: away for 2.5 hours, back under the same flight number.
  const legs = cut(outAndBack(T0, 150)), [out, back] = legs
  assert.ok(out && back)
  is(legs.length === 2 && out.callsign === 'TST123' && back.callsign === 'TST123' && back.startReason === 'gap' && out.endReason === 'gap', 'two flights', legs)
  is(liftoff(out) !== undefined && landing(out) === undefined && landing(back) !== undefined && liftoff(back) === undefined, 'one lift-off, one landing', legs)
  is(legDirectionAt(back, back.start + 5 * MIN) === 'arrival' && legDirectionAt(out, liftoff(out)! + 2 * MIN) === 'departure', 'the morning lift-off says nothing of the return', legs)
  const soon = cut(outAndBack(T0, 45))
  is(soon.length === 2 && legDirectionAt(soon[1]!, soon[1]!.start + MIN) === 'arrival', '45 min away', soon)
  const short = cut(outAndBack(T0, 20))
  is(short.length === 1 && short[0]!.gaps.length === 1 && legDirectionAt(short[0]!, short[0]!.landings[0]!.t - MIN) === 'both', '20 min away is one flight that left and came back', short)

  // A turnaround in view, with one callsign and with two.
  const turn = [...descending(T0, 15, 'TST123'), ...ground(T0 + 15 * MIN, 5, 'TST123', STRIP, 20), ...ground(T0 + 20 * MIN, 40, 'TST123'), ...ground(T0 + 60 * MIN, 5, 'TST123', STRIP, 15), ...climbing(T0 + 65 * MIN, 10, 'TST123')]
  const guessed = cut(turn)
  is(guessed.length === 2 && landing(guessed[0]!) !== undefined && liftoff(guessed[1]!) !== undefined && guessed[1]!.start > T0 + 20 * MIN && guessed[1]!.start < T0 + 60 * MIN && guessed[1]!.uncertain.boundary, 'cut in the stop, as a guess', guessed)
  const renamed = cut(turn.map((o) => ({ ...o, callsign: o.t >= T0 + 50 * MIN ? 'TST456' : 'TST123' })))
  is(renamed.length === 2 && renamed[1]!.start === T0 + 50 * MIN && !renamed[1]!.uncertain.boundary && renamed[1]!.callsign === 'TST456', 'cut at the new callsign', renamed)

  // Two holes in the stop: the longer one is where it most likely turned around, though it comes first.
  const holes = cut([...descending(T0, 15, 'TST123'), ...ground(T0 + 15 * MIN, 5, 'TST123', STRIP, 20), ...ground(T0 + 41 * MIN, 5, 'TST123'), ...ground(T0 + 54 * MIN, 10, 'TST123', STRIP, 15), ...climbing(T0 + 64 * MIN, 10, 'TST123')])
  is(holes.length === 2 && holes[1]!.start === T0 + 41 * MIN && holes[1]!.uncertain.boundary, 'cut at the longest hole', holes)
  // Ten minutes under each callsign: the later one names it.
  const tie = cut([...circling(T0, 10, 'TIE1'), ...circling(T0 + 10 * MIN, 10, 'TIE2'), ...circling(T0 + 20 * MIN, 1 / 12, 'TIE2')])
  is(tie.length === 1 && tie[0]!.callsign === 'TIE2', 'the later of two callsigns held equally long', tie)

  // What does not end a flight.
  const gap3 = cut([...circling(T0, 10, 'GAP1'), ...circling(T0 + 13 * MIN, 10, 'GAP1')]), gap20 = cut([...circling(T0, 10, 'GAP2'), ...circling(T0 + 30 * MIN, 10, 'GAP2')])
  is(gap3.length === 1 && gap3[0]!.gaps.length === 0, 'a gap of 3 min', gap3); is(gap20.length === 1 && gap20[0]!.gaps.length === 1, 'a gap of 20 min', gap20)
  const parked = cut([...ground(T0, 10, 'PARK1'), ...ground(T0 + 240 * MIN, 10, 'PARK1')])
  is(parked.length === 1, 'parked across 4 hours', parked)
  const flat = [...descending(T0, 10, 'FLK1'), ...ground(T0 + 10 * MIN, 5, 'FLK1', STRIP, 60)]
  const flicker = cut(flat.map((o, i) => (i === flat.length - 55 || i === flat.length - 50 ? { ...o, onGround: false, altFt: 975, groundSpeedKt: 90 } : o)))
  is(flicker.length === 1 && flicker[0]!.landings.length === 1 && flicker[0]!.liftoffs.length === 0, 'a flickering flag on the rollout', flicker)
  // What does, with nothing known at the cut.
  const gap50 = cut([...circling(T0, 10, 'GAP3'), ...circling(T0 + 60 * MIN, 10, 'GAP3')])
  is(gap50.length === 2 && gap50[0]!.uncertain.destination && gap50[1]!.uncertain.origin, 'a gap of 50 min', gap50)

  // Twin of the recorded flight whose lift-off and landing fell outside the record: inferred, and said to be.
  const unseen = cut([...climbing(T0, 8, 'TST7'), ...descending(T0 + 140 * MIN, 12, 'TST7')])
  is(unseen.length === 2 && unseen[0]!.departedHere?.how === 'inferred' && unseen[0]!.liftoffs.length === 0 && unseen[1]!.arrivedHere?.how === 'inferred' && unseen[1]!.landings.length === 0
    && legDirectionAt(unseen[0]!, T0 + 3 * MIN) === 'departure' && legDirectionAt(unseen[0]!, T0 + 3 * MIN, { observedOnly: true }) === undefined, 'inferred ends', unseen)
  const thin = cut(circling(T0, 5, ''))
  is(thin.length === 1 && thin[0]!.callsign === undefined && thin[0]!.uncertain.callsign && thin[0]!.uncertain.origin && thin[0]!.uncertain.destination && !thin[0]!.departedHere && !thin[0]!.arrivedHere
    && callsignAt(thin[0]!, T0) === undefined && legDirectionAt(thin[0]!, T0 + MIN) === undefined, 'nothing is invented for a thin record', thin)
})

acceptance('ENG-1', 'a callsign belongs to its time, not to the aircraft or the hour', { samples: 7 }, (check) => {
  const { pack, place } = kmsp(), one = (reports: MovementSample[]): Leg => { const legs = splitLegs(LEG_ID, reports, pack); assert.equal(legs.length, 1, 'one flight'); return legs[0]! }
  const same = (got: unknown, want: unknown): void => { assert.deepEqual(got, want); check.sample() }
  const corrected = one([...circling(T0, 3, 'TEST1'), ...circling(T0 + 3 * MIN, 20, 'TEST1A')])
  same([corrected.callsigns, corrected.callsign], [[{ t: T0, callsign: 'TEST1' }, { t: T0 + 3 * MIN, callsign: 'TEST1A' }], 'TEST1A'])
  same(callsignAt(corrected, T0 + MIN), { callsign: 'TEST1', inferred: false })
  // Twin of the recorded change of callsign: 15 minutes with each, looked up on both sides of the change.
  const change = T0 + 15 * MIN, two = one([...circling(T0, 15, 'TEST1'), ...circling(change, 15, 'TEST2')])
  same([change - 1, change, change + MIN].map((t) => callsignAt(two, t)?.callsign), ['TEST1', 'TEST2', 'TEST2'])
  // Late: before it was sent the flight had none, and saying it earlier is marked as inferred.
  const late = one([...circling(T0, 12, ''), ...circling(T0 + 12 * MIN, 20, 'LATE77')])
  same([callsignAt(late, T0 + 5 * MIN), callsignAt(late, T0 + 15 * MIN), late.callsign], [{ callsign: 'LATE77', inferred: true }, { callsign: 'LATE77', inferred: false }, 'LATE77'])

  // In the engine: a correction on the approach is one landing, under the last callsign, with both to search by.
  const engine = createEngine(pack), approach = finalApproach(place, '30R', T0, { fromNm: 9, toNm: 0.1 }), contact = approach.at(-1)!.t + 5000
  const named = (callsign?: string): Who => ({ id: JET.id, category: 'A3', ...(callsign ? { callsign } : {}) })
  follow(engine, named(), approach.slice(0, 5)); follow(engine, named('TST9'), approach.slice(5, 20)); follow(engine, named('TST99'), [...approach.slice(20), ...rollout(place, '30R', contact)])
  const found = engine.takeMovements()
  same(found.map((m) => [m.direction, m.t, m.callsign, [...m.aliases].sort()]), [['arrival', contact, 'TST99', ['TST9', 'TST99']]])
  // Two aircraft are never mixed up.
  const both = createEngine(pack), other: Who = { ...JET, id: 'icao:f00002', callsign: 'TST202' }, leaving = takeOff(place, '17', T0).reports, arriving = [...approach, ...rollout(place, '30R', contact)]
  for (const t of [...new Set([...leaving, ...arriving].map((r) => r.t))].sort((a, b) => a - b)) {
    for (const r of arriving) if (r.t === t) both.accept(inputOf(JET, r))
    for (const r of leaving) if (r.t === t) both.accept(inputOf(other, r))
  }
  same(both.takeMovements().map((m) => `${m.callsign} ${m.direction} ${m.runway}`).sort(), ['TST101 arrival 30R', 'TST202 departure 17'])
  same([roleOf(both, JET.id), roleOf(both, other.id)], ['ground', 'departing'])
})

acceptance('ENG-1', 'climbing is 60 ft above the runway height or 500 fpm, and a missing value is not a climb', { samples: 7 }, (check) => {
  for (const [args, want] of [
    [[950, 1009, 0], false], [[950, 1010, 0], true], [[950, 950, 499], false], [[950, 950, 500], true],
    [[undefined, 5000, 0], false], [[950, undefined, undefined], false], [[undefined, undefined, 500], true],
  ] as const) { assert.equal(climbSeen(args[0], args[1], args[2]), want, args.join(', ')); check.sample() }
})
