// MRG-5: who an aircraft is, is remembered; how it moves comes from one report.
import assert from 'node:assert/strict'
import type { AcceptedPosition, AircraftId, Batch, Flight, IdentityField, PositionReport } from '@msp-live/model'
import { acceptance, createTestApp, pushedSource, testPack } from '../harness/index.ts'
import type { Check, TestApp } from '../harness/index.ts'
import { aircraft, eastOf, flightOf, mustHave, placeM, START } from '../fixtures/merge.ts'

const KT_MS = 0.514444

// Two sources the test speaks for; 'first' ranks higher. Reports are as old as `ageMs` when they arrive.
const twoVoices = async (check: Check) => {
  const voices = { first: pushedSource({ id: 'first', provides: ['positions'] }), second: pushedSource({ id: 'second', provides: ['positions'] }) }
  const app = await createTestApp({
    pack: 'testfield', startMs: START, sources: [voices.first.source, voices.second.source], settings: { priority: { positions: ['first', 'second'] } },
  })
  check.after(() => app.close())
  type Row = Partial<PositionReport> & Pick<PositionReport, 'aircraftId'>
  const say = async (voice: 'first' | 'second', row: Row, ageMs = 0): Promise<Flight | undefined> => {
    const now = app.clock.now()
    const batch: Batch = { providerNow: now, positions: [{ observedAt: now - ageMs, ...placeM(0), ground: 'air', method: 'adsb', ...row }] }
    voices[voice].push(batch)
    await app.advance(0)
    return flightOf(app, row.aircraftId)
  }
  return { app, say }
}
const valueOf = (flight: Flight, field: IdentityField): string | undefined => flight[field]?.value

acceptance('MRG-5', 'identity is kept when later rows leave it out', { samples: 7 * 12 + 4 }, async (check) => {
  const { app, say } = await twoVoices(check)
  const id = aircraft(1)
  const full = {
    callsign: 'TST123', registration: 'N100XX', typeCode: 'A321', category: 'A3', squawk: '1200', description: 'Airbus A321', operator: 'Example Air',
  }
  const fields = Object.keys(full) as IdentityField[]
  await say('first', { aircraftId: id, ...full })
  const since = app.clock.now()
  const without = [{}, Object.fromEntries(fields.map((field) => [field, ''])), ...fields.map((field) => ({ ...full, [field]: '' })), {}, full, {}]
  for (const [i, row] of without.entries()) {
    await app.advance(2000)
    const flight = await say('first', { aircraftId: id, ...row })
    assert.ok(flight)
    assert.equal(flight.position.observedAt, app.clock.now(), 'the row itself must be accepted')
    for (const field of fields) {
      // The fact as a whole: since when, and from whom, does not change while the value does not.
      assert.deepEqual(flight[field], { value: full[field as keyof typeof full], basis: 'reported', source: 'first', asOf: since }, `${field} after row ${i}`)
      check.sample()
    }
  }

  // The kind follows the category kept, so a vehicle does not turn into a jet for one row.
  for (const [n, category, kind] of [[2, 'C2', 'vehicle'], [3, 'A7', 'heli'], [4, 'A1', 'light'], [5, 'A5', 'jet']] as const) {
    assert.equal((await say('first', { aircraftId: aircraft(n), category }))?.kind, kind)
    await app.advance(2000)
    assert.equal((await say('first', { aircraftId: aircraft(n) }))?.kind, kind, `${category} without its category`)
    check.sample()
  }
})

acceptance('MRG-5', 'sources fill each other\'s gaps in identity, and the newest value wins', { samples: 5 }, async (check) => {
  const { app, say } = await twoVoices(check)
  const id = aircraft(1)
  await say('first', { aircraftId: id, callsign: 'TST123' })
  await app.advance(1000)
  await say('first', { aircraftId: id, callsign: 'TST123' })

  // 'second' does not win the position, but knows the registration.
  await app.advance(500)
  const filled = await say('second', { aircraftId: id, registration: 'N100XX', ...placeM(200) }, 100)
  assert.ok(filled)
  assert.equal(filled.position.source, 'first'); check.sample()
  assert.deepEqual([filled.registration?.value, filled.registration?.source], ['N100XX', 'second']); check.sample()
  assert.equal(filled.callsign?.value, 'TST123'); check.sample()

  // A report made before the change of callsign arrives after it. It must not bring the old callsign back.
  await app.advance(5000)
  await say('first', { aircraftId: id, callsign: 'TST456' })
  await app.advance(500)
  const late = await say('second', { aircraftId: id, callsign: 'TST123' }, 4000)
  assert.equal(late?.callsign?.value, 'TST456', 'an older report brought the old callsign back'); check.sample()
  assert.equal(late?.registration?.value, 'N100XX'); check.sample()
})

acceptance('MRG-5', 'a new callsign is shown at once, for the same aircraft', { samples: 6 }, async (check) => {
  const { app, say } = await twoVoices(check)
  const id = aircraft(1)
  const step = async (sent: string | undefined, shown: string | undefined, asOf: number | undefined, about: string) => {
    const flight = await say('first', { aircraftId: id, registration: 'N100XX', ...(sent === undefined ? {} : { callsign: sent }) })
    assert.ok(flight)
    assert.equal(valueOf(flight, 'callsign'), shown, about)
    assert.equal(flight.callsign?.asOf, asOf, `${about}: since when`)
    assert.equal(flight.registration?.value, 'N100XX', `${about}: the rest is kept`)
    assert.equal(app.flights().length, 1, `${about}: one aircraft`)
    check.sample()
    await app.advance(2000)
  }
  await step(undefined, undefined, undefined, 'none yet')
  const first = app.clock.now()
  await step('TST123', 'TST123', first, 'the first')
  await step('TST123', 'TST123', first, 'the same again')
  const second = app.clock.now()
  await step('TST456', 'TST456', second, 'a new one')
  await step(undefined, 'TST456', second, 'left out')
  await step('TST456', 'TST456', second, 'the new one again')
})

acceptance('MRG-5', 'a jump is rejected once, and accepted when the next report agrees', { samples: 34 }, async (check) => {
  const { app, say } = await twoVoices(check)
  let n = 0
  const jumper = (knots: number) => {
    const id: AircraftId = aircraft(++n)
    return async (voice: 'first' | 'second', eastM: number, accepted: boolean, about: string, speed = knots) => {
      const before = flightOf(app, id)?.position
      const flight = await say(voice, { aircraftId: id, ...placeM(eastM), groundSpeedKt: speed })
      assert.ok(flight, about)
      if (accepted) {
        assert.ok(Math.abs(eastOf(flight) - eastM) < 1, `${about}: rejected`)
        assert.deepEqual([flight.position.observedAt, flight.position.source], [app.clock.now(), voice], about)
      } else assert.deepEqual(flight.position, before, `${about}: accepted`)
      check.sample()
    }
  }
  const fly = 250 * KT_MS * 2          // metres in the 2 s between two reports

  const wild = jumper(250)
  await wild('first', 0, true, 'the first report'); await app.advance(2000)
  await wild('first', 30_000, false, 'one wild report'); await app.advance(2000)
  await wild('first', 2 * fly, true, 'the good report after it'); await app.advance(2000)
  // Only the *next* report can confirm: a good one came between.
  await wild('first', 30_000, false, 'the same wild place again, later'); await app.advance(2000)
  await wild('first', -30_000, false, 'another wild place, which does not agree'); await app.advance(2000)
  await wild('first', -30_000 + fly, true, 'a report that agrees with the last rejected one'); await app.advance(2000)
  await wild('first', -30_000 + 2 * fly, true, 'and on from there'); await app.advance(2000)
  await wild('first', 0, false, 'the old place is now the wild one')

  // 10 km more than it could have flown is the limit.
  const under = jumper(250); const over = jumper(250)
  await under('first', 0, true, 'under: start'); await over('first', 0, true, 'over: start'); await app.advance(2000)
  await under('first', fly + 9_500, true, '9.5 km too far'); await over('first', fly + 10_500, false, '10.5 km too far')

  // 50 s apart, 100 kt covers 2.6 km and 480 kt 12.3 km. The faster of the two speeds counts, whichever report has it.
  for (const [before, after] of [[100, 480], [480, 100]] as const) {
    const near = jumper(before); const far = jumper(before); const slow = jumper(100)
    await near('first', 0, true, 'near: start'); await far('first', 0, true, 'far: start'); await slow('first', 0, true, 'slow: start')
    await app.advance(50_000)
    await near('first', 21_500, true, `${before} then ${after} kt, 21.5 km in 50 s`, after)
    await far('first', 23_500, false, `${before} then ${after} kt, 23.5 km in 50 s`, after)
    await slow('first', 13_500, false, '100 kt, 13.5 km in 50 s')
  }

  // Confirmed by the same source only. 'first' has been silent for over 4 s, so 'second' may take over.
  const both = jumper(250)
  await both('first', 0, true, 'both: start'); await app.advance(5000)
  await both('first', 30_000, false, 'wild from one source'); await app.advance(1000)
  await both('second', 30_000 + fly / 2, false, 'wild from the other source for the first time'); await app.advance(1000)
  await both('second', 30_000 + fly, true, 'wild from it again')

  // The source is chosen first, and only a report of the chosen one is looked at for a jump. So what a source said while
  // another was shown confirms nothing.
  const apart = jumper(250)
  await apart('first', 0, true, 'apart: start'); await app.advance(1000)
  await apart('second', 30_000, false, 'far away, and not chosen'); await app.advance(1000)
  await apart('second', 30_000 + fly / 2, false, 'the same, still not chosen'); await app.advance(1500)
  await apart('second', 30_000 + fly, false, 'the same 3.5 s after the other'); await app.advance(1000)
  await apart('second', 30_000 + 1.5 * fly, false, 'chosen now, and a jump for the first time'); await app.advance(1000)
  await apart('second', 30_000 + 2 * fly, true, 'the next one agrees')
})

acceptance('MRG-5', 'zero is a value, and nothing is carried over from another report', { samples: 40 }, async (check) => {
  const { app, say } = await twoVoices(check)
  const motion = (position: AcceptedPosition) => {
    const { ground, altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg, verticalRateFpm } = position
    return Object.fromEntries(Object.entries({ ground, altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg, verticalRateFpm }).filter(([, value]) => value !== undefined))
  }
  const id = aircraft(1)
  const full = { ground: 'air', altBaroFt: 3000, altGeomHaeFt: 3100, groundSpeedKt: 250, trackDeg: 90, trueHeadingDeg: 93, baroRateFpm: -500, geomRateFpm: -450 } as const
  const shown = { ground: 'air', altBaroFt: 3000, altGeomHaeFt: 3100, groundSpeedKt: 250, trackDeg: 90, trueHeadingDeg: 93, verticalRateFpm: -500 } as const
  const steps: [about: string, row: Partial<PositionReport>, expected: object][] = [
    ['everything', full, shown],
    ['nothing but a place', { ground: 'air' }, { ground: 'air' }],
    ['everything again', full, shown],
    // Vertical rate: by pressure when it is there, else by GPS (js/traffic.js:178). Zero is there.
    ['zeros', { ground: 'air', altBaroFt: 0, altGeomHaeFt: 0, groundSpeedKt: 0, trackDeg: 0, trueHeadingDeg: 0, baroRateFpm: 0, geomRateFpm: 400 },
      { ground: 'air', altBaroFt: 0, altGeomHaeFt: 0, groundSpeedKt: 0, trackDeg: 0, trueHeadingDeg: 0, verticalRateFpm: 0 }],
    ['one rate only', { ground: 'air', geomRateFpm: 400 }, { ground: 'air', verticalRateFpm: 400 }],
    ['no heading', { ground: 'air', groundSpeedKt: 240, trackDeg: 80 }, { ground: 'air', groundSpeedKt: 240, trackDeg: 80 }],
    ['on the ground, stopped', { ground: 'ground', groundSpeedKt: 0, trueHeadingDeg: 10 }, { ground: 'ground', groundSpeedKt: 0, trueHeadingDeg: 10 }],
    ['ground not known', { ground: 'unknown', groundSpeedKt: 5 }, { ground: 'unknown', groundSpeedKt: 5 }],
  ]
  for (const [about, row, expected] of steps) {
    const flight = await say('first', { aircraftId: id, ...row })
    assert.ok(flight)
    assert.equal(flight.position.observedAt, app.clock.now(), `${about}: not accepted`)
    assert.deepEqual(motion(flight.position), expected, about)
    check.sample()
    await app.advance(2000)
  }

  // Two sources in turn, each with half of the picture. Every position is one source's report, whole.
  const other = aircraft(2)
  const says = {
    first: { ground: 'air', altBaroFt: 2000, groundSpeedKt: 140 },
    second: { ground: 'unknown', altGeomHaeFt: 2150, trackDeg: 120, trueHeadingDeg: 123, geomRateFpm: -700 },
  } as const
  const expected = {
    first: { ground: 'air', altBaroFt: 2000, groundSpeedKt: 140 },
    second: { ground: 'unknown', altGeomHaeFt: 2150, trackDeg: 120, trueHeadingDeg: 123, verticalRateFpm: -700 },
  }
  const places = { first: placeM(0, 5000), second: placeM(30, 5000) }
  const winners = new Set<string>()
  const start = app.clock.now()
  for (let step = 0; step < 40; step++) {
    // 'first' is silent from the 10th to the 20th second.
    const silent = step >= 10 && step < 20
    for (const voice of silent ? ['second'] as const : ['first', 'second'] as const) {
      const flight = await say(voice, { aircraftId: other, ...places[voice], ...says[voice] }, voice === 'first' ? 0 : 300)
      assert.ok(flight)
      const from = flight.position.source as 'first' | 'second'
      winners.add(from)
      assert.deepEqual(motion(flight.position), expected[from], `${app.clock.now() - start} ms: mixed`)
      assert.ok(Math.abs(flight.position.lon - places[from].lon) < 1e-9, 'the place is from another source')
      check.sample()
    }
    await app.advance(1000)
  }
  assert.deepEqual([...winners].sort(), ['first', 'second'], 'both must have been shown')
})

acceptance('MRG-5', 'reports that are too far away or too old are dropped', { samples: 12 }, async (check) => {
  const { app, say } = await twoVoices(check)
  const reachM = testPack('testfield').range.feedNm * 1852
  await app.advance(70_000)
  const cases: [n: number, row: Partial<PositionReport>, ageMs: number, kept: boolean, about: string][] = [
    [1, placeM(reachM * 1.2), 0, true, '20% beyond the range'],
    [2, placeM(reachM * 1.3), 0, false, '30% beyond the range'],
    [3, placeM(0, -reachM * 1.2), 0, true, '20% beyond it to the south'],
    [4, placeM(0, -reachM * 1.3), 0, false, '30% beyond it to the south'],
    [5, placeM(0), 59_000, true, '59 s old'],
    [6, placeM(0), 61_000, false, '61 s old'],
    [7, { ...placeM(0), lat: 91 }, 0, false, 'no such latitude'],
    [8, { ...placeM(0), lon: 181 }, 0, false, 'no such longitude'],
  ]
  for (const [n, row, ageMs, kept, about] of cases) {
    const flight = await say('first', { aircraftId: aircraft(n), ...row }, ageMs)
    assert.equal(flight !== undefined, kept, about)
    check.sample()
  }
  mustHave(app, aircraft(1), 'after the others')

  // Dropped as a whole: it does not say who the aircraft is either.
  const known = aircraft(9)
  await say('first', { aircraftId: known, callsign: 'TST123' })
  for (const voice of ['first', 'second'] as const) {
    for (const [row, ageMs, about] of [[placeM(reachM * 1.3), 0, 'too far away'], [placeM(0), 61_000, 'too old']] as const) {
      await app.advance(1000)
      const flight = await say(voice, { aircraftId: known, callsign: 'TST999', registration: 'N999XX', ...row }, ageMs)
      assert.deepEqual([flight?.callsign?.value, flight?.registration], ['TST123', undefined], `${about}, from ${voice}: its identity was taken`)
      check.sample()
    }
  }
})
