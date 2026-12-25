// SPEC section 7, "Positions" and "When an aircraft disappears", clause by clause and without a scheduler. The MRG
// tests prove the same through the whole server.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { KT_MS, M_PER_DEG, emergencyOf } from '@msp-live/model'
import type { AircraftId, Ms, PositionReport } from '@msp-live/model'
import { createMerge } from '../src/merge.ts'
import type { MergeEvent, MergeSettings, Track } from '../src/merge.ts'
import { loadPack } from '../src/plugins.ts'
import type { SourceStanding } from '../src/scheduler.ts'

const pack = loadPack(join(import.meta.dirname, '../../../airports/testfield'))
const T: Ms = Date.UTC(2026, 0, 15, 18)
const S = 1000
const ID: AircraftId = 'icao:a00001', OTHER: AircraftId = 'icao:a00002'

const east = (metres: number) => ({ lat: pack.center.lat, lon: pack.center.lon + metres / (M_PER_DEG * Math.cos(pack.center.lat * Math.PI / 180)) })
const row = (at: Ms, more: Partial<PositionReport> = {}): PositionReport =>
  ({ aircraftId: ID, observedAt: T + at, ...east(at / 1000 * 50), ground: 'air', method: 'adsb', groundSpeedKt: 50 / KT_MS, ...more })

type Source = Partial<SourceStanding> & { id: string }
// `at` is in ms after T everywhere. Every source works until `standings` says otherwise.
const setUp = (sources: Source[], options: { priority?: string[]; settings?: Partial<MergeSettings>; tracks?: Track[] } = {}) => {
  const merge = createMerge({ pack, priority: options.priority ?? sources.map(({ id }) => id), ...options })
  const known = new Map(sources.map((source): [string, SourceStanding] => [source.id, { mode: 'poll', provides: ['positions'], partial: false, active: true, working: true, ...source }]))
  const mode = (source: string) => known.get(source)!.mode as 'poll' | 'stream'
  const self = {
    merge,
    works: (at: Ms, change: Record<string, boolean>) => {
      for (const [id, working] of Object.entries(change)) known.set(id, { ...known.get(id)!, working })
      return merge.setStandings([...known.values()], T + at)
    },
    // The provider's clock is right unless `providerNow` (after T) says otherwise.
    say: (at: Ms, source: string, rows: PositionReport[], providerNow = at) =>
      merge.batch({ source, mode: mode(source), receivedAt: T + at, batch: { providerNow: T + providerNow, positions: rows } }),
    tick: (at: Ms) => merge.tick(T + at),
    track: (id: AircraftId = ID) => merge.tracks().get(id),
    from: (id: AircraftId = ID) => merge.tracks().get(id)?.position.source,
    seen: (id: AircraftId = ID) => { const track = merge.tracks().get(id); return track && track.position.observedAt - T },
  }
  self.works(0, {})
  return self
}
const kinds = (events: MergeEvent[]) => events.map((event) => event.type)
// Ticks each second from `from`; gives the second at which the aircraft was gone, or undefined.
const goneAt = (merged: ReturnType<typeof setUp>, from: Ms, to: Ms, each: (at: Ms) => void = () => {}): Ms | undefined => {
  for (let at = from; at <= to; at += S) {
    each(at)
    merged.tick(at)
    if (!merged.track()) return at
  }
  return undefined
}

// ---------------------------------------------------------------- validate and order

test('dropped: over 60 s old, over 125% of the range, or not a place', () => {
  const m = setUp([{ id: 'a' }])
  const reach = pack.range.feedNm * 1852
  const cases: [PositionReport, boolean][] = [
    [row(40 * S), true], [row(39_999), false],
    [row(100 * S, east(reach * 1.24)), true], [row(100 * S, east(reach * 1.26)), false],
    [row(100 * S, { lat: NaN }), false], [row(100 * S, { lon: Infinity }), false],
  ]
  for (const [i, [report, kept]] of cases.entries()) {
    const aircraftId: AircraftId = `icao:b0000${i}`
    m.say(100 * S, 'a', [{ ...report, aircraftId }])
    assert.equal(m.merge.tracks().has(aircraftId), kept, `case ${i}`)
  }
})

test('an older report is never accepted, nor one of the same time from the same source', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  assert.deepEqual(kinds(m.say(5 * S, 'a', [row(4 * S)])), ['accepted'])
  assert.deepEqual(m.say(6 * S, 'a', [row(3 * S)]), [])
  assert.deepEqual(m.say(6 * S, 'a', [row(4 * S, east(500))]), [])
  assert.equal(m.seen(), 4 * S)
})

test('the same report again changes nothing, though its age is rounded to a tenth of a second', () => {
  const m = setUp([{ id: 'a' }])
  m.say(1 * S, 'a', [row(0)])
  const before = m.track()
  for (const [at, shift] of [[3, 100], [5, -100], [7, 60]] as const) assert.deepEqual(m.say(at * S, 'a', [{ ...row(0), observedAt: T + shift }]), [])
  assert.equal(m.track(), before)
  // Standing still is not the same as being repeated.
  assert.deepEqual(kinds(m.say(9 * S, 'a', [{ ...row(0), observedAt: T + 8 * S }])), ['accepted'])
  assert.equal(m.track()!.position.movedAt, T)
})

test('a copy repeated by a provider with a fast clock grows old, goes, and does not come back', () => {
  const m = setUp([{ id: 'a' }])
  const copy = [row(0, { observedAt: T + 599 * S })]
  m.say(0, 'a', copy, 600 * S)
  assert.equal(m.seen(), -1 * S)
  let gone: Ms | undefined
  for (let at = 2 * S; at <= 400 * S; at += 2 * S) {
    m.say(at, 'a', copy, 600 * S)
    if (!m.track()) gone ??= at
    else assert.ok(gone === undefined && m.seen() === -1 * S, `back or renewed at ${at}`)
  }
  assert.equal(gone, 90 * S) // too old from 60 s on, and 30 s of answers without it
})

test('a late old report does not bring a removed aircraft back', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  m.say(0, 'a', [row(0)])
  m.say(2 * S, 'a', [])
  m.say(32 * S, 'a', [])
  assert.equal(m.track(), undefined)
  assert.deepEqual(m.say(33 * S, 'b', [row(-5 * S)]), [])
  assert.equal(m.track(), undefined)
  assert.deepEqual(kinds(m.say(35 * S, 'b', [row(34 * S)])), ['accepted'])
})

test('a copy from the plugin\'s own cache is as old as it was when it was read, plus the wait', () => {
  const { merge } = setUp([{ id: 'a' }])
  merge.batch({ source: 'a', mode: 'poll', receivedAt: T + 20 * S, batch: { readAt: T + 10 * S, providerNow: T + 40 * S, positions: [row(39 * S)] } })
  assert.deepEqual([merge.tracks().get(ID)!.position.observedAt - T, merge.tracks().get(ID)!.position.receivedAt - T], [9 * S, 20 * S])
  assert.equal(merge.clockSuspect('a'), true)
  assert.equal(merge.clockSuspect('nobody'), false)
})

// ---------------------------------------------------------------- choosing a source

test('another source takes over with a report 4 s newer, not sooner', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  m.say(1 * S, 'a', [row(1 * S)])
  assert.deepEqual(m.say(4_999, 'b', [row(4_999)]), [])
  assert.deepEqual(kinds(m.say(5 * S, 'b', [row(5 * S)])), ['accepted'])
  assert.equal(m.from(), 'b')
})

test('a better source takes over after 10 s of good reports, and a silence of 60 s starts them again', () => {
  const m = setUp([{ id: 'good' }, { id: 'poor' }])
  const both = (from: number, to: number) => {
    let won: number | undefined
    for (let s = from; s <= to; s++) {
      m.say(s * S, 'poor', [row(s * S - 500)])
      m.say(s * S, 'good', [row(s * S - 400)])
      if (m.from() === 'good') won ??= s
    }
    return won
  }
  m.say(0, 'poor', [row(0)])
  assert.equal(both(1, 20), 11)
  for (let s = 21; s < 80; s++) m.say(s * S, 'poor', [row(s * S)])
  assert.equal(m.from(), 'poor')
  assert.equal(both(80, 100), 90)
})

test('a better source does not win with an older report', () => {
  const m = setUp([{ id: 'good' }, { id: 'poor' }])
  m.say(0, 'poor', [row(0)])
  for (let s = 1; s <= 20; s++) {
    m.say(s * S, 'poor', [row(s * S)])
    m.say(s * S, 'good', [row(s * S - 500)])
    assert.equal(m.from(), 'poor')
  }
})

test('rank: direct reception, then the list, then the id', () => {
  // Which of two sources has the aircraft after 15 s, when the other one began.
  const winner = (first: [string, PositionReport['method']], second: [string, PositionReport['method']], priority: string[]) => {
    const m = setUp([{ id: first[0] }, { id: second[0] }], { priority })
    for (let s = 0; s <= 15; s++) for (const [i, [id, method]] of [first, second].entries()) m.say(s * S + i, id, [row(s * S + i, { method: method! })])
    return m.from()
  }
  assert.equal(winner(['a', 'mlat'], ['b', 'adsr'], ['a', 'b']), 'b')
  assert.equal(winner(['a', 'adsb'], ['b', 'adsb'], ['b', 'a']), 'b')
  assert.equal(winner(['a', 'adsb'], ['b', 'adsr'], ['a', 'b']), 'a')
  assert.equal(winner(['a', 'adsb'], ['b', 'adsb'], ['b']), 'b', 'listed before not listed')
  assert.equal(winner(['b', 'adsb'], ['a', 'adsb'], []), 'a')
  assert.equal(winner(['a', 'adsb'], ['b', 'adsb'], []), 'a')
  assert.equal(winner(['a', 'tisb'], ['b', 'other'], ['a', 'b']), 'a', 'neither is direct')
})

test('a source that is received directly only now and then does not win and lose the aircraft each time', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  const from: (string | undefined)[] = []
  for (let s = 0; s < 60; s++) {
    m.say(s * S, 'a', [row(s * S, { method: s % 2 ? 'mlat' : 'adsb' })])
    m.say(s * S + 1, 'b', [row(s * S + 1)])
    if (from.at(-1) !== m.from()) from.push(m.from())
  }
  assert.deepEqual(from, ['a', 'b'])
})

test('a better source wins though the way it receives the aircraft changes, when it is better either way', () => {
  const m = setUp([{ id: 'pref' }, { id: 'other' }])
  let won: number | undefined
  for (let s = 0; s <= 30; s++) {
    m.say(s * S, 'other', [row(s * S - 500, { method: 'mlat' })])
    if (s > 0) m.say(s * S + 1, 'pref', [row(s * S, { method: s % 16 < 8 ? 'mlat' : 'adsb' })])
    if (m.from() === 'pref') won ??= s
  }
  assert.equal(won, 11)
})

test('the limits come from the settings', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }], { settings: { switchAfterMs: 1 * S, jumpExcessM: 100, removeAfterMs: 5 * S } })
  m.say(0, 'a', [row(0)])
  assert.deepEqual(kinds(m.say(1 * S, 'b', [row(1 * S)])), ['accepted'])
  assert.deepEqual(m.say(2 * S, 'b', [row(2 * S, east(100 + 200))]), [])
  m.say(3 * S, 'a', []); m.say(3 * S, 'b', [])
  assert.equal(goneAt(m, 4 * S, 20 * S), 8 * S)
})

// ---------------------------------------------------------------- jumps

test('a jump is rejected, and accepted when the next report of that source agrees', () => {
  const m = setUp([{ id: 'a' }])
  const at = (s: number, metres: number) => m.say(s * S, 'a', [row(s * S, east(metres))]).length === 1
  assert.equal(at(0, 0), true)
  assert.equal(at(2, 10_099), true, '50 m/s for 2 s and 10 km')
  assert.equal(at(4, 0), true)
  assert.equal(at(6, 10_101), false)
  assert.equal(at(8, 200), true, 'back in place')
  assert.equal(at(10, 10_500), false, 'an earlier jump confirms nothing')
  assert.equal(at(12, -30_000), false, 'does not agree')
  assert.equal(at(14, -30_000), true)
})

test('the same wild report again confirms nothing', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0)])
  const wild = row(2 * S, east(40_000))
  assert.deepEqual(m.say(2 * S, 'a', [wild]), [])
  assert.deepEqual(m.say(4 * S, 'a', [{ ...wild, observedAt: wild.observedAt + 80 }]), [])
  assert.deepEqual(kinds(m.say(6 * S, 'a', [row(6 * S, east(40_000))])), ['accepted'])
})

test('the faster of the two reported speeds counts; without any, 10 km is all', () => {
  const m = setUp([{ id: 'a' }])
  const pair = (n: number, before: number | undefined, after: number | undefined, metres: number) => {
    const at = (s: number, knots: number | undefined, place: number) => {
      const { groundSpeedKt: _, ...rest } = row(s * S, { aircraftId: `icao:c0000${n}`, ...east(place) })
      return m.say(s * S, 'a', [{ ...rest, ...(knots === undefined ? {} : { groundSpeedKt: knots }) }]).some((event) => event.type === 'accepted')
    }
    return at(n * 100, before, 0) && at(n * 100 + 50, after, metres)
  }
  const fast = 200 / KT_MS // 10 km in 50 s
  assert.deepEqual([pair(1, fast, 0, 19_990), pair(2, 0, fast, 19_990), pair(3, fast, 0, 20_010), pair(4, undefined, undefined, 9_990), pair(5, undefined, undefined, 10_010)], [true, true, false, true, false])
})

// ---------------------------------------------------------------- motion and identity

test('a position is one report, whole: nothing is kept from the one before, and zero is a value', () => {
  const m = setUp([{ id: 'a' }])
  m.say(1 * S, 'a', [row(0, { altBaroFt: 5000, altGeomHaeFt: 5100, trackDeg: 90, trueHeadingDeg: 91, baroRateFpm: -500, geomRateFpm: -450 })])
  assert.deepEqual(m.track()!.position, {
    observedAt: T, receivedAt: T + 1 * S, movedAt: T, source: 'a', method: 'adsb', ...east(0), ground: 'air',
    altBaroFt: 5000, altGeomHaeFt: 5100, groundSpeedKt: 50 / KT_MS, trackDeg: 90, trueHeadingDeg: 91, verticalRateFpm: -500,
  })
  m.say(3 * S, 'a', [{ aircraftId: ID, observedAt: T + 2 * S, ...east(0), ground: 'unknown', altBaroFt: 0, groundSpeedKt: 0, trackDeg: 0, baroRateFpm: 0, geomRateFpm: 64 }])
  assert.deepEqual(m.track()!.position, {
    observedAt: T + 2 * S, receivedAt: T + 3 * S, movedAt: T, source: 'a', method: 'other', ...east(0), ground: 'unknown',
    altBaroFt: 0, groundSpeedKt: 0, trackDeg: 0, verticalRateFpm: 0,
  })
})

test('identity: an empty field erases nothing, a new callsign replaces, and the engine gets what is known', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0, { callsign: 'TST1', typeCode: 'A321', category: 'A3' })])
  const [event] = m.say(2 * S, 'a', [row(2 * S, { callsign: '' })])
  assert.ok(event?.type === 'accepted')
  assert.deepEqual(event.input, { aircraftId: ID, report: m.track()!.position, identity: { callsign: 'TST1', typeCode: 'A321', category: 'A3' } })
  m.say(4 * S, 'a', [row(4 * S, { callsign: 'TST2' })])
  m.say(6 * S, 'a', [row(6 * S, { callsign: 'TST2' })])
  assert.deepEqual(m.track()!.identity.callsign, { value: 'TST2', basis: 'reported', source: 'a', asOf: T + 4 * S })
  assert.equal(m.track()!.identity.typeCode!.asOf, T)
})

test('identity comes from reports that do not win the position too, as an update without a report', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  m.say(2 * S, 'a', [row(2 * S, { callsign: 'TST1' })])
  const before = m.track()!
  const events = m.say(3 * S, 'b', [row(1 * S, { registration: 'N1', category: 'C2' })])
  assert.deepEqual(kinds(events), ['updated'])
  const after = m.track()!
  assert.deepEqual([after.position, after.identity.registration?.source, after.kind], [before.position, 'b', 'vehicle'])
  assert.deepEqual([before.identity.registration, before.kind], [undefined, 'jet'], 'a track is replaced, never changed')
  // Older than what is known.
  assert.deepEqual(m.say(4 * S, 'b', [row(1_500, { callsign: 'OLD' })]), [])
  // The position is the same; the callsign is news.
  assert.deepEqual(kinds(m.say(5 * S, 'a', [row(2 * S, { callsign: 'TST9' })])), ['updated'])
  assert.equal(m.track()!.identity.callsign!.value, 'TST9')
})

test('identity: a late report does not bring back what the same source said before', () => {
  const m = setUp([{ id: 'a' }])
  for (const s of [0, 10]) m.say(s * S, 'a', [row(s * S, { callsign: 'TST2' })])
  m.say(12 * S, 'a', [row(5 * S, { callsign: 'TST1' })])
  assert.equal(m.track()!.identity.callsign!.value, 'TST2')
})

test('identity: a new value from a source that runs behind is shown once its report is the newest', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  for (let s = 2; s <= 20; s++) {
    m.say(s * S, 'a', [row(s * S, s <= 11 ? { callsign: 'OLD1' } : {})])
    m.say(s * S + 1, 'b', [row((s - 2) * S, { callsign: s - 2 < 9 ? 'OLD1' : 'NEW2' })])
    assert.equal(m.track()!.identity.callsign!.value, s - 2 < 11 ? 'OLD1' : 'NEW2', `at ${s} s`)
  }
})

test('two sources that disagree, each now and then a little behind the other, do not either', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  let changes = 0, before: string | undefined
  for (let s = 1; s <= 200; s++) {
    m.say(s * S, 'a', [row(s * S - (s * 7) % 5 * 100, { typeCode: 'A321' })])
    m.say(s * S + 1, 'b', [row(s * S - (s * 3) % 5 * 100, { typeCode: 'A21N' })])
    const type = m.track()!.identity.typeCode!.value
    if (type !== before) changes++
    before = type
  }
  assert.ok(changes <= 3, `${changes} changes`) // the first value, and one for each source at most
})

test('two sources that disagree do not change a field back and forth', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  const types: (string | undefined)[] = []
  const listen = (from: number, to: number, a: string | undefined, b: string) => {
    for (let s = from; s < to; s++) {
      if (a) m.say(s * S, 'a', [row(s * S, { typeCode: a })])
      m.say(s * S + 1, 'b', [row(s * S + 1, { typeCode: b })])
      const type = m.track()!.identity.typeCode?.value
      if (types.at(-1) !== type) types.push(type)
    }
  }
  listen(0, 20, 'A321', 'A21N')
  assert.deepEqual(types, ['A21N'])
  listen(20, 40, 'B738', 'A21N') // a new value is news
  assert.deepEqual(types, ['A21N', 'B738'])
  listen(40, 95, undefined, 'A21N')
  assert.deepEqual(types, ['A21N', 'B738'])
  listen(95, 105, undefined, 'A21N') // nobody has said the other for a minute
  assert.deepEqual(types, ['A21N', 'B738', 'A21N'])
})

test('identity: an emergency code that never comes again was only dialled in passing', () => {
  for (const [last, stays] of [[1, false], [10, false], [11, true]] as const) {
    const m = setUp([{ id: 'a' }]), code = () => m.track()?.identity.squawk?.value, calls = () => emergencyOf({ ...m.track()!.identity, position: m.track()!.position }) !== undefined
    m.say(0, 'a', [row(0, { squawk: '1200' })])
    for (let s = 1; s <= 60; s++) {
      m.say(s * S, 'a', [row(s * S, s <= last ? { squawk: '7700' } : {})])
      if (!stays) assert.equal(calls(), false, `${s} s`)
    }
    assert.deepEqual([code(), calls()], stays ? ['7700', true] : [undefined, false], `last sent at ${last} s`)
  }
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0, { squawk: '1200' })])
  for (let s = 1; s <= 60; s++) m.say(s * S, 'a', [row(s * S)])
  assert.equal(m.track()!.identity.squawk?.value, '1200', 'any other code stays, as the other fields do')
})

test('the kind follows the category', () => {
  const m = setUp([{ id: 'a' }])
  const expected = { C1: 'vehicle', C2: 'vehicle', C3: 'jet', A7: 'heli', A1: 'light', B1: 'light', B4: 'light', A2: 'jet', A5: 'jet' }
  for (const [category, kind] of Object.entries(expected)) {
    m.say(0, 'a', [row(0, { category })].map((report) => ({ ...report, aircraftId: `local:a:${category}` })))
    assert.equal(m.track(`local:a:${category}`)?.kind, kind, category)
  }
})

// ---------------------------------------------------------------- disappearing

test('removed 30 s after the first good answer without it, and not before; one answer with it starts again', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0)])
  m.say(2 * S, 'a', [])
  m.tick(31 * S)
  m.say(31_500, 'a', [row(31_500)])
  m.say(33 * S, 'a', [])
  assert.ok(m.track())
  assert.deepEqual(m.tick(62_999), [])
  assert.deepEqual(m.tick(63 * S), [{ type: 'removed', aircraftId: ID }])
  assert.equal(m.merge.tracks().size, 0)
})

test('an answer that lists it on the very second it would go keeps it', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0)])
  m.say(2 * S, 'a', [])
  assert.deepEqual(kinds(m.say(32 * S, 'a', [row(32 * S)])), ['accepted'])
})

test('every working source must agree', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  for (let s = 0; s <= 60; s += 2) { m.say(s * S, 'a', s === 0 ? [row(0)] : []); m.say(s * S, 'b', [row(s * S)]) }
  assert.ok(m.track())
  m.say(62 * S, 'b', [])
  assert.equal(goneAt(m, 63 * S, 120 * S), 92 * S)
})

test('a batch without positions says nothing about any aircraft', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0)])
  m.merge.batch({ source: 'a', mode: 'poll', receivedAt: T + 2 * S, batch: {} })
  assert.equal(goneAt(m, 3 * S, 50 * S), undefined)
})

test('its source fails: another full source decides', () => {
  const m = setUp([{ id: 'a' }, { id: 'b' }])
  m.say(0, 'a', [row(0)]); m.say(0, 'b', [])
  assert.deepEqual(m.works(2 * S, { a: false }), [])
  assert.equal(goneAt(m, 3 * S, 60 * S, (at) => { if (m.track()) assert.equal(m.track()!.held, false); m.say(at, 'b', []) }), 32 * S)
})

test('nobody works: held for as long as it takes, and the countdown goes on where it stopped', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0), row(0, { aircraftId: OTHER })])
  m.say(2 * S, 'a', [row(2 * S, { aircraftId: OTHER })])
  const events = m.works(22 * S, { a: false })
  assert.deepEqual(kinds(events), ['updated', 'updated'])
  assert.ok(m.track()!.held && m.track(OTHER)!.held)
  assert.equal(goneAt(m, 23 * S, 1800 * S), undefined)
  assert.deepEqual(kinds(m.works(1801 * S, { a: true })), ['updated', 'updated'])
  m.say(1801 * S, 'a', [])
  assert.equal(goneAt(m, 1802 * S, 1900 * S), 1811 * S)
  assert.ok(m.track(OTHER))
  m.tick(1830 * S)
  assert.ok(m.track(OTHER))
  m.tick(1831 * S)
  assert.equal(m.track(OTHER), undefined)
})

test('a partial source never decides for another\'s aircraft: held at most 10 min while only it works', () => {
  const m = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  m.say(0, 'near', []); m.say(0, 'a', [row(0)])
  m.works(2 * S, { a: false })
  assert.equal(m.track()!.held, true)
  assert.equal(goneAt(m, 3 * S, 900 * S, (at) => m.say(at, 'near', [])), 602 * S)
})

test('the 10 minutes count only while the partial source works', () => {
  const m = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  m.say(0, 'a', [row(0)])
  m.works(0, { a: false, near: false })
  m.works(900 * S, { near: true })
  assert.equal(goneAt(m, 901 * S, 2000 * S), 1500 * S)
})

test('each time it is held the 10 minutes start again', () => {
  const m = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  m.say(0, 'a', [row(0)])
  m.works(0, { a: false })
  m.tick(500 * S)
  m.works(501 * S, { a: true }); m.say(501 * S, 'a', [row(501 * S)])
  m.works(502 * S, { a: false })
  assert.equal(goneAt(m, 503 * S, 2000 * S), 1102 * S)
})

test('a source of something else has no say', () => {
  const m = setUp([{ id: 'a' }, { id: 'weather', provides: ['weather'] }])
  m.say(0, 'a', [row(0)])
  m.works(0, { a: false })
  assert.equal(goneAt(m, 1 * S, 900 * S), undefined)
  assert.equal(m.track()!.held, true)
})

test('a partial source decides about an aircraft it was the last to hear, and not about one another heard later', () => {
  const own = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  own.say(0, 'near', [row(0)])
  own.works(1 * S, { a: false })
  own.say(2 * S, 'near', [])
  assert.equal(goneAt(own, 3 * S, 60 * S), 32 * S)

  const lost = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  lost.say(0, 'near', [row(0)])
  lost.say(2 * S, 'near', []); lost.say(2 * S, 'a', [row(2 * S)])
  lost.works(4 * S, { a: false })
  assert.equal(goneAt(lost, 5 * S, 60 * S), undefined)
  assert.equal(lost.track()!.held, true)
})

test('a partial source that lists an aircraft keeps it, and does not hold up another\'s', () => {
  const m = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  m.say(0, 'near', [row(0, { aircraftId: OTHER })]); m.say(0, 'a', [row(0)])
  m.say(2 * S, 'a', [])
  assert.equal(goneAt(m, 3 * S, 60 * S, (at) => m.say(at, 'near', [row(at, { aircraftId: OTHER })])), 32 * S)
  assert.ok(m.track(OTHER))
})

test('when the full source fails, a partial one that heard the aircraft too does not take it away', () => {
  // Whichever of the two answered last within a second.
  for (const order of [['pub', 'near'], ['near', 'pub']]) {
    const m = setUp([{ id: 'pub' }, { id: 'near', partial: true }])
    for (let s = 0; s < 21; s += 2) for (const [i, id] of order.entries()) m.say(s * S + i * 500, id, [row(s * S)])
    m.works(21 * S, { pub: false })
    assert.equal(goneAt(m, 22 * S, 900 * S, (at) => { m.say(at, 'near', []); if (m.track()) assert.equal(m.track()!.held, true) }), 622 * S)
  }
  // The receiver lost it earlier and still lists the old place.
  const landing = setUp([{ id: 'pub' }, { id: 'near', partial: true }])
  const near = (at: Ms) => landing.say(at + 1, 'near', [row(Math.min(at, 20 * S))])
  for (let s = 0; s < 42; s += 2) { landing.say(s * S, 'pub', [row(s * S)]); near(s * S) }
  landing.works(42 * S, { pub: false })
  assert.equal(goneAt(landing, 43 * S, 600 * S, near), undefined)
  assert.equal(landing.track()!.held, true)
})

test('nor does an old report from a stream, and the 30 s begin when the full source is back', () => {
  const m = setUp([{ id: 'a' }, { id: 'stream', mode: 'stream' }])
  for (let s = 0; s <= 100; s += 2) m.say(s * S, 'a', [row(s * S)])
  m.say(101 * S, 'stream', [row(50 * S)])
  m.works(102 * S, { a: false })
  assert.equal(goneAt(m, 103 * S, 400 * S), undefined)

  const back = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  back.say(0, 'a', [row(0)]); back.say(0, 'near', [row(0)])
  back.works(1 * S, { a: false }); back.say(1 * S, 'near', [])
  assert.equal(goneAt(back, 2 * S, 29 * S), undefined)
  back.works(30 * S, { a: true }); back.say(30 * S, 'a', [])
  assert.equal(goneAt(back, 31 * S, 100 * S), 60 * S)
})

test('an aircraft that a partial source alone has reported for over a minute has become its own', () => {
  const m = setUp([{ id: 'a' }, { id: 'near', partial: true }])
  m.say(0, 'a', [row(0)])
  m.works(1 * S, { a: false })
  for (let s = 1; s <= 70; s++) m.say(s * S, 'near', [row(s * S)])
  m.say(71 * S, 'near', [])
  assert.equal(goneAt(m, 72 * S, 200 * S), 101 * S)
})

test('while nobody asks, what the last answer listed grows old and goes; an answer in time keeps it', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0)])
  assert.equal(goneAt(m, S, 200 * S), 90 * S, 'absent from 60 s on, and gone 30 s later')
  m.say(3600 * S, 'a', [row(3600 * S, east(0))])
  assert.ok(m.track())

  const other = setUp([{ id: 'a' }])
  other.say(0, 'a', [row(0), row(0, { aircraftId: OTHER, ...east(3000) })])
  for (let at = S; at < 80 * S; at += S) other.tick(at)
  other.say(80 * S, 'a', [row(80 * S)])
  for (let at = 81 * S; at < 90 * S; at += S) other.tick(at)
  assert.ok(other.track() && other.track(OTHER))
  other.tick(90 * S)
  assert.ok(other.track() && !other.track(OTHER))
})

test('a source at rest again no longer counts', () => {
  const m = setUp([{ id: 'a' }, { id: 'spare' }])
  m.say(0, 'spare', [row(0)])
  m.say(1 * S, 'a', [])
  m.tick(50 * S)
  assert.ok(m.track(), 'the spare still lists it')
  m.works(50 * S, { spare: false })
  assert.equal(goneAt(m, 51 * S, 100 * S), 80 * S)
})

test('known from a stream alone: gone 60 s after its last report; batches without it mean nothing', () => {
  const m = setUp([{ id: 'stream', mode: 'stream' }])
  m.say(0, 'stream', [row(0)])
  m.say(10 * S, 'stream', [row(10 * S)])
  assert.equal(goneAt(m, 11 * S, 100 * S, (at) => m.say(at, 'stream', [row(at, { aircraftId: OTHER })])), 70 * S)
})

test('a stream that sends an old report again does not keep the aircraft longer', () => {
  const m = setUp([{ id: 'stream', mode: 'stream' }])
  m.say(0, 'stream', [row(0)])
  assert.equal(goneAt(m, 1 * S, 200 * S, (at) => m.say(at, 'stream', [row(0)])), 60 * S)
})

test('a full poll source does not take away what a stream reported within the minute', () => {
  const m = setUp([{ id: 'a' }, { id: 'stream', mode: 'stream' }])
  m.say(0, 'a', []); m.say(0, 'stream', [row(0)])
  assert.equal(goneAt(m, 1 * S, 100 * S, (at) => m.say(at, 'a', [])), 60 * S)
})

test('a stream that fails: its silence stops counting', () => {
  const m = setUp([{ id: 'stream', mode: 'stream' }])
  m.say(0, 'stream', [row(0)])
  m.works(20 * S, { stream: false })
  assert.equal(m.track()!.held, true)
  m.works(500 * S, { stream: true })
  assert.equal(goneAt(m, 501 * S, 600 * S), 540 * S)
})

test('a stream that was down does not hold up the others with what it said long ago', () => {
  const m = setUp([{ id: 'a' }, { id: 'stream', mode: 'stream' }])
  m.say(0, 'stream', [row(0)])
  m.works(1 * S, { stream: false })
  for (let s = 1; s <= 600; s++) m.say(s * S, 'a', [row(s * S)])
  m.works(601 * S, { stream: true })
  m.say(602 * S, 'a', [])
  assert.equal(goneAt(m, 603 * S, 700 * S), 632 * S)
})

test('identity is forgotten with the aircraft', () => {
  const m = setUp([{ id: 'a' }])
  m.say(0, 'a', [row(0, { callsign: 'TST1' })])
  m.say(2 * S, 'a', []); m.say(32 * S, 'a', [])
  m.say(40 * S, 'a', [row(40 * S)])
  assert.deepEqual(m.track()!.identity, {})
  m.say(42 * S, 'a', [row(42 * S, { callsign: 'TST1' })])
  assert.equal(m.track()!.identity.callsign?.asOf, T + 42 * S)
})

test('tracks from before a restart: kept, held while nobody works, and removed by the first answers without them', () => {
  const old = setUp([{ id: 'a' }])
  old.say(0, 'a', [row(0, { callsign: 'TST1' }), row(0, { aircraftId: OTHER })])
  const m = setUp([{ id: 'a', working: false }], { tracks: [...old.merge.tracks().values()] })
  assert.equal(m.merge.tracks().size, 2)
  assert.equal(m.track()!.held, true)
  m.works(300 * S, { a: true })
  assert.deepEqual(m.say(300 * S, 'a', [row(299 * S)]).map((event) => event.type === 'accepted' && event.track.identity.callsign?.value), ['TST1'])
  m.say(330 * S, 'a', [row(329 * S)])
  assert.deepEqual([...m.merge.tracks().keys()], [ID])
  // What a stream had keeps its 60 s.
  const stream = setUp([{ id: 'a', mode: 'stream' }], { tracks: [...old.merge.tracks().values()] })
  assert.equal(goneAt(stream, 1 * S, 100 * S), 60 * S)
  // An older report than the one saved is still old.
  const again = setUp([{ id: 'a' }], { tracks: [...old.merge.tracks().values()] })
  assert.deepEqual(again.say(10 * S, 'a', [row(-1 * S), row(0)]), [])
})

test('a computer clock that is set back does not count time twice', () => {
  const m = setUp([{ id: 'a' }])
  m.say(100 * S, 'a', [row(100 * S)])
  m.say(102 * S, 'a', [])
  m.tick(110 * S); m.tick(50 * S)
  assert.equal(goneAt(m, 51 * S, 200 * S), 72 * S)
})
