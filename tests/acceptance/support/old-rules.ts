// Private tests only: the old app's own rules, run from a temporary copy, to say what the old answer was. The files are
// read through OLD_APP when a test runs. Nothing of them, and nothing of the recordings, is in this repository.
//
// classify, takeoffrule, takeofftrack, runways, flight and flightview are the old files as they are. The modules they
// import that draw or fetch are replaced by the few lines below, which hold only what those files read.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AircraftId, Direction, Ms, Phase, RecordedStatus, Role, TakeoffState } from '@msp-live/model'
import { oldAppFile, temporaryFolder } from '../../harness/index.ts'
import type { Report, Who } from './engine-tracks.ts'

const STUBS: Record<string, string> = {
  'config.js': `
const any = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'defined' ? (v) => v != null : any), set: () => true, apply: () => any, construct: () => any })
export const C = any, MSP = { lat: 44.8848, lon: -93.2223 }, FT = 0.3048, KT = 0.514444, M_PER_DEG = 111320
export const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null)
export const $ = () => ({})`,
  'traffic.js': `
export const planes = new Map(), state = { lastSource: 'SYNTHETIC', replay: false, demo: null }, hook = {}
export const reported = (p) => p, onRemove = () => {}, setReportHook = (fn) => { hook.report = fn }, setClassResolver = () => {}
export const feedFailing = () => false, syntheticData = () => false`,
  'airport.js': 'export const runwayEnds = []',
  'scene.js': `import { C } from './config.js'\nexport const scene = C`,
  'clock.js': `const clock = { mode: 'live', t: 0, now: () => clock.t }\nexport default clock`,
  'schedule.js': `export const boardView = () => ({ state: 'off', t: 0, match: null, both: false })`,
  'routes.js': 'export const routeFor = () => null, routePending = () => false',
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any                       // the old modules have no types
export interface OldModules { load(path: string): Promise<Loose>; ends: { name: string; lat: number; lon: number; brg: number; len: number }[] }

export const oldModules = async (name: string): Promise<OldModules> => {
  const folder = temporaryFolder(name)
  mkdirSync(join(folder, 'public'), { recursive: true })
  cpSync(oldAppFile('public/js'), join(folder, 'public/js'), { recursive: true })
  cpSync(oldAppFile('public/airport.json'), join(folder, 'public/airport.json'))
  cpSync(oldAppFile('server'), join(folder, 'server'), { recursive: true })
  for (const [file, text] of Object.entries(STUBS)) writeFileSync(join(folder, 'public/js', file), text)
  // The movement detector is private to its module; the copy says it aloud.
  const history = join(folder, 'server/history.mjs')
  writeFileSync(history, `${readFileSync(history, 'utf8')}\nexport { movementDetector }\n`)
  const load = (path: string): Promise<Loose> => import(pathToFileURL(join(folder, path)).href)
  return { load, ends: (await load('server/http.mjs')).runwayEnds() }
}

// The old answer in the new words.
export interface OldStatus {
  role: Role
  phase: Phase
  goAround: boolean
  runway?: { name: string; guess: boolean }
  takeoff: TakeoffState['phase']
  takeoffRunway?: string
  liftoff?: { notBefore: Ms; notAfter: Ms }
  liftedOffHere: boolean
  landedHere: boolean
}
export interface OldMovement { t: Ms; notBefore: Ms; direction: Direction; partial: boolean; runway?: string }
export interface OldRules {
  accept(who: Who, report: Report): OldMovement | undefined
  status(id: AircraftId): OldStatus
  remove(id: AircraftId): void
  linedUpWith(): Map<string, Ms>       // runway end to the last report that was lined up with it
}

// Three small faults of the old app that the truth table in docs/ARCHITECTURE.md ("What the truth means") does not allow,
// so that ENG-2 and the old answers can not both be met. Each is narrow: anything else must be the old answer.
export const oldFault = (field: string, was: OldStatus, now: RecordedStatus, report: Report): string | undefined => {
  const flying = report.ground !== 'ground'
  // The roll had made it a departure; at the first report of the climb it was "on the ground" again, for one report.
  if (field === 'role' && flying && was.role === 'ground' && was.takeoff === 'airborne' && now.role.value === 'departing') return 'ground again at lift-off'
  // The flag had cleared and the wheels were still down.
  if (field === 'liftedOffHere' && flying && was.liftedOffHere && !now.liftedOffHere && was.takeoff === 'roll' && now.takeoff?.phase === 'roll') return 'lifted off while rolling'
  // Seen here on the ground only at 60 kt or more, as in a touch-and-go: its lift-off was not counted as one from here.
  if (field === 'liftedOffHere' && flying && !was.liftedOffHere && was.landedHere && now.liftedOffHere) return 'touch-and-go'
  // First heard climbing out low. The rule has a word for it, 'climb', but the page marked the aircraft as one that had
  // been flying before it asked the rule, so the word was never used.
  if (field === 'takeoff' && flying && was.takeoff === 'none' && now.takeoff?.phase === 'climb' && was.role !== 'arriving') return 'climb never said'
  return undefined
}

const ROLE: Record<string, Role> = { arr: 'arriving', dep: 'departing', gnd: 'ground', air: 'passing', veh: 'vehicle' }
const PHASE: Record<string, Phase> = {
  veh: 'vehicle', roll: 'takeoff-roll', uncertain: 'uncertain', climbing: 'climbing', descending: 'descending', level: 'level', runway: 'on-runway', taxi: 'taxiing', stopped: 'stopped',
}
const FT_M = 0.3048

// The old page assigned runways on a timer, twice a second, so a report could be classified just before or just after.
// The new order is fixed: runway first. `runwayFirst` runs the old rules in that order, false in the other.
export const createOldRules = async (name: string, options: { runwayFirst: boolean; elevationFt: number }): Promise<OldRules> => {
  const old = await oldModules(name)
  const { newPhase, classifyStep } = await old.load('public/js/classify.js')
  const traffic = await old.load('public/js/traffic.js'), clock = (await old.load('public/js/clock.js')).default
  ;(await old.load('public/js/airport.js')).runwayEnds.push(...old.ends.map((e) => ({ ...e })))
  ;(await old.load('public/js/takeofftrack.js')).startTakeoffTrack()
  const { flightInputs } = await old.load('public/js/flightview.js'), { interpretFlight } = await old.load('public/js/flight.js')
  const runways = await old.load('public/js/runways.js')
  // startRunways() only sets a timer; what it would run is called once for each report instead.
  let assignRunway = (): void => { throw new Error('the old runway timer was not set') }
  const realInterval = globalThis.setInterval
  globalThis.setInterval = ((fn: () => void) => { assignRunway = fn; return 0 }) as unknown as typeof setInterval
  try { runways.startRunways() } finally { globalThis.setInterval = realInterval }
  const detect = (await old.load('server/history.mjs')).movementDetector(old.ends)

  const planes = new Map<AircraftId, Loose>()
  const lined = new Map<string, Ms>()
  const interpret = (p: Loose): Loose => interpretFlight(flightInputs(p, p.phase.cls), p.fixT)
  return {
    accept(who, r) {
      const onGround = r.ground === 'ground', category = who.category
      let p = planes.get(who.id)
      if (!p) planes.set(who.id, (p = { hex: who.id, hdg: null, phase: newPhase(), kind: 'jet' }))
      const alt = r.altFt ?? r.geomFt
      p.kind = category === 'C1' || category === 'C2' ? 'veh' : category === 'A7' ? 'heli' : category === 'A1' || category === 'B1' || category === 'B4' ? 'light' : 'jet'
      p.a = { hex: who.id, alt_baro: onGround ? 'ground' : r.altFt, alt_geom: r.geomFt, baro_rate: r.fpm, gs: r.kt, track: r.track, true_heading: r.heading, category }
      p.callsign = who.callsign ?? ''; p.name = who.callsign ?? who.id
      p.lat = r.lat; p.lon = r.lon; p.fixT = r.t; p.onGround = onGround
      p.gs = r.kt ?? 0; p.vs = ((r.fpm ?? 0) * FT_M) / 60
      const heading = onGround ? r.heading ?? r.track : r.track ?? r.heading
      if (heading != null && (!onGround || p.gs > 2 || p.hdg == null || r.heading != null)) p.hdg = heading
      p.track = r.track ?? p.hdg ?? 0
      // The old rule read the drawn height here, geometric first. The new rules use one height everywhere, barometric
      // first (packages/model/src/altitude.ts), and this test compares rules, not altimeters.
      p.h = onGround ? 3 : alt == null ? 0 : (alt - options.elevationFt) * FT_M
      clock.t = r.t
      const runway = (): void => {
        traffic.planes.clear(); traffic.planes.set(who.id, p)
        assignRunway()
        const e = !onGround && p.rwyAligned ? runways.runwayFor(p) : null
        const lining = p.cls === 'arr' || (p.vs < -1.5 && p.h / FT_M < 6000)
        if (e?.aligned && lining && e.rel.along > -12 * 1852 && p.h / FT_M < 4500) lined.set(e.end.name, r.t)
      }
      const classify = (): void => {
        classifyStep(p.phase, { t: r.t, onGround, alt: onGround ? null : alt ?? null, lat: r.lat, lon: r.lon, track: p.track, gs: p.gs, vs: r.fpm ?? 0, category })
        p.cls = interpret(p).cls
        p.goAround = p.phase.goAround
      }
      traffic.hook.report(p)
      if (options.runwayFirst) { runway(); classify() } else { classify(); runway() }
      const m = detect(r.t, who.id, [Math.round(r.lat * 1e5), Math.round(r.lon * 1e5), onGround ? -1 : Math.round(alt ?? 0), Math.round(r.kt ?? 0), Math.round(r.track ?? r.heading ?? 0), Math.round(r.fpm ?? 0)],
        [who.callsign ?? '', who.registration ?? '', who.typeCode ?? '', category ?? ''], 0)
      return m ? { t: m.t, notBefore: m.t0, direction: m.kind === 'arr' ? 'arrival' : 'departure', partial: !!m.partial, ...(m.rwy ? { runway: m.rwy } : {}) } : undefined
    },
    status(id) {
      const p = planes.get(id), f = interpret(p), track = flightInputs(p, p.phase.cls).track
      return {
        role: ROLE[f.cls]!, phase: PHASE[f.phase.key]!, goAround: f.goAround,
        ...(f.runway ? { runway: { name: f.runway.name, guess: f.runway.basis === 'inferred' } } : {}),
        takeoff: p.tk?.phase ?? 'none', ...(p.tk?.rwy ? { takeoffRunway: p.tk.rwy } : {}),
        ...(p.tk?.liftoff ? { liftoff: { notBefore: p.tk.liftoff.t0, notAfter: p.tk.liftoff.t1 } } : {}),
        liftedOffHere: track.liftedOffMsp, landedHere: track.landedMsp,
      }
    },
    remove(id) { planes.delete(id) },
    linedUpWith: () => lined,
  }
}
