// Invented flights for the motion tests (MOT-1 to MOT-3): where an aircraft truly is, what a receiver would report of
// it, and a run of motion over those reports. Nothing here comes from a recording. The arithmetic is written out here on
// purpose, not imported from the code under test.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createCatalog } from '@msp-live/engine/shared'
import type { AcceptedPosition, AircraftId, AircraftKind, AircraftModel, AirportPack, Flight, Ms, RunwayEnd, Vec3 } from '@msp-live/model'
import { createMotion } from '@msp-live/motion'
import type { DrawnPose, MotionFrame, Traits } from '@msp-live/motion'
import { repositoryRoot } from '../harness/index.ts'

export const DEG = Math.PI / 180, KT = 0.514444, FT = 0.3048
const M_PER_DEG = 111320
export const START: Ms = Date.UTC(2026, 0, 15, 18)

// ---------------------------------------------------------------- the standard approach (old app, js/pose.js)

// 3 degrees aimed 300 m past the threshold; below 10 m a cubic flare that touches down 500 m past it.
const SLOPE = Math.tan(3 * DEG), FLARE_FROM = 300 - 10 / SLOPE, FLARE_M = 500 - FLARE_FROM
export function standardHeight(alongM: number): number {
  if (alongM >= 500) return 0
  if (alongM <= FLARE_FROM) return (300 - alongM) * SLOPE
  const u = (alongM - FLARE_FROM) / FLARE_M
  return Math.max(0, 10 * (2 * u ** 3 - 3 * u ** 2 + 1) - SLOPE * FLARE_M * (u ** 3 - 2 * u ** 2 + u) - 0.003 * FLARE_M * (u ** 3 - u ** 2))
}

// ---------------------------------------------------------------- the runway

export interface Ground { alongM: number; acrossM: number } // across: to the right of the centreline
export interface Runway { end: RunwayEnd; at(place: Ground): { lat: number; lon: number }; where(place: { lat: number; lon: number }): Ground }
export function runwayOf(pack: AirportPack, name = pack.simulator.defaultRunway): Runway {
  const end = pack.runwayEnds.find((e) => e.name === name)
  assert.ok(end, `${pack.id} has a runway end ${name}`)
  const [lon0, lat0] = end.threshold, east = M_PER_DEG * Math.cos(pack.center.lat * DEG), s = Math.sin(end.trueBearingDeg * DEG), c = Math.cos(end.trueBearingDeg * DEG)
  return {
    end,
    at: ({ alongM: a, acrossM: x }) => ({ lat: lat0 + (a * c - x * s) / M_PER_DEG, lon: lon0 + (a * s + x * c) / east }),
    where: ({ lat, lon }) => {
      const e = (lon - lon0) * east, n = (lat - lat0) * M_PER_DEG
      return { alongM: e * s + n * c, acrossM: e * c - n * s }
    },
  }
}

// ---------------------------------------------------------------- where the aircraft truly is

export interface Truth { alongM: number; heightM: number; speedMps: number; verticalMps: number; onSurface: boolean }
export interface Course { at(seconds: number): Truth; readonly endsS: number }

// Worked out once in 10 ms steps, then read back between steps.
export function course(first: { alongM: number; speedMps: number }, endsS: number,
  next: (now: Truth, seconds: number) => { accelerationMps2: number; heightM: number; onSurface: boolean }): Course {
  const step = 0.01, states: Truth[] = []
  let alongM = first.alongM, speedMps = first.speedMps, heightM: number | undefined
  for (let i = 0; i <= Math.ceil(endsS / step) + 1; i++) {
    const now = { alongM, speedMps, heightM: heightM ?? 0, verticalMps: 0, onSurface: false }
    const to = next(now, i * step)
    states.push({ alongM, speedMps, heightM: to.heightM, verticalMps: heightM === undefined ? 0 : (to.heightM - heightM) / step, onSurface: to.onSurface })
    heightM = to.heightM
    alongM += speedMps * step
    speedMps = Math.max(0, speedMps + to.accelerationMps2 * step)
  }
  states[0]!.verticalMps = states[1]!.verticalMps
  return {
    endsS,
    at(seconds) {
      const x = Math.min(states.length - 1.001, Math.max(0, seconds / step)), i = Math.floor(x), u = x - i, a = states[i]!, b = states[i + 1]!
      const mix = (p: number, q: number) => p + (q - p) * u
      return { alongM: mix(a.alongM, b.alongM), heightM: mix(a.heightM, b.heightM), speedMps: mix(a.speedMps, b.speedMps), verticalMps: mix(a.verticalMps, b.verticalMps), onSurface: a.onSurface }
    },
  }
}

// Speeds that suit each generic shape: approach, and the speed at which the wheels leave the runway. The latter is above the old app's
// rotation speed for the shape (js/pose.js:59).
export const SPEEDS: Record<string, { approachKt: number; leavesKt: number; climbMps: number }> = {
  widebody: { approachKt: 140, leavesKt: 165, climbMps: 12 }, widebody3: { approachKt: 145, leavesKt: 165, climbMps: 11 }, widebody4: { approachKt: 145, leavesKt: 170, climbMps: 10 },
  narrowbody: { approachKt: 132, leavesKt: 154, climbMps: 13 }, regional: { approachKt: 130, leavesKt: 149, climbMps: 12 }, bizjet: { approachKt: 115, leavesKt: 129, climbMps: 14 },
  turboprop: { approachKt: 108, leavesKt: 119, climbMps: 8 }, light: { approachKt: 66, leavesKt: 69, climbMps: 4 },
}
export const speedsOf = (generic: string) => {
  const speeds = SPEEDS[generic]
  assert.ok(speeds, `the test knows how fast a ${generic} flies`)
  return speeds
}

// Down the standard approach, brakes from the touchdown at 500 m to a taxi at 15 kt, and on along the runway.
export function landing(approachKt: number, fromM: number, taxiS = 20): Course {
  const v = approachKt * KT, taxi = 15 * KT, brake = 1.8
  const endsS = (500 - fromM) / v + (v - taxi) / brake + taxiS
  return course({ alongM: fromM, speedMps: v }, endsS, (now) => ({
    accelerationMps2: now.alongM >= 500 && now.speedMps > taxi ? -brake : 0,
    heightM: standardHeight(now.alongM), onSurface: now.alongM >= 500,
  }))
}

// Waits 6 s lined up, rolls, leaves the ground at `leavesKt`, and is in a steady climb 3 s later.
export function departure(generic: string, climbS = 40): Course & { rollsAtS: number; leavesAtS: number } {
  const { leavesKt, climbMps } = speedsOf(generic), push = 2, rollsAtS = 6, leavesAtS = rollsAtS + (leavesKt * KT) / push
  const fly = course({ alongM: 60, speedMps: 0 }, leavesAtS + climbS, (_, s) => {
    const up = Math.max(0, s - leavesAtS)
    return {
      accelerationMps2: s >= rollsAtS && s < leavesAtS + 3 ? push : 0, onSurface: s < leavesAtS,
      heightM: up <= 3 ? climbMps * (up * up) / 6 : climbMps * (up - 1.5),
    }
  })
  return { ...fly, rollsAtS, leavesAtS }
}

// ---------------------------------------------------------------- what is reported

export interface Reporting {
  everyMs: number
  lagMs: (nth: number) => number                    // from the report's own time to its arrival
  jitterMs?: (nth: number) => number                // how much earlier than the regular time the aircraft was measured
  altitude?: (heightM: number, nth: number) => { geomM?: number; baroM?: number } // heights above the field, as reported; default geomM exact
  steps?: boolean                                   // altitude to 25 ft, vertical rate to 64 fpm, speed to 0.1 kt
  ground?: (truth: Truth, seconds: number) => AcceptedPosition['ground']
  status?: (truth: Truth, seconds: number) => Pick<Flight, 'role' | 'phase' | 'takeoff'>
  acrossM?: number
  only?: (seconds: number) => boolean               // false: this report is lost
}
export type Reported = Pick<AcceptedPosition, 'observedAt' | 'receivedAt'> & { seconds: number; truth: Truth; position: AcceptedPosition; status: Pick<Flight, 'role' | 'phase' | 'takeoff'> }

const fact = <T>(value: T, asOf = START) => ({ value, basis: 'observed' as const, source: 'test', asOf })
export const status = (role: Flight['role']['value'], phase: Flight['phase']['value'], takeoff?: Flight['takeoff']): Pick<Flight, 'role' | 'phase' | 'takeoff'> =>
  ({ role: fact(role), phase: fact(phase), ...(takeoff ? { takeoff } : {}) })
const plainStatus = (truth: Truth) => truth.onSurface
  ? status('ground', truth.speedMps > 3 * KT ? 'taxiing' : 'stopped')
  : status(truth.verticalMps > 1.5 ? 'departing' : 'arriving', truth.verticalMps > 1.5 ? 'climbing' : truth.verticalMps < -1.5 ? 'descending' : 'level')

export function reports(pack: AirportPack, runway: Runway, fly: Course, how: Reporting): Reported[] {
  const out: Reported[] = []
  const rounded = (value: number, to: number) => (how.steps ? Math.round(value / to) * to : value)
  for (let n = 0, moved: { lat: number; lon: number; at: Ms } | undefined; ; n++) {
    const seconds = (n * how.everyMs - (n ? how.jitterMs?.(n) ?? 0 : 0)) / 1000
    if (seconds > fly.endsS) return out
    if (how.only && !how.only(seconds)) continue
    const truth = fly.at(seconds), observedAt = START + Math.round(seconds * 1000), receivedAt = observedAt + how.lagMs(n)
    const ground = how.ground?.(truth, seconds) ?? (truth.onSurface ? 'ground' : 'air')
    const height = how.altitude?.(truth.heightM, n) ?? { geomM: truth.heightM }
    const exact = runway.at({ alongM: truth.alongM, acrossM: how.acrossM ?? 0 })
    const place = how.steps ? { lat: Number(exact.lat.toFixed(6)), lon: Number(exact.lon.toFixed(6)) } : exact
    if (!moved || moved.lat !== place.lat || moved.lon !== place.lon) moved = { ...place, at: observedAt }
    out.push({
      seconds, truth, observedAt, receivedAt, status: (how.status ?? plainStatus)(truth, seconds),
      position: {
        observedAt, receivedAt, movedAt: moved.at, source: 'test', method: 'adsb', ...place, ground,
        ...(height.geomM === undefined ? {} : { altGeomHaeFt: rounded((height.geomM + pack.ellipsoidHeightM) / FT, 25) }),
        ...(height.baroM === undefined ? {} : { altBaroFt: rounded(height.baroM / FT + pack.elevationMslFt, 25) }),
        groundSpeedKt: rounded(truth.speedMps / KT, 0.1), trackDeg: runway.end.trueBearingDeg, verticalRateFpm: rounded((truth.verticalMps / FT) * 60, 64),
      },
    })
  }
}

// ---------------------------------------------------------------- the aircraft

export interface Shape { type: string; generic: string; kind: AircraftKind; modelId: string; wheels: { at: Vec3; main: boolean }[]; scale: Vec3 }
export const kindOf = (generic: string): AircraftKind => generic === 'heli' || generic === 'light' || generic === 'vehicle' ? generic : generic === 'emergency' ? 'vehicle' : 'jet'

export function bundledModels(): AircraftModel[] {
  const dir = join(repositoryRoot, 'visuals/aircraft')
  assert.ok(existsSync(dir), 'visuals/aircraft is there')
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map((entry) => JSON.parse(readFileSync(join(dir, entry.name, 'model.json'), 'utf8')) as AircraftModel)
    .filter((model) => model.priority === -100)
}

/** Every type a bundled model is made for, stretched as the old app stretched it (js/models.js:68): width by span, the
 * rest by length. A generic shape is taken once for each catalog type that falls back on it, and once at its own size. */
export function bundledShapes(): Shape[] {
  const catalog = createCatalog(), shapes: Shape[] = []
  const models = bundledModels()
  assert.equal(models.length, 34, 'the 34 bundled models are there')
  for (const model of models) {
    assert.ok(model.sizeM && model.wheels?.length, `${model.id} says its size and its wheels`)
    const { length, span } = model.sizeM, wheels = model.wheels
    const add = (type: string, generic: string, lengthM: number, spanM: number) =>
      shapes.push({ type, generic, kind: kindOf(generic), modelId: model.id, wheels, scale: [spanM / span, lengthM / length, lengthM / length] })
    for (const { type } of model.draws) {
      const generic = type.startsWith('generic:') ? type.slice('generic:'.length) : undefined
      if (generic) add(type, generic, length, span)
      for (const known of catalog.types.values()) if (generic ? known.generic === generic : known.type === type) add(known.type, known.generic, known.lengthM, known.spanM)
    }
  }
  return shapes
}

const HEX = (n: number) => `icao:${(0xa00000 + n).toString(16)}` as AircraftId
export const flightOf = (aircraftId: AircraftId, kind: AircraftKind, reported: Pick<Reported, 'position' | 'status'>): Flight => ({
  aircraftId, kind, position: reported.position, held: false, ...reported.status, goAround: false, liftedOffHere: false, landedHere: false,
  runway: { state: 'unknown', reason: 'pending' }, route: { state: 'unknown', reason: 'pending' }, schedule: { state: 'unknown', reason: 'pending' },
  gate: { state: 'unknown', reason: 'pending' }, conflicts: [],
})

// ---------------------------------------------------------------- running it

export interface Plan<A extends { generic: string; kind: AircraftKind }> { aircraft: readonly A[]; reports: Reported[] }
export interface Frame<A> { aircraft: A; pose: DrawnPose; before: DrawnPose | undefined; seconds: number; frameS: number; latest: Reported }

export const SMOOTH = () => 1000 / 60
/** Frames of 9 to 33 ms, always the same ones. */
export const UNEVEN = () => {
  let x = 12345
  return () => { x = (x * 1103515245 + 12345) % 2147483648; return 9 + (x / 2147483648) * 24 }
}

/** Draws every frame from the first report's arrival to `untilS`. New state is given to motion when a report arrives, and
 * the same state again as new objects twice a second, because the server also sends an aircraft when only its status changed. */
export function fly<A extends { generic: string; kind: AircraftKind }>(pack: AirportPack, plans: readonly Plan<A>[], untilS: number, onFrame: (frame: Frame<A>) => void,
  options: { frameMs?: () => number; frame?: (now: Ms) => Partial<MotionFrame> } = {}): void {
  const motion = createMotion(pack), nextFrame = options.frameMs ?? SMOOTH
  const all = plans.flatMap((plan) => plan.aircraft.map((aircraft) => ({ aircraft, plan }))).map((item, i) => ({ ...item, id: HEX(i), before: undefined as DrawnPose | undefined }))
  const generics = new Map(all.map((item) => [item.id, item.aircraft.generic]))
  const traits = (flight: Flight): Traits => ({ generic: generics.get(flight.aircraftId)! })
  const arrived = new Map(plans.map((plan) => [plan, 0]))
  let now = Math.max(...plans.map((plan) => plan.reports[0]!.receivedAt)), last = now, sentAt = -Infinity
  while (now <= START + untilS * 1000) {
    let changed = now - sentAt >= 500
    for (const plan of plans) {
      let n = arrived.get(plan)!
      while (n < plan.reports.length && plan.reports[n]!.receivedAt <= now) { n++; changed = true }
      arrived.set(plan, n)
    }
    if (changed) {
      sentAt = now
      motion.setFlights(new Map(all.map(({ id, aircraft, plan }) => [id, structuredClone(flightOf(id, aircraft.kind, plan.reports[arrived.get(plan)! - 1]!))])), traits)
    }
    motion.step({ now, jump: false, easeFast: false, feedFailing: false, ...options.frame?.(now) })
    for (const item of all) {
      const pose = motion.drawn.get(item.id)
      assert.ok(pose, `${item.aircraft.generic} is drawn at ${(now - START) / 1000} s`)
      const kept = { ...pose } // a pose may be reused for the next frame
      onFrame({ aircraft: item.aircraft, pose: kept, before: item.before, seconds: (now - START) / 1000, frameS: (now - last) / 1000, latest: item.plan.reports[arrived.get(item.plan)! - 1]! })
      item.before = kept
    }
    last = now
    now += nextFrame()
  }
}

/** Keeps the worst value seen of each measure, so that a run of many frames ends in one plain sentence. */
export class Worst {
  private readonly found = new Map<string, { value: number; where: string }>()
  see(what: string, value: number, where: () => string): void {
    const so = this.found.get(what)
    if (!so || !(value <= so.value)) this.found.set(what, { value, where: where() })
  }
  value(what: string): number { return this.found.get(what)?.value ?? NaN }
  atMost(limit: number, ...whats: string[]): void {
    for (const what of whats) {
      const worst = this.found.get(what)
      assert.ok(worst, `"${what}" was measured`)
      assert.ok(worst.value <= limit, `${what}: ${worst.value.toFixed(4)}, at most ${limit} (${worst.where})`)
    }
  }
  toString(): string { return [...this.found].map(([k, v]) => `${k}: ${v.value.toFixed(4)} (${v.where})`).join('\n') }
}
