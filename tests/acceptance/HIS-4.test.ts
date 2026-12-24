import assert from 'node:assert/strict'
import { callsignAt, createMovementDetector, legAt, legDirectionAt, splitLegs } from '@msp-live/engine'
import type { Leg, MovementSample } from '@msp-live/engine'
import { isPlayable } from '@msp-live/server'
import type { AircraftId, AirportPack, Movement, Ms } from '@msp-live/model'
import type { Scenario, ScenarioName } from '@msp-live/source-kit'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, createTestApp, movementProblems, scenarioSource, testPack } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, MIN, SEC, START, landingEnd, onCentreline } from '../fixtures/resolving.ts'

const packs = ['testfield', 'kmsp'] as const
const play = async (name: ScenarioName, packId: typeof packs[number]): Promise<{ app: TestApp; truth: Scenario; endsAt: Ms }> => {
  const make = () => createScenario(name, 7, testPack(packId), { startMs: START, reportEveryMs: 2000 }), truth = make()
  const app = await createTestApp({ pack: packId, sources: [scenarioSource(make(), { intervalMs: 2000, idleIntervalMs: 2000 })] })
  assert.ok(truth.endsAt !== undefined && truth.endsAt < START + 5 * HOUR, `${name} has no end within 5 hours`)
  await app.advance(truth.endsAt - START)
  return { app, truth, endsAt: truth.endsAt }
}
const counted = (app: TestApp): { arrivals: number; departures: number } => app.history!.index().buckets.reduce((sum, b) => ({ arrivals: sum.arrivals + b.arrivals, departures: sum.departures + b.departures }), { arrivals: 0, departures: 0 })

acceptance('HIS-4', 'round-trip: one aircraft, one callsign, two flights with ids, runways and clips of their own', { samples: 2, timeoutMs: 120_000 }, async (check) => {
  for (const packId of packs) {
    const { app, truth, endsAt } = await play('round-trip', packId)
    check.after(() => app.close())
    const found = app.history!.movements(), expected = truth.movements(endsAt)
    assert.deepEqual(expected.map((m) => [m.direction, m.record]), [['departure', 'movement'], ['arrival', 'movement']])
    assert.deepEqual(movementProblems(found, expected), [])
    assert.equal(found.length, 2)
    const [back, out] = [found[0]!, found[1]!] // newest first
    assert.deepEqual([out.direction, back.direction, out.partial, back.partial], ['departure', 'arrival', false, false])
    assert.equal(out.aircraftId, back.aircraftId)
    assert.ok(out.callsign !== undefined && out.callsign === back.callsign)
    assert.notEqual(out.id, back.id)
    for (const [i, movement] of [out, back].entries()) {
      assert.equal(movement.id, `${movement.aircraftId}.${movement.t}.${movement.direction}`)
      assert.equal(movement.runway, expected[i]!.runway)
      assert.ok(movement.since < movement.t && movement.notBefore < movement.t && movement.t <= movement.end, 'its clip holds the event')
      assert.ok(movement.notBefore >= movement.since)
      assert.ok(isPlayable(movement), `${movement.direction} cannot be played`)
      // The clip goes on for a while after the event, not for ever (MOVEMENT.clipAfterMs).
      assert.ok(movement.end - movement.t >= 20 * SEC && movement.end - movement.t <= 122 * SEC, `${movement.end - movement.t} ms after the event`)
      if (movement === out) assert.ok(movement.end - movement.t > 112 * SEC, `it is followed for two minutes, not ${movement.end - movement.t} ms`)
      const clip = app.history!.range(movement.since, movement.end)
      assert.ok(clip.length > 3 && clip.every((f) => f.t >= movement.since && f.t <= movement.end))
      assert.ok(clip.some((f) => f.t < movement.t && f.aircraft.some((a) => a.aircraftId === movement.aircraftId)))
    }
    assert.ok(back.since - out.end > 140 * MIN, 'the second clip begins after the absence, not at the first flight')
    assert.deepEqual(counted(app), { arrivals: 1, departures: 1 })
    assert.equal(app.history!.index().lastPlayableArrival?.id, back.id)
    check.sample()
  }
})

acceptance('HIS-4', 'playable: the runway known, and 50 s recorded before an arrival or 20 s before a departure', { samples: 5 }, (check) => {
  const flight = (direction: Movement['direction'], beforeS: number): Movement => ({ id: `icao:e00001.${START}.${direction}`, aircraftId: 'icao:e00001', direction, partial: false,
    t: START, notBefore: START - 2000, since: START - beforeS * SEC, end: START + MIN, aliases: [], runway: '30L', simulated: false })
  const { runway: _, ...nowhere } = flight('arrival', 120)
  for (const [movement, expected] of [[flight('arrival', 50), true], [flight('arrival', 49), false], [flight('departure', 20), true], [flight('departure', 19), false], [nowhere, false]] as const) {
    assert.equal(isPlayable(movement), expected, `${movement.direction}, ${(movement.t - movement.since) / 1000} s`)
    check.sample()
  }
})

acceptance('HIS-4', 'a gap over the touchdown or the lift-off: a partial clip, never a movement, also after a restart', { samples: 4, timeoutMs: 120_000 }, async (check) => {
  for (const packId of packs) for (const name of ['gap-arrival', 'gap-departure'] as const) {
    const played = await play(name, packId), { truth, endsAt } = played
    let { app } = played
    check.after(() => app.close())
    const direction = name === 'gap-arrival' ? 'arrival' : 'departure', expected = truth.movements(endsAt)
    assert.deepEqual(expected.map((m) => [m.direction, m.record]), [[direction, 'partial']])
    const wheelsAt = expected[0]!.wheelsAt
    const verify = (): Movement => {
      const found = app.history!.movements(), index = app.history!.index()
      assert.deepEqual(movementProblems(found, expected), [])
      assert.equal(found.length, 1)
      const part = found[0]!
      assert.deepEqual([part.partial, part.direction, part.runway], [true, direction, undefined])
      assert.ok(part.id.endsWith(`.${direction}.partial`), part.id)
      // The hole is 30 s long, plus at most one report on each side.
      assert.ok(part.gapMs !== undefined && part.gapMs >= 28 * SEC && part.gapMs <= 36 * SEC, `gap ${part.gapMs}`)
      if (direction === 'arrival') assert.ok(part.since < part.end && part.end < wheelsAt, 'the approach only, nothing drawn through the hole')
      else assert.ok(part.since > wheelsAt && part.end > part.since, 'the climb-out only')
      // Never counted, never offered, not even with a runway and a long approach.
      assert.ok(!isPlayable(part) && !isPlayable({ ...part, runway: '30L', since: part.t - 10 * MIN }))
      assert.deepEqual(counted(app), { arrivals: 0, departures: 0 })
      assert.deepEqual([index.movements3h, index.lastPlayableArrival, index.lastPlayableDeparture], [0, undefined, undefined])
      return part
    }
    const before = verify()
    app = await app.restart()
    assert.deepEqual(verify(), before)
    check.sample()
  }
})

// ---------------------------------------------------------------- the rules by themselves

// A field at sea level, so that height above the field and altitude are the same number. The scenarios above prove the
// rules at a field over 4,000 ft high.
const seaLevel = (): AirportPack => ({ ...testPack('kmsp'), elevationMslFt: 0 })
const JET: AircraftId = 'icao:e00001'

acceptance('HIS-4', 'how long a hole, and how near: the limits of a partial clip', { samples: 14 }, (check) => {
  const pack = seaLevel(), end = landingEnd(pack), KT = 0.514444
  const at = (alongM: number) => onCentreline(end, -alongM)
  const feedThrough = (samples: MovementSample[]): Movement[] => {
    const detector = createMovementDetector(pack), byId = new Map<string, Movement>()
    for (const sample of samples) { const movement = detector.step(JET, sample); if (movement) byId.set(movement.id, movement) }
    return [...byId.values()]
  }
  // Down a 3 degree path at 140 kt, reports each 2 s, `approachS` long and ending `lastS` before the wheels; then the
  // first report on the ground `gapS` later, rolling out.
  const arrival = (approachS: number, lastS: number, gapS: number): MovementSample[] => {
    const samples: MovementSample[] = []
    let t = START
    for (let toGo = approachS + lastS; toGo >= lastS; toGo -= 2, t += 2000) samples.push({ t, ...at(300 - toGo * 140 * KT), onGround: false, altFt: Math.round(20 + toGo * 12.4), groundSpeedKt: 140, verticalRateFpm: -740, trackDeg: end.trueBearingDeg, callsign: 'TST1' })
    t += gapS * 1000 - 2000
    for (let s = 0; s < 20; s += 2, t += 2000) samples.push({ t, ...at(900 + s * 40), onGround: true, groundSpeedKt: 100 - 4 * s, trackDeg: end.trueBearingDeg, callsign: 'TST1' })
    return samples
  }
  const brief = (movements: Movement[]): string => movements.map((m) => `${m.partial ? 'partial ' : ''}${m.direction}`).join() || 'nothing'
  // Old server/history.mjs:92-140 and takeoffrule.js: 20 s without a report breaks the record; a hole of at most 5 min
  // leaves a partial clip, if 15 s of approach were recorded.
  for (const [samples, expected] of [
    [arrival(60, 2, 2), 'arrival'], [arrival(60, 2, 19), 'arrival'], [arrival(60, 2, 21), 'partial arrival'], [arrival(60, 10, 45), 'partial arrival'],
    [arrival(60, 10, 299), 'partial arrival'], [arrival(60, 10, 301), 'nothing'], [arrival(16, 10, 45), 'partial arrival'], [arrival(12, 10, 45), 'nothing'],
  ] as const) { assert.equal(brief(feedThrough(samples)), expected); check.sample() }
  const [part] = feedThrough(arrival(60, 10, 45))
  assert.deepEqual([part!.gapMs, part!.since, part!.t, part!.end, part!.simulated], [45_000, START, START + 60_000, START + 60_000, false])
  assert.equal(part!.id, `${JET}.${START + 60_000}.arrival.partial`)
  check.sample()

  // Rolling, then nothing for `gapS`, then climbing out from `heightFt`.
  const departure = (gapS: number, heightFt: number, kt = 160): MovementSample[] => {
    const samples: MovementSample[] = []
    let t = START
    for (let s = 0; s < 20; s += 2, t += 2000) samples.push({ t, ...at(200 + s * s), onGround: true, groundSpeedKt: 4 * s, trackDeg: end.trueBearingDeg, callsign: 'TST2' })
    t += gapS * 1000 - 2000
    for (let s = 0; s < 40; s += 2, t += 2000) samples.push({ t, ...at(end.lengthM + s * 80), onGround: false, altFt: heightFt + 40 * s, groundSpeedKt: kt, verticalRateFpm: 1200, trackDeg: end.trueBearingDeg, callsign: 'TST2' })
    return samples
  }
  for (const [samples, expected] of [
    [departure(30, 700), 'partial departure'], [departure(299, 700), 'partial departure'], [departure(301, 700), 'nothing'], [departure(30, 3700), 'nothing'],
    [departure(2, 60), 'departure'], [departure(30, 700, 60), 'nothing'],
  ] as const) { assert.equal(brief(feedThrough(samples)), expected); check.sample() }
})

// Recorded pieces, one report each 5 s: the made-up tracks of the old scripts/legs.offline.mjs, in heights above the field.
const each = <T>(minutes: number, make: (k: number, of: number) => T): T[] => Array.from({ length: Math.round((minutes * MIN) / 5000) }, (_, k) => make(k, Math.round((minutes * MIN) / 5000)))
const tracks = (pack: AirportPack) => {
  const gate = { lat: pack.center.lat - 0.0038, lon: pack.center.lon + 0.0173 }, runway = { lat: pack.center.lat - 0.0008, lon: pack.center.lon + 0.0023 }
  const sent = (callsign: string) => (callsign ? { callsign } : {})
  return {
    runway,
    ground: (t0: Ms, minutes: number, callsign: string, at = gate, groundSpeedKt = 0) => each(minutes, (k): MovementSample => ({ t: t0 + k * 5000, ...at, onGround: true, groundSpeedKt, ...sent(callsign) })),
    climb: (t0: Ms, minutes: number, callsign: string) => each(minutes, (k): MovementSample => ({ t: t0 + k * 5000, lat: runway.lat + 0.004 * (k + 1), lon: runway.lon, onGround: false, altFt: 109 + 150 * k, groundSpeedKt: Math.min(300, 150 + 3 * k), ...sent(callsign) })),
    descend: (t0: Ms, minutes: number, callsign: string) => each(minutes, (k, n): MovementSample => ({ t: t0 + k * 5000, lat: runway.lat + 0.004 * (n - k), lon: runway.lon, onGround: false, altFt: 109 + 150 * (n - 1 - k), groundSpeedKt: Math.min(300, 150 + 3 * (n - 1 - k)), ...sent(callsign) })),
    circle: (t0: Ms, minutes: number, callsign: string, nm = 15) => each(minutes, (k): MovementSample => {
      const t = t0 + k * 5000, a = (t / 600_000) * 2 * Math.PI
      return { t, lat: pack.center.lat + (nm / 60) * Math.cos(a), lon: pack.center.lon + (nm / 42.5) * Math.sin(a), onGround: false, altFt: 5159, groundSpeedKt: 250, ...sent(callsign) }
    }),
  }
}

acceptance('HIS-4', 'recorded reports cut into flights', { samples: 24 }, async (check) => {
  const pack = seaLevel(), { runway, ground, climb, descend, circle } = tracks(pack), t0 = Date.UTC(2026, 0, 15, 15)
  const split = (reports: MovementSample[]): Leg[] => splitLegs(JET, reports, pack)
  const here = (events: Leg['landings']): Ms | undefined => events.find((e) => e.here)?.t
  // Leaves at t0 + 25 min, is out of range from t0 + 35 min, and comes back `absent` minutes later.
  const outAndBack = (absent: number, callsign = 'DAL123'): MovementSample[] => {
    const back = t0 + (35 + absent) * MIN
    return [...ground(t0, 20, callsign), ...ground(t0 + 20 * MIN, 5, callsign, runway, 15), ...climb(t0 + 25 * MIN, 10, callsign), ...descend(back, 15, callsign), ...ground(back + 15 * MIN, 10, callsign, runway, 20)]
  }
  await check.row('P-B10', () => {
    const legs = split(outAndBack(150)), [out, back] = legs
    assert.equal(legs.length, 2, 'away 2.5 hours, back with the same callsign')
    assert.ok(out && back)
    assert.deepEqual([out.aircraftId, out.callsign, back.callsign, out.startReason, out.endReason, back.startReason, back.endReason], [JET, 'DAL123', 'DAL123', 'first', 'gap', 'gap', 'last'])
    assert.ok(here(out.liftoffs) !== undefined && out.landings.length === 0 && here(back.landings) !== undefined && back.liftoffs.length === 0)
    assert.deepEqual([out.departedHere, back.arrivedHere], [{ t: here(out.liftoffs), how: 'observed' }, { t: here(back.landings), how: 'observed' }])
    assert.ok(here(out.liftoffs)! >= t0 + 25 * MIN && here(out.liftoffs)! <= t0 + 25 * MIN + 15 * SEC)
    assert.equal(here(back.landings), back.start + 15 * MIN)
    // The morning's take-off does not make the inbound flight a departure: the fault the old rule was written for.
    assert.deepEqual([legDirectionAt(back, back.start + 5 * MIN), legDirectionAt(out, here(out.liftoffs)! + 2 * MIN)], ['arrival', 'departure'])
    assert.deepEqual([legAt(legs, back.start + MIN), legAt(legs, t0 + 60 * MIN)], [back, undefined])
    check.sample(3)

    // The long gap is 40 min. The last report before it is 5 s before minute 35, so 39 min 55 s away is 40 min.
    const lengths = [20, 40 - 5 / 60, 40, 45].map((absent) => split(outAndBack(absent)))
    assert.deepEqual(lengths.map((l) => l.length), [1, 1, 2, 2])
    const turnedBack = lengths[0]![0]!
    assert.equal(turnedBack.gaps.length, 1)
    assert.equal(legDirectionAt(turnedBack, turnedBack.landings[0]!.t - MIN), 'both') // it left and came back in one flight
    check.sample(4)

    // Lands, stands 40 min at the gate and leaves, all in view under one callsign: cut in the stop, marked as a guess.
    const turn = [...descend(t0, 15, 'DAL123'), ...ground(t0 + 15 * MIN, 5, 'DAL123', runway, 20), ...ground(t0 + 20 * MIN, 40, 'DAL123'), ...ground(t0 + 60 * MIN, 5, 'DAL123', runway, 15), ...climb(t0 + 65 * MIN, 10, 'DAL123')]
    const guessed = split(turn)
    assert.equal(guessed.length, 2)
    assert.ok(here(guessed[0]!.landings) !== undefined && here(guessed[1]!.liftoffs) !== undefined)
    assert.ok(guessed[1]!.start > t0 + 20 * MIN && guessed[1]!.start < t0 + 60 * MIN && guessed[1]!.uncertain.boundary)
    assert.deepEqual([guessed[0]!.endReason, guessed[1]!.startReason], ['turnaround', 'turnaround'])
    // With a new callsign set at the gate: cut exactly there, and no guess.
    const renamed = split(turn.map((o) => (o.t >= t0 + 50 * MIN ? { ...o, callsign: 'DAL456' } : o)))
    assert.deepEqual([renamed.length, renamed[1]!.start, renamed[1]!.uncertain.boundary, renamed[0]!.callsign, renamed[1]!.callsign], [2, t0 + 50 * MIN, false, 'DAL123', 'DAL456'])
    check.sample(2)

    // A turnaround takes at least 4 min on the ground; less is a touch-and-go, one flight.
    const quick = (minutes: number): MovementSample[] => [...descend(t0, 10, 'TST1'), ...ground(t0 + 10 * MIN, minutes, 'TST1', runway, 20), ...climb(t0 + (10 + minutes) * MIN, 10, 'TST1')]
    assert.deepEqual([split(quick(3.5)).length, split(quick(4.5)).length], [1, 2])
    check.sample(2)

    // A callsign is not a flight: corrections and changes in the air stay in one, with the time of each.
    const corrected = split([...circle(t0, 3, 'TEST1'), ...circle(t0 + 3 * MIN, 20, 'TEST1A')])
    assert.equal(corrected.length, 1)
    assert.deepEqual([corrected[0]!.callsigns, corrected[0]!.callsign], [[{ t: t0, callsign: 'TEST1' }, { t: t0 + 3 * MIN, callsign: 'TEST1A' }], 'TEST1A'])
    const changed = split([...circle(t0, 15, 'TEST1'), ...circle(t0 + 15 * MIN, 15, 'TEST2')])
    assert.equal(changed.length, 1)
    assert.deepEqual([callsignAt(changed[0]!, t0 + 14 * MIN), callsignAt(changed[0]!, t0 + 16 * MIN)], [{ callsign: 'TEST1', inferred: false }, { callsign: 'TEST2', inferred: false }])
    const late = split([...circle(t0, 12, ''), ...circle(t0 + 12 * MIN, 12, 'LATE77')])[0]!
    assert.deepEqual([late.callsign, callsignAt(late, t0 + 5 * MIN), callsignAt(late, t0 + 15 * MIN)], ['LATE77', { callsign: 'LATE77', inferred: true }, { callsign: 'LATE77', inferred: false }])
    check.sample(3)

    // Holes in the air: the short limit is 5 min (listed from there), the long one 40.
    const hole = (minutes: number): Leg[] => split([...circle(t0, 10, 'GAP1'), ...circle(t0 + (10 + minutes) * MIN, 10, 'GAP1')])
    assert.deepEqual([3, 4.75, 5.25, 20].map((m) => [hole(m).length, hole(m)[0]!.gaps.length]), [[1, 0], [1, 0], [1, 1], [1, 1]])
    assert.deepEqual(hole(20)[0]!.gaps, [{ from: t0 + 10 * MIN - 5000, to: t0 + 30 * MIN }])
    const away = hole(50)
    assert.deepEqual([away.length, away[0]!.uncertain.destination, away[1]!.uncertain.origin], [2, true, true])
    check.sample(3)

    // Parked in one place for 4 hours unheard is one track. Heard again over a mile away, it is not.
    const later = { lat: runway.lat + 1.1 / 60, lon: runway.lon }, nearby = { lat: runway.lat + 0.9 / 60, lon: runway.lon }
    assert.equal(split([...ground(t0, 10, 'PARK1'), ...ground(t0 + 4 * HOUR, 10, 'PARK1')]).length, 1)
    assert.equal(split([...ground(t0, 10, 'PARK1', runway), ...ground(t0 + 4 * HOUR, 10, 'PARK1', nearby)]).length, 1)
    assert.equal(split([...ground(t0, 10, 'PARK1', runway), ...ground(t0 + 4 * HOUR, 10, 'PARK1', later)]).length, 2)
    check.sample(3)

    // The ground flag flickers twice on the landing roll: one landing, no lift-off.
    const roll = [...descend(t0, 10, 'FLK1'), ...ground(t0 + 10 * MIN, 5, 'FLK1', runway, 60)].map((o, i, a) => (i === a.length - 55 || i === a.length - 50 ? { ...o, onGround: false, altFt: 134, groundSpeedKt: 90 } : o))
    const flicker = split(roll)
    assert.deepEqual([flicker.length, flicker[0]!.landings.length, flicker[0]!.liftoffs.length], [1, 1, 0])
    check.sample()

    // Five minutes of circling without a callsign: nothing is invented.
    const thin = split(circle(t0, 5, ''))
    assert.equal(thin.length, 1)
    assert.deepEqual([thin[0]!.callsign, thin[0]!.departedHere, thin[0]!.arrivedHere, callsignAt(thin[0]!, t0), legDirectionAt(thin[0]!, t0 + MIN)], [undefined, undefined, undefined, undefined, undefined])
    assert.deepEqual(thin[0]!.uncertain, { origin: true, destination: true, boundary: false, callsign: true })
    check.sample()

    // Heard first just after the lift-off, or last just before the touchdown: inferred, and said so. An invented twin of
    // a recorded pair of flights with those ends missing.
    const unseen = split([...climb(t0, 10, 'TST3'), ...descend(t0 + 3 * HOUR, 10, 'TST3')])
    assert.equal(unseen.length, 2)
    assert.deepEqual([unseen[0]!.departedHere, unseen[1]!.arrivedHere], [{ t: t0, how: 'inferred' }, { t: t0 + 3 * HOUR + 10 * MIN - 5000, how: 'inferred' }])
    assert.deepEqual([unseen[0]!.liftoffs, unseen[1]!.landings], [[], []])
    assert.deepEqual([legDirectionAt(unseen[0]!, t0 + 3 * MIN), legDirectionAt(unseen[0]!, t0 + 3 * MIN, { observedOnly: true })], ['departure', undefined])
    check.sample(2)
  })
})
