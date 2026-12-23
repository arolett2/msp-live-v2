// ENG-5P, private: how often the engine says arriving and departing rightly, on the old app's scored recording. The
// method is that of its scripts/classify-real.offline.mjs: the same truth, windows, starts, cadences and settling times.
// The recording is read through OLD_APP; nothing of it is written here.
import assert from 'node:assert/strict'
import { createEngine, kindOf, seedEngine } from '@msp-live/engine'
import type { AirportPack, Engine, Ms, RecordedAircraft, RecordedFrame, RecordedStatus, Role } from '@msp-live/model'
import { acceptance, testPack } from '../harness/index.ts'
import { accepted, inputOf, statusOf } from './support/engine-tracks.ts'
import type { Report, Who } from './support/engine-tracks.ts'
import { filesIn, icao, readJson } from './support/recordings.ts'

type Row = [second: number, lat: number, lon: number, altFt: number | null, kt: number, track: number, fpm: number, onGround: 0 | 1]
interface ScoredFlight {
  id: string; hex: string; callsign?: string; type?: string; category?: string
  truth: string; field?: string        // 'arrival', 'departure', 'passing' and others that are not scored
  resets: number[]                     // rows before which the page had dropped the aircraft
  cont?: boolean                       // the same aircraft went on from an earlier flight
  s: Row[]
}
interface Recording { t0: Ms; frameTimes: number[]; flights: ScoredFlight[] }

const CADENCES = {
  base: 'every report (5 s)', sub2: 'every second report (10 s)', dup: 'every report twice', half: 'one more report halfway (2.5 s)',
} as const
type Cadence = keyof typeof CADENCES
const SETTLE: Record<Cadence, number> = { base: 3, sub2: 2, dup: 6, half: 6 } // reports before a late start is scored
const STARTS = 5, SCORED_NM = 45, WINDOW_NM = 40
const SEED_MS = 30 * 60_000 - 30_000, FRAME_MS = 5000, HISTORY_NM = 40, HISTORY_FT = 18_000
const SATELLITES = ['STP', 'FCM', 'ANE', 'MIC']
const TRUTH: Record<string, Role> = { arrival: 'arriving', departure: 'departing', passing: 'passing' }

// Numbers drawn from a flight's id, so a start does not depend on the order of the flights.
const drawsFor = (text: string): (() => number) => {
  let a = 0x9e3779b9
  for (const c of text) a = Math.imul(a ^ c.charCodeAt(0), 0x85ebca6b) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const between = (a: Row, b: Row): Row => {
  const mean = (x: number, y: number): number => (x + y) / 2, turn = ((((b[5] - a[5]) % 360) + 540) % 360) - 180
  return [Math.round(mean(a[0], b[0]) * 10) / 10, mean(a[1], b[1]), mean(a[2], b[2]), a[3] === null || b[3] === null ? a[3] : Math.round(mean(a[3], b[3])),
    mean(a[4], b[4]), (a[5] + turn / 2 + 360) % 360, Math.round(mean(a[6], b[6])), a[7] && b[7] ? 1 : 0]
}
const atCadence = (recording: Recording, cadence: Cadence): ScoredFlight[] => {
  const frameOf = new Map(recording.frameTimes.map((t, i) => [t, i]))
  return recording.flights.map((flight) => {
    const resets = new Set(flight.resets), s: Row[] = [], first: number[] = [] // first[i]: where row i went, or the next one kept
    flight.s.forEach((row, i) => {
      const before = flight.s[i - 1]
      if (cadence === 'half' && before && !resets.has(i) && row[0] - before[0] <= 10) s.push(between(before, row))
      first[i] = s.length
      if (cadence === 'sub2' && (frameOf.get(row[0]) ?? i) % 2 !== 0) return
      s.push(row)
      if (cadence === 'dup') s.push(row)
    })
    return { ...flight, s, resets: [...new Set(flight.resets.map((i) => first[i]!).filter((i) => i > 0 && i < s.length))] }
  })
}

// ---------------------------------------------------------------- one cadence

interface Run { from: number; said: (Role | undefined)[] }
interface Scored { flight: ScoredFlight; want: (Role | undefined)[]; window: number; full: Run; cold: Run[]; seeded: Run[] }

const evaluate = (pack: AirportPack, recording: Recording, cadence: Cadence): Scored[] => {
  const cos = Math.cos((pack.center.lat * Math.PI) / 180), all = atCadence(recording, cadence), settle = SETTLE[cadence]
  const nm = (row: Row): number => Math.hypot((row[1] - pack.center.lat) * 60, (row[2] - pack.center.lon) * 60 * cos)
  const timeOf = (row: Row): Ms => recording.t0 + Math.round(row[0] * 1000)
  const reports = new Map<Row, Report>()
  const reportOf = (row: Row): Report => {
    let report = reports.get(row)
    if (!report) reports.set(row, (report = { t: timeOf(row), lat: row[1], lon: row[2], ground: row[7] ? 'ground' : 'air', kt: row[4], track: row[5], fpm: row[6], ...(row[3] === null || row[7] ? {} : { altFt: row[3] }) }))
    return report
  }
  const whoOf = ({ hex, callsign, type, category }: ScoredFlight): Who =>
    ({ id: icao(hex), ...(callsign ? { callsign } : {}), ...(type ? { typeCode: type } : {}), ...(category ? { category } : {}) })

  const play = (engine: Engine, flight: ScoredFlight, from: number, each?: (row: Row, status: RecordedStatus) => void): Run => {
    const who = whoOf(flight), resets = new Set(flight.resets), said: Run['said'] = []
    for (let i = from; i < flight.s.length; i++) {
      if (i > from && resets.has(i)) engine.remove(who.id)
      const row = flight.s[i]!
      engine.accept(inputOf(who, reportOf(row)))
      const status = statusOf(engine, who.id)
      said[i] = status.role.value
      each?.(row, status)
    }
    return { from, said }
  }

  // Full starts: as if the page had been open from the beginning. What the server would keep of it is noted on the way.
  const always = createEngine(pack), full = new Map<ScoredFlight, Run>()
  const kept = new Map<Ms, RecordedAircraft[]>() // by report time, before frames are thinned
  for (const flight of all) {
    const who = whoOf(flight), { id, ...sent } = who, asOf = flight.s[0] ? timeOf(flight.s[0]) : recording.t0
    const identity = Object.fromEntries(Object.entries(sent).map(([field, value]) => [field, { value, basis: 'observed', source: 'invented', asOf }])) as RecordedAircraft['identity']
    if (!flight.cont) always.remove(id)
    full.set(flight, play(always, flight, 0, (row, status) => {
      if (nm(row) > HISTORY_NM || (!row[7] && (row[3] === null || row[3] > HISTORY_FT))) { if (!kept.has(timeOf(row))) kept.set(timeOf(row), []); return }
      const frame = kept.get(timeOf(row)) ?? []
      if (!frame.some((aircraft) => aircraft.aircraftId === id)) frame.push({ aircraftId: id, kind: kindOf(who.category), identity, position: accepted(reportOf(row)), status: structuredClone(status) })
      kept.set(timeOf(row), frame)
    }))
  }
  const frames: { t: Ms; aircraft: Map<string, RecordedAircraft> }[] = []
  for (const t of [...kept.keys()].sort((a, b) => a - b)) {
    if (t - (frames.at(-1)?.t ?? -Infinity) >= FRAME_MS - 100) frames.push({ t, aircraft: new Map(kept.get(t)!.map((a) => [a.aircraftId, a])) })
  }
  // The recorded half hour before `at`, with only this aircraft in it. The other frames stay, empty: a time when
  // everyone else was recorded and this one was not says that it had gone.
  const framesBefore = (at: Ms, id: string): RecordedFrame[] => frames.filter((f) => f.t >= at - SEED_MS && f.t < at)
    .map((f) => { const mine = f.aircraft.get(id); return { t: f.t, simulated: false, runwaysInUse: [], aircraft: mine ? [mine] : [] } })

  return all.filter((flight) => TRUTH[flight.truth] && flight.s.length > 0).map((flight) => {
    const want = flight.s.map((row) => {
      const height = (row[3] ?? 99_999) - pack.elevationMslFt
      return row[7] || (height < 200 && row[4] < 60) || nm(row) > SCORED_NM ? undefined : TRUTH[flight.truth]
    })
    const near = flight.s.findIndex((row) => nm(row) <= WINDOW_NM), window = near < 0 ? Infinity : near
    const scored = want.map((w, i) => (w && i >= window ? i : -1)).filter((i) => i >= 0), draw = drawsFor(flight.id)
    const low = Math.max(1, scored[0] ?? Infinity), high = (scored.at(-1) ?? -1) - settle, cold: Run[] = [], seeded: Run[] = []
    if (high >= low) for (let k = 0; k < STARTS; k++) {
      let at = low + Math.floor(draw() * (high - low + 1))
      if (cadence === 'dup') at -= at % 2
      cold.push(play(createEngine(pack), flight, at))
      const engine = createEngine(pack)
      seedEngine(engine, framesBefore(timeOf(flight.s[at]!), icao(flight.hex)))
      assert.deepEqual(engine.takeMovements(), [], 'movements from recorded frames are in the history already')
      seeded.push(play(engine, flight, at))
    }
    return { flight, want, window, full: full.get(flight)!, cold, seeded }
  })
}

const ours = (role: Role | undefined): boolean => role === 'arriving' || role === 'departing'
// The lowest precision and recall for arriving and departing, within 40 nm, over the runs `pick` gives one by one.
const quality = (scored: Scored[], runOf: (s: Scored) => { run: Run | undefined; from: number }): { precision: number; recall: number; reports: number } => {
  let precision = 1, recall = 1, reports = 0
  for (const role of ['arriving', 'departing'] as const) {
    let hit = 0, extra = 0, missed = 0
    for (const s of scored) {
      const { run, from } = runOf(s)
      if (!run) continue
      for (let i = Math.max(from, s.window); i < s.want.length; i++) {
        if (!s.want[i]) continue
        reports++
        if (s.want[i] === role && run.said[i] === role) hit++
        else if (run.said[i] === role) extra++
        else if (s.want[i] === role) missed++
      }
    }
    precision = Math.min(precision, hit + extra ? hit / (hit + extra) : 0)
    recall = Math.min(recall, hit + missed ? hit / (hit + missed) : 0)
  }
  return { precision, recall, reports }
}
// Traffic of the four nearby airports that is called arriving or departing.
const mistaken = (scored: Scored[], runsOf: (s: Scored) => { run: Run; from: number }[]): { reports: number; flights: number; judged: number; seen: number } => {
  let called = 0, judged = 0, flights = 0, seen = 0
  for (const s of scored) {
    if (s.flight.truth !== 'passing' || !SATELLITES.includes(s.flight.field ?? '')) continue
    let mine = 0
    for (const { run, from } of runsOf(s)) for (let i = from; i < s.want.length; i++) if (s.want[i]) { judged++; if (ours(run.said[i])) mine++ }
    called += mine; seen++
    if (mine) flights++
  }
  return { reports: called / judged, flights: flights / seen, judged, seen }
}

const percent = (x: number): string => `${(100 * x).toFixed(1)}%`

for (const cadence of Object.keys(CADENCES) as Cadence[]) {
  acceptance('ENG-5P', `the old scorer, ${CADENCES[cadence]}: 90% precision and recall, nearby fields left out (this recording holds only the time received)`, { samples: 50_000, timeoutMs: 140_000 }, (check) => {
    const [path] = filesIn('scripts/fixtures', /^classify-real-.*\.json\.gz$/).slice(-1)
    assert.ok(path, 'no scored recording')
    const recording = readJson<Recording>(path), pack = testPack('kmsp'), settle = SETTLE[cadence]
    assert.ok(recording.frameTimes.at(-1)! - recording.frameTimes[0]! >= 3600, 'the recording is shorter than an hour')
    const scored = evaluate(pack, recording, cadence)
    for (const truth of ['arrival', 'departure', 'passing']) assert.ok(scored.filter((s) => s.flight.truth === truth).length >= 50, `too few flights: ${truth}`)

    const gate = (name: string, q: ReturnType<typeof quality>): void => {
      check.sample(q.reports)
      assert.ok(q.precision >= 0.9 && q.recall >= 0.9, `${name}: precision ${percent(q.precision)}, recall ${percent(q.recall)}`)
    }
    gate('full start', quality(scored, (s) => ({ run: s.full, from: 0 })))
    const late = (kind: 'cold' | 'seeded', k: number) => quality(scored, (s) => ({ run: s[kind][k], from: (s[kind][k]?.from ?? 0) + settle }))
    for (let k = 0; k < STARTS; k++) gate(`start ${k + 1} from the recorded half hour`, late('seeded', k))

    const families = { full: (s: Scored) => [{ run: s.full, from: 0 }], seeded: (s: Scored) => s.seeded.map((run) => ({ run, from: run.from + settle })), cold: (s: Scored) => s.cold.map((run) => ({ run, from: run.from + settle })) }
    for (const name of ['full', 'seeded'] as const) {
      const wrong = mistaken(scored, families[name])
      assert.ok(wrong.seen >= 30 && wrong.judged > 1000, `too little traffic of nearby fields: ${wrong.seen} flights`)
      assert.ok(wrong.reports <= 0.02, `${name}: ${percent(wrong.reports)} of the reports of nearby fields' traffic are called ours`)
      assert.ok(wrong.flights <= 0.05, `${name}: ${percent(wrong.flights)} of the flights of nearby fields are called ours`)
    }

    // Reported, not gated: a page opened in the middle of a flight, with no history.
    const colds = Array.from({ length: STARTS }, (_, k) => late('cold', k)), lost = mistaken(scored, families.cold)
    console.log(`cold starts, ${CADENCES[cadence]}: lowest precision ${percent(Math.min(...colds.map((q) => q.precision)))}, lowest recall ${percent(Math.min(...colds.map((q) => q.recall)))}; nearby fields: ${percent(lost.reports)} of reports, ${percent(lost.flights)} of flights called ours`)
  })
}
