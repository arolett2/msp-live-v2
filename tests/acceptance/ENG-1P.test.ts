// ENG-1P, private: the old rule tests that run on recordings. The recordings and the old rules are read through OLD_APP.
// Nothing of a recording is written here, not even which flights are in it: each case is found by what it shows.
import assert from 'node:assert/strict'
import { callsignAt, createEngine, indexSchedule, kindOf, legDirectionAt, resolveFlight, splitLegs } from '@msp-live/engine'
import type { MovementSample } from '@msp-live/engine'
import type { AircraftId, AirportPack, IdentityFacts, Movement, Ms, PositionReport, ScheduleRow } from '@msp-live/model'
import { createMerge } from '@msp-live/server'
import { acceptance, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { accepted, follow, given, inputOf, placeIn, statusOf, takeoffOf } from './support/engine-tracks.ts'
import type { Report, Who } from './support/engine-tracks.ts'
import { createOldRules, oldFault, oldModules } from './support/old-rules.ts'
import { filesIn, lines, readJson, reportFrom, whoIs } from './support/recordings.ts'
import type { FeedRow } from './support/recordings.ts'

const FIXTURES = 'scripts/fixtures', ONLY_RECEIVED = '(these recordings hold only the time received)'
interface Heard { who: Who; report: Report }
const tracksOf = (heard: Heard[]): Map<AircraftId, Heard[]> => {
  const tracks = new Map<AircraftId, Heard[]>()
  for (const h of heard) {
    const track = tracks.get(h.who.id) ?? []
    // The same report comes again in the next reply until there is a newer one.
    if (!track.length || h.report.t > track.at(-1)!.report.t) track.push(h)
    tracks.set(h.who.id, track)
  }
  return tracks
}
// Files of one aircraft, or a few, with feed rows as they were sent.
interface FeedFile { frames: { t: Ms; now: Ms; src: string; ac: FeedRow[] }[] }
const fromFeedFile = (path: string): Heard[] => readJson<FeedFile>(path).frames.flatMap((frame) => frame.ac.flatMap((row) => {
  const report = reportFrom(row, frame.now)
  return report ? [{ who: whoIs(row), report }] : []
}))
type Identity = [hex: string, callsign: string, registration: string, type: string, category: string]
type Compact = [index: number, latE5: number, lonE5: number, altFt: number | null, kt: number | null, track: number | null, fpm: number | null, heading?: number | null, ageS?: number]
const fromCompact = (identity: Identity, row: Compact, t: Ms): Heard => {
  const [hex, flight, r, type, category] = identity, [, lat, lon, alt, kt, track, fpm, heading, age] = row
  const report: Report = { t: Math.round(t - (age ?? 0) * 1000), lat: lat / 1e5, lon: lon / 1e5, ground: alt === -1 ? 'ground' : 'air',
    ...given({ altFt: alt === -1 ? undefined : alt ?? undefined, kt: kt ?? undefined, track: track ?? undefined, fpm: fpm ?? undefined, heading: heading ?? undefined }) }
  return { who: whoIs({ hex, flight, r, t: type, category }), report }
}
interface CompactFile { ac: Identity[]; frames: { t: Ms; r: Compact[] }[]; board?: { t: Ms; rows: [dir: 'a' | 'd', t: Ms, iata: string, city: string, airline: string, code: string, number: number, status: string, gate: string][] } }
const fromCompactFile = (path: string): Heard[] => {
  const { ac, frames } = readJson<CompactFile>(path)
  return frames.flatMap((frame) => frame.r.map((row) => fromCompact(ac[row[0]]!, row, frame.t)))
}

// The new status beside the old one, for every report. The old page set the runway on a timer, just before or just after
// a report was classified; the new order is fixed. So one of the two old answers must be the new one, field by field.
const sameAsBefore = async (check: Check, name: string, pack: AirportPack, tracks: Iterable<Heard[]>): Promise<Movement[]> => {
  const olds = await Promise.all([true, false].map((runwayFirst) => createOldRules(name, { runwayFirst, elevationFt: pack.elevationMslFt })))
  const engine = createEngine(pack), movements = new Map<string, Movement>(), wasMoved: string[] = []
  for (const track of tracks) {
    let high = 0, slowFlyer = false
    for (const [i, { who, report }] of track.entries()) {
      const [moved] = olds.map((old) => old.accept(who, report))
      if (moved) wasMoved.push(`${moved.direction} ${moved.partial} ${moved.notBefore} ${moved.t} ${moved.runway}`)
      engine.accept(inputOf(who, report))
      const status = statusOf(engine, who.id), was = olds.map((old) => old.status(who.id))
      // C-02, the one intended change: flying from the second report in a row at 500 ft or more.
      high = report.ground === 'air' && (report.altFt ?? report.geomFt ?? 0) - pack.elevationMslFt >= 500 ? high + 1 : 0
      if (report.ground === 'ground') slowFlyer = false
      else if (high >= 2 && was[0]!.role === 'ground') slowFlyer = true
      check.sample()
      if (slowFlyer) { assert.notEqual(status.role.value, 'ground'); continue }
      const vehicle = was[0]!.role === 'vehicle', where = `${name}, report ${i} of ${track.length}`
      const either = (field: string, value: unknown, of: (s: (typeof was)[number]) => unknown): void =>
        assert.ok(was.some((s) => of(s) === value || oldFault(field, s, status, report) !== undefined), `${where}: ${field} was ${was.map(of).join(' or ')}, is ${value}`)
      either('role', status.role.value, (s) => s.role)
      either('phase', status.phase.value, (s) => s.phase)
      either('goAround', status.goAround, (s) => s.goAround)
      either('liftedOffHere', status.liftedOffHere, (s) => s.liftedOffHere)
      either('landedHere', status.landedHere, (s) => s.landedHere)
      if (vehicle) continue
      either('takeoff', takeoffOf(status), (s) => s.takeoff)
      either('runway', status.runway.state === 'known' ? `${status.runway.value.name}${status.runway.value.relation === 'likely' ? ', likely' : ''}` : 'unknown',
        (s) => (s.runway ? `${s.runway.name}${s.runway.guess ? ', likely' : ''}` : 'unknown'))
      if (status.takeoff?.liftoff) either('liftoff', `${status.takeoff.liftoff.notBefore}-${status.takeoff.liftoff.notAfter}`, (s) => `${s.liftoff?.notBefore}-${s.liftoff?.notAfter}`)
    }
    for (const m of engine.takeMovements()) movements.set(m.id, m)
  }
  assert.deepEqual([...movements.values()].map((m) => `${m.direction} ${m.partial} ${m.notBefore} ${m.t} ${m.runway}`).sort(), wasMoved.sort(), `${name}: the movements`)
  return [...movements.values()]
}

acceptance('ENG-1P', 'recorded departures roll until they climb, and are recorded once, at least 8 s after the ground flag cleared', { samples: 200 }, async (check) => {
  const pack = testPack('kmsp'), { from } = placeIn(pack)
  const tracks = [...filesIn(FIXTURES, /^departures-.*\.json\.gz$/).flatMap((path) => [...tracksOf(fromCompactFile(path)).values()]),
    ...filesIn(FIXTURES, /^takeoff-.*\.json$/).flatMap((path) => [...tracksOf(fromFeedFile(path)).values()])]
  assert.ok(tracks.length >= 4, 'three departures and one take-off are recorded')
  for (const track of tracks) {
    assert.ok(track.some(({ report }) => report.t % 1000 !== 0), 'the recording has the age of each position')
    const [movement, ...more] = await sameAsBefore(check, 'eng-1p-departure', pack, [track])
    assert.ok(movement && more.length === 0, 'one lift-off'); assert.equal(movement.direction, 'departure'); assert.equal(movement.partial, false)
    assert.equal(movement.callsign, track[0]!.who.callsign)
    const flagCleared = track.find(({ report }) => report.ground === 'air')!.report.t
    assert.ok(movement.t - flagCleared >= 8000, `recorded ${(movement.t - flagCleared) / 1000} s after the flag cleared`)
    const phases: string[] = [], engine = createEngine(pack)
    for (const { who, report } of track) {
      const status = follow(engine, who, [report])
      phases.push(takeoffOf(status))
      if (report.t >= flagCleared && report.t < movement.t) assert.equal(status.phase.value, 'takeoff-roll', 'the flag cleared, the wheels are still down')
      if (status.takeoff?.liftoff) assert.ok(status.takeoff.liftoff.notBefore < status.takeoff.liftoff.notAfter && status.takeoff.liftoff.notAfter - status.takeoff.liftoff.notBefore <= 20_000)
    }
    assert.ok(phases.includes('roll') && phases.includes('airborne') && !phases.includes('rejected') && !phases.includes('climb'), [...new Set(phases)].join(' '))
    // The runway named is the one under the wheels at its last report on it.
    const rolled = track.filter(({ report }) => report.ground === 'ground' && (report.kt ?? 0) > 60).at(-1)!.report
    assert.ok(Math.abs(from(movement.runway!, rolled).across) < 60, `it did not roll on ${movement.runway}`)
  }
})

acceptance('ENG-1P', 'recorded arrivals are never a take-off, and land once, or not at all when the touchdown was not heard', { samples: 200 }, async (check) => {
  const pack = testPack('kmsp'), { from } = placeIn(pack), files = filesIn(FIXTURES, /^arrival-.*\.json$/)
  assert.ok(files.length >= 2)
  for (const path of files) {
    const [track, ...others] = tracksOf(fromFeedFile(path)).values()
    assert.ok(track && others.length === 0)
    const contact = track.find(({ report }) => report.ground === 'ground')!.report, engine = createEngine(pack)
    for (const { who, report } of track) {
      const status = follow(engine, who, [report])
      assert.equal(takeoffOf(status), 'none', `${(report.t - contact.t) / 1000} s from touchdown`)
      if (report.t < contact.t) assert.equal(status.landedHere, false, 'a landing nobody reported')
    }
    const [landing, ...more] = await sameAsBefore(check, 'eng-1p-arrival', pack, [track])
    assert.ok(landing && more.length === 0, 'one landing')
    assert.deepEqual([landing.direction, landing.partial, landing.t, landing.callsign], ['arrival', false, contact.t, track[0]!.who.callsign])
    assert.ok(Math.abs(from(landing.runway!, contact).across) < 60, `it did not land on ${landing.runway}`)
    // The same without its last 45 s in the air: a clip that ends before the gap, and no landing.
    const [part, ...rest] = await sameAsBefore(check, 'eng-1p-gap', pack, [track.filter(({ report }) => report.t >= contact.t || report.t < contact.t - 45_000)])
    assert.ok(part && rest.length === 0, 'one clip')
    assert.deepEqual([part.direction, part.partial, part.runway, part.callsign], ['arrival', true, undefined, track[0]!.who.callsign])
    assert.ok(part.end < contact.t)
  }
})

acceptance('ENG-1P', `two recorded stretches of live traffic get the old status at every report ${ONLY_RECEIVED}`, { samples: 5000, timeoutMs: 60_000 }, async (check) => {
  const files = filesIn(FIXTURES, /^live-.*\.json\.gz$/)
  assert.ok(files.length >= 2)
  for (const path of files) {
    assert.ok(readJson<CompactFile>(path).frames.every((frame) => frame.r.every((row) => row.length === 7)), 'these rows have no age')
    await sameAsBefore(check, 'eng-1p-live', testPack('kmsp'), tracksOf(fromCompactFile(path)).values())
  }
})

const LISTED: Record<string, ScheduleRow['state']> = { 'On Time': 'scheduled', Delayed: 'scheduled', Boarding: 'boarding', Departed: 'departed', Landed: 'landed', 'Arrived at Gate': 'at-gate' }

acceptance('ENG-1P', `a jet in its climb that the listing still calls "Boarding" is a departure, with its gate ${ONLY_RECEIVED}`, { samples: 3 }, (check) => {
  const pack = testPack('kmsp')
  let found = 0
  for (const path of filesIn(FIXTURES, /^live-.*\.json\.gz$/)) {
    const { board } = readJson<CompactFile>(path)
    assert.ok(board)
    const index = indexSchedule(board.rows.map(([dir, scheduledAt, iata, city, airline, airlineCode, flightNumber, statusText, gate], i): ScheduleRow => ({
      rowId: String(i), direction: dir === 'a' ? 'arrival' : 'departure', airlineCode, flightNumber, airline, place: { iata, city }, scheduledAt, statusText, state: LISTED[statusText] ?? 'unknown', ...(gate ? { gate } : {}),
    })))
    for (const track of tracksOf(fromCompactFile(path)).values()) {
      const engine = createEngine(pack)
      for (const { who, report } of track) {
        const status = follow(engine, who, [report]), { id, ...sent } = who
        if (Math.abs(report.t - board.t) > 15 * 60_000 || report.ground === 'ground' || (report.fpm ?? 0) < 1000 || (report.altFt ?? 0) < 3000) continue
        const identity = Object.fromEntries(Object.entries(sent).map(([field, value]) => [field, { value, basis: 'observed', source: 'invented', asOf: report.t }])) as IdentityFacts
        const flight = resolveFlight({ pack, now: Math.max(report.t, board.t), mode: 'live', aircraftId: id, kind: kindOf(who.category), position: accepted(report), identity, held: false, status, callsignShared: false,
          schedule: { state: 'ok', source: 'listing', asOf: board.t, index }, route: { state: 'source-off' } })
        if (flight.schedule.state !== 'known' || flight.schedule.value.row.state !== 'boarding') continue
        const { row, behind } = flight.schedule.value
        assert.equal(row.direction, 'departure')
        assert.deepEqual([flight.phase.value, flight.phase.basis], ['climbing', 'observed'], 'what it does comes first')
        assert.equal(flight.role.value, 'departing')
        assert.equal(behind, true, 'the listing is behind the aircraft')
        assert.ok(row.gate && flight.gate.state === 'known' && flight.gate.value === row.gate && flight.gate.source === 'listing')
        assert.deepEqual(flight.conflicts, [])
        found++
        check.sample()
      }
    }
  }
  assert.ok(found > 0, 'no such moment was found: the recording has one')
})

const HISTORY = `${FIXTURES}/legs-2026-12-12/history`
acceptance('ENG-1P', `a recorded day is cut into the same flights, with the same callsigns and directions ${ONLY_RECEIVED}`, { samples: 1000, timeoutMs: 90_000 }, async (check) => {
  const pack = testPack('kmsp'), old = await (await oldModules('eng-1p-legs')).load('public/js/legs.js')
  const day = new Map<string, (MovementSample & { t: Ms })[]>()
  for (const path of filesIn(HISTORY, /^[\dT-]+\.ndjson\.gz$/)) {
    const identities = new Map<number, Identity>()
    for await (const line of lines<{ d?: [number, ...Identity]; t?: Ms; s?: number; r?: Compact[] }>(path)) {
      if (line.d) { const [index, ...identity] = line.d; identities.set(index, identity) }
      if (line.t === undefined || line.s) continue
      for (const row of line.r ?? []) {
        const { who, report } = fromCompact(identities.get(row[0])!, row, line.t)
        const track = day.get(who.id) ?? []
        track.push({ t: report.t, lat: report.lat, lon: report.lon, onGround: report.ground === 'ground', groundSpeedKt: report.kt ?? 0, ...given({ altFt: report.altFt, verticalRateFpm: report.fpm, callsign: who.callsign }) })
        day.set(who.id, track)
      }
    }
  }
  assert.ok(day.size >= 2)
  const how = (x: { t: Ms; how: string } | undefined | null): string => (x ? `${x.how} ${x.t}` : 'no')
  let returns = 0, unseen = 0, renamed = 0
  for (const [id, track] of day) {
    const were = old.splitLegs(id, track.map((o) => ({ t: o.t, lat: o.lat, lon: o.lon, onGround: o.onGround, alt: o.altFt ?? null, gs: o.groundSpeedKt, vs: o.verticalRateFpm, cs: o.callsign ?? '' })))
    const legs = splitLegs(id as AircraftId, track, pack)
    assert.equal(legs.length, were.length, `flights of one aircraft`)
    legs.forEach((leg, i) => {
      const was = were[i]
      assert.deepEqual(
        [leg.start, leg.end, leg.reports, leg.startReason, leg.endReason, leg.callsign ?? null, leg.callsigns, leg.gaps, leg.uncertain, how(leg.departedHere), how(leg.arrivedHere),
          leg.liftoffs.map((e) => [e.t, e.notBefore, e.here]), leg.landings.map((e) => [e.t, e.notBefore, e.here])],
        [was.start, was.end, was.n, was.startReason, was.endReason, was.callsign, was.callsigns.map((c: { t: Ms; cs: string }) => ({ t: c.t, callsign: c.cs })), was.gaps, was.uncertain, how(was.departedMsp), how(was.arrivedMsp),
          was.lifts.map((e: { t: Ms; t0: Ms; msp: boolean }) => [e.t, e.t0, e.msp]), was.lands.map((e: { t: Ms; t0: Ms; msp: boolean }) => [e.t, e.t0, e.msp])])
      const direction: Record<string, string> = { arr: 'arrival', dep: 'departure', both: 'both' }
      for (let t = leg.start; t <= leg.end; t += 10_000) {
        const sent = old.callsignAt(was, t)
        assert.deepEqual(callsignAt(leg, t), sent ? { callsign: sent.cs, inferred: sent.inferred } : undefined)
        for (const observedOnly of [false, true]) assert.equal(legDirectionAt(leg, t, { observedOnly }), direction[old.legDirectionAt(was, t, { inferred: !observedOnly })])
        check.sample()
      }
      const before = legs[i - 1]
      if (before && leg.startReason === 'gap' && leg.callsign === before.callsign && before.departedHere && leg.arrivedHere) {
        if (before.departedHere.how === 'observed' && leg.arrivedHere.how === 'observed') { returns++; assert.equal(leg.liftoffs.length, 0, 'the morning lift-off is not of the way back') }
        if (before.departedHere.how === 'inferred' && leg.arrivedHere.how === 'inferred') unseen++
      }
      if (before && leg.startReason === 'turnaround' && leg.callsign !== before.callsign && !leg.uncertain.boundary) renamed++
    })
  }
  // What the old test pointed out in this recording.
  assert.ok(returns >= 1, 'out and back under one callsign, 2.5 hours apart'); assert.ok(unseen >= 1, 'a flight whose lift-off and landing were not heard'); assert.ok(renamed >= 1, 'a new callsign at the gate')
})

// ---------------------------------------------------------------- jumps

// Every report that is new must be accepted: nothing recorded is a jump. One merge for each feed, because a feed's own
// reports are what the step judges, and two feeds in one merge would drop reports for other reasons.
const noJumps = async (check: Check, pack: AirportPack, frames: AsyncIterable<{ src: string; now: Ms; received: Ms; heard: Heard[] }> | Iterable<{ src: string; now: Ms; received: Ms; heard: Heard[] }>): Promise<void> => {
  const { center } = placeIn(pack), cos = Math.cos((center.lat * Math.PI) / 180)
  const merges = new Map<string, { merge: ReturnType<typeof createMerge>; latest: Map<AircraftId, Ms> }>()
  let refused = 0, given_ = 0
  for await (const { src, now, received, heard } of frames) {
    let feed = merges.get(src)
    if (!feed) {
      merges.set(src, (feed = { merge: createMerge({ pack, priority: [src] }), latest: new Map() }))
      feed.merge.setStandings([{ id: src, mode: 'poll', provides: ['positions'], partial: false, active: true, working: true }], received)
    }
    const { merge, latest } = feed, expected = new Set<AircraftId>()
    for (const { who: { id }, report } of heard) {
      const nm = Math.hypot((report.lat - center.lat) * 60, (report.lon - center.lon) * 60 * cos)
      // Left to the rules before this one: positions near the 60 s limit, far away, or less than a second newer than the
      // last, where the correction of the feed's clock can turn the order round.
      if (now - report.t > 55_000 || nm > pack.range.feedNm || report.t < (latest.get(id) ?? -Infinity) + 1000) continue
      expected.add(id); latest.set(id, report.t)
    }
    const positions = heard.map(({ who: { id, ...identity }, report }): PositionReport => ({
      aircraftId: id, observedAt: report.t, lat: report.lat, lon: report.lon, ground: report.ground, method: 'adsb', ...identity,
      ...given({ altBaroFt: report.altFt, altGeomHaeFt: report.geomFt, groundSpeedKt: report.kt, trackDeg: report.track, trueHeadingDeg: report.heading, baroRateFpm: report.fpm }) }))
    const events = merge.batch({ source: src, mode: 'poll', receivedAt: received, batch: { providerNow: now, positions } })
    const taken = new Set(events.flatMap((event) => (event.type === 'accepted' ? [event.track.aircraftId] : [])))
    for (const id of expected) { given_++; if (!taken.has(id)) refused++ }
  }
  assert.equal(refused, 0, `${refused} of ${given_} new reports were not accepted`)
  check.sample(given_)
}
const MORNING = 'data/recordings/raw-2026-12-11-am.ndjson.gz'

acceptance('ENG-1P', 'no recorded report is rejected as a jump', { samples: 40_000, timeoutMs: 120_000 }, async (check) => {
  const pack = testPack('kmsp')
  for (const path of [...filesIn(FIXTURES, /^arrival-.*\.json$/), ...filesIn(FIXTURES, /^takeoff-.*\.json$/)]) {
    await noJumps(check, pack, readJson<FeedFile>(path).frames.map(({ src, now, t, ac }) => ({ src, now, received: Math.max(t, now), heard: ac.flatMap((row) => { const report = reportFrom(row, now); return report ? [{ who: whoIs(row), report }] : [] }) })))
  }
  for (const path of filesIn(FIXTURES, /^departures-.*\.json\.gz$/)) {
    const { ac, frames } = readJson<CompactFile>(path)
    await noJumps(check, pack, frames.map(({ t, r }) => ({ src: 'feed', now: t, received: t, heard: r.map((row) => fromCompact(ac[row[0]]!, row, t)) })))
  }
  // And the first two hours of a whole morning, everything the two feeds sent.
  await noJumps(check, pack, (async function* () {
    let first: Ms | undefined
    for await (const { src, now, t, ac } of lines<{ src: string; now: Ms; t: Ms; ac: FeedRow[] }>(MORNING)) {
      first ??= t
      if (t - first > 2 * 3_600_000) return
      yield { src, now, received: Math.max(t, now), heard: ac.flatMap((row) => { const report = reportFrom(row, now); return report ? [{ who: whoIs(row), report }] : [] }) }
    }
  })())
})

acceptance('ENG-1P', `nor is one from the live stretches and the scored recording ${ONLY_RECEIVED}`, { samples: 100_000, timeoutMs: 60_000 }, async (check) => {
  const pack = testPack('kmsp')
  for (const path of filesIn(FIXTURES, /^live-.*\.json\.gz$/)) {
    const { ac, frames } = readJson<CompactFile>(path)
    await noJumps(check, pack, frames.map(({ t, r }) => ({ src: 'feed', now: t, received: t, heard: r.map((row) => fromCompact(ac[row[0]]!, row, t)) })))
  }
  for (const path of filesIn(FIXTURES, /^classify-real-.*\.json\.gz$/)) {
    const { t0, flights } = readJson<{ t0: Ms; flights: { hex: string; s: [second: number, lat: number, lon: number, altFt: number | null, kt: number, track: number, fpm: number, onGround: number][] }[] }>(path)
    const replies = new Map<Ms, Heard[]>()
    for (const { hex, s } of flights) for (const [second, lat, lon, altFt, kt, track, fpm, onGround] of s) {
      const t = t0 + Math.round(second * 1000), heard = replies.get(t) ?? []
      heard.push({ who: whoIs({ hex }), report: { t, lat, lon, ground: onGround ? 'ground' : 'air', kt, track, fpm, ...given({ altFt: onGround ? undefined : altFt ?? undefined }) } })
      replies.set(t, heard)
    }
    await noJumps(check, pack, [...replies].sort(([a], [b]) => a - b).map(([t, heard]) => ({ src: 'feed', now: t, received: t, heard })))
  }
})
