// One made-up aircraft: what is true of it, and what it reports.
import { FT_M, KT_MS } from '@msp-live/model'
import type { AircraftId, AircraftKind, Ms, Phase, PositionReport, Role } from '@msp-live/model'
import type { TrueMovement, Truth, TruthFact } from '@msp-live/source-kit'
import type { Airfield, Pose } from './airfield.ts'

export const STEP_MS = 500
export const STEP_S = STEP_MS / 1000
export const KEEP_MS = 120_000         // how far back a truth can be asked for
const REPEATED_MS = 60_000             // an aircraft that has gone silent stays this long in a receiver's answers
const VEHICLES = ['C1', 'C2']

// mulberry32. Every aircraft has its own stream of numbers, so what one draws never depends on the others.
export const randomFrom = (seed: number, no: number): (() => number) => {
  let a = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(no, 0x85ebca6b)) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

export type Body = 'airliner' | 'ga' | 'trainer' | 'heli' | 'vehicle'
export interface Identity {
  aircraftId: AircraftId; agent: string; kind: AircraftKind; category: string
  callsign: string; registration?: string; typeCode?: string
}

const AIRLINERS = [['DAL', 'A321', 'A3'], ['DAL', 'A320', 'A3'], ['SKW', 'CRJ9', 'A3'], ['EDV', 'CRJ9', 'A3'], ['SCX', 'B738', 'A3'],
  ['UAL', 'B39M', 'A3'], ['AAL', 'A321', 'A3'], ['SWA', 'B38M', 'A3'], ['DAL', 'B752', 'A4'], ['DAL', 'A339', 'A5'], ['RPA', 'E75L', 'A3'],
  ['FDX', 'B763', 'A5'], ['UPS', 'B752', 'A4'], ['DAL', 'BCS1', 'A3'], ['DAL', 'BCS3', 'A3'], ['ASA', 'B739', 'A3'], ['JIA', 'CRJ7', 'A3']] as const
const SMALL = [['C172', 'A1'], ['SR22', 'A1'], ['PC12', 'A1'], ['C56X', 'A2'], ['CL35', 'A2'], ['GLEX', 'A2'], ['DH8D', 'A2'], ['AT76', 'A2']] as const
const pick = <T>(list: readonly T[], random: () => number): T => list[Math.floor(random() * list.length)]!

export const identityOf = (body: Body, no: number, random: () => number): Identity => {
  const same = { aircraftId: `icao:f${(no % 0x100000).toString(16).padStart(5, '0')}` as const, agent: `${body}-${no}` }
  if (body === 'vehicle') return { ...same, kind: 'vehicle', category: no % 3 === 0 ? 'C1' : 'C2', callsign: `OPS${no % 90 + 10}` }
  if (body === 'heli') return { ...same, kind: 'heli', category: 'A7', typeCode: 'EC35', callsign: `N${100 + no % 800}LF`, registration: `N${100 + no % 800}LF` }
  if (body === 'ga' || body === 'trainer') {
    const [typeCode, category] = body === 'trainer' ? SMALL[0] : pick(SMALL, random), registration = `N${200 + no % 700}SY`
    return { ...same, kind: category === 'A1' ? 'light' : 'jet', category, typeCode, callsign: registration, registration }
  }
  const [airline, typeCode, category] = pick(AIRLINERS, random)
  return { ...same, kind: 'jet', category, typeCode, callsign: `${airline}${100 + Math.floor(random() * 8800)}`, registration: `N${300 + no % 600}SY` }
}

export interface World {
  readonly airfield: Airfield
  readonly now: Ms
  readonly reportEveryMs: number
  isSilent(t: Ms): boolean             // nothing is reported at this time
  landedOrLeft(movement: TrueMovement): void
  readonly record: TrueMovement['record'] // what a correct engine writes about this scenario's movements
}

// A story moves its aircraft on by one step before each `yield`. When it ends, the aircraft stays where it is.
export type Story<Result = void> = Generator<void, Result, void>

type Facts = Pick<Truth, 'role' | 'phase' | 'takeoff' | 'runway' | 'goAround' | 'liftedOffHere' | 'landedHere'>

export class Aircraft implements Pose {
  readonly no: number
  readonly random: () => number
  readonly identity: Identity
  callsign: string | undefined
  // What it is doing. Metres and metres per second; heights are of the wheels, above the airport.
  x = 0; y = 0; courseDeg = 0
  heightM = 0; speedMs = 0; climbMs = 0
  wheelsDown = true
  airRole: Exclude<Truth['role']['value'], 'ground' | 'vehicle'> = 'passing' // its role while it flies
  takeoff: Truth['takeoff']['value'] = 'none'
  approach: string | undefined         // the runway it is lined up with, or has landed on
  toGoM: number | undefined            // to the threshold, on final approach
  goAround = false
  liftedOffHere = false; landedHere = false
  gone = false
  // Ways in which the reports are wrong or the truth cannot be told from them.
  saysAirborne: boolean | undefined    // the reported ground flag, when it is not what the wheels say
  unclear: 'slow' | 'late-flag' | undefined

  #world: World
  #story: Story
  #facts: Facts | undefined
  #truths: Truth[] = []                // one for each step, the last KEEP_MS
  #reports: { report: PositionReport; no: number; heightFt: number; wheelsDown: boolean }[] = []
  #steps = 0; #reported = 0
  finished = false                     // its story is told; it stands where it is
  background = false                   // the scenario does not wait for it to finish

  constructor(world: World, no: number, seed: number, body: Body | ((random: () => number) => Body), begin: (aircraft: Aircraft) => Story, identity?: Identity) {
    this.#world = world
    this.no = no
    this.random = randomFrom(seed, no)
    this.identity = identity ?? identityOf(typeof body === 'function' ? body(this.random) : body, no, this.random)
    this.callsign = this.identity.callsign
    this.#story = begin(this)
    this.#record()
  }

  step(): void {
    if (!this.finished) this.finished = this.#story.next().done === true
    this.#steps++
    if (!this.gone) this.#record()
  }

  vanish(): void {                     // as if it had not been there for the last step either
    this.gone = true
    this.#truths.pop()
  }

  move(to: Pose): void { this.x = to.x; this.y = to.y; this.courseDeg = to.courseDeg }

  touchDown(runway?: string): void {   // with a name: here; without: at another field
    this.wheelsDown = true; this.climbMs = 0; this.toGoM = undefined; this.goAround = false
    if (runway === undefined) return
    this.landedHere = true
    this.#move('arrival', runway)
  }
  liftOff(runway?: string): void {
    this.wheelsDown = false; this.approach = undefined
    if (runway === undefined) return
    this.liftedOffHere = true
    this.#move('departure', runway)
  }
  #move(direction: TrueMovement['direction'], runway: string): void {
    const { aircraftId, agent } = this.identity
    this.#world.landedOrLeft({ aircraftId, agent, direction, wheelsAt: this.#world.now, runway, record: this.#world.record,
      ...(this.callsign === undefined ? {} : { callsign: this.callsign }) })
  }

  truthAt(t: Ms): Truth | undefined { return this.#truths[(t - (this.#truths[0]?.t ?? 0)) / STEP_MS] }

  // The newest report made by `t` that this receiver could hear, unless it is too old to be repeated.
  heardBy(t: Ms, hears: (heightFt: number, wheelsDown: boolean) => boolean): { report: PositionReport; no: number } | undefined {
    if (!this.truthAt(t)) return undefined
    const found = this.#reports.findLast((r) => r.report.observedAt <= t && hears(r.heightFt, r.wheelsDown))
    return found && t - found.report.observedAt <= REPEATED_MS ? found : undefined
  }

  #record(): void {
    const t = this.#world.now, truth = this.#truth(t)
    this.#truths.push(truth)
    if (this.#steps * STEP_MS % this.#world.reportEveryMs === 0 && !this.#world.isSilent(t)) {
      this.#reports.push({ report: this.#report(t), no: this.#reported++, heightFt: truth.heightFt, wheelsDown: this.wheelsDown })
    }
    // Thrown away now and then, not one at a time.
    if (this.#truths.length > 2 * KEEP_MS / STEP_MS) {
      this.#truths.splice(0, this.#truths.length - KEEP_MS / STEP_MS - 1)
      const oldest = t - KEEP_MS - REPEATED_MS
      this.#reports = this.#reports.filter((r) => r.report.observedAt >= oldest)
    }
  }

  #truth(t: Ms): Truth {
    const { airfield } = this.#world, { aircraftId, agent, kind } = this.identity
    const at = airfield.field.toLatLon(this), nm = airfield.field.nmFromCenter(at)
    const vehicle = VEHICLES.includes(this.identity.category)
    const groundSpeedKt = this.speedMs / KT_MS, verticalRateFpm = this.climbMs / FT_M * 60
    const pavement = this.wheelsDown ? airfield.alignedOn(this) : undefined
    if (this.takeoff === 'airborne' && nm > 6) this.takeoff = 'none'

    const role: Truth['role']['value'] = vehicle ? 'vehicle'
      : this.wheelsDown ? this.takeoff === 'roll' ? 'departing' : 'ground'
      : this.airRole === 'arriving' && nm > 45 ? 'passing' : this.airRole
    const phase: Phase = vehicle ? 'vehicle'
      : this.takeoff === 'roll' ? 'takeoff-roll'
      : !this.wheelsDown ? verticalRateFpm > 300 ? 'climbing' : verticalRateFpm < -300 ? 'descending' : 'level'
      : pavement !== undefined ? 'on-runway' : groundSpeedKt >= 3 ? 'taxiing' : 'stopped'
    const runway = vehicle ? 'any' : this.approach ?? pavement ?? (this.wheelsDown || role === 'passing' ? 'none' : 'any')

    const old = this.#facts
    const fact = <T>(value: T, before: TruthFact<T> | undefined): TruthFact<T> =>
      before?.value === value ? before : before ? { value, since: t, was: before.value } : { value, since: t }
    const facts: Facts = this.#facts = {
      role: fact(role, old?.role), phase: fact(phase, old?.phase), takeoff: fact(this.takeoff, old?.takeoff), runway: fact(runway, old?.runway),
      goAround: fact(this.goAround, old?.goAround), liftedOffHere: fact(this.liftedOffHere, old?.liftedOffHere), landedHere: fact(this.landedHere, old?.landedHere),
    }
    const alsoRole: Role[] | undefined = this.unclear === 'slow' ? ['ground', 'departing'] : undefined
    const alsoPhase: Phase[] | undefined = this.unclear === 'slow' ? ['uncertain'] : this.unclear === 'late-flag' ? ['climbing', 'descending', 'level'] : undefined
    return {
      t, aircraftId, agent, kind, ...(this.callsign === undefined ? {} : { callsign: this.callsign }), ...at,
      heightFt: this.wheelsDown ? 0 : this.heightM / FT_M, onGround: this.wheelsDown,
      trackDeg: this.courseDeg, headingDeg: this.courseDeg, groundSpeedKt, verticalRateFpm, ...facts,
      ...(alsoRole ? { role: { ...facts.role, also: alsoRole } } : {}),
      ...(alsoPhase ? { phase: { ...facts.phase, also: alsoPhase } } : {}),
    }
  }

  #report(t: Ms): PositionReport {
    const { airfield: { field, pack } } = this.#world, { aircraftId, category, registration, typeCode } = this.identity
    const { lat, lon } = field.toLatLon(this), directionDeg = round(this.courseDeg, 1) % 360
    const airborne = this.saysAirborne ?? !this.wheelsDown, rateFpm = Math.round(this.climbMs / FT_M * 60)
    return {
      aircraftId, observedAt: t, lat: round(lat, 6), lon: round(lon, 6), ground: airborne ? 'air' : 'ground',
      ...(airborne ? {
        altBaroFt: Math.round(this.heightM / FT_M + pack.elevationMslFt), altGeomHaeFt: Math.round((this.heightM + pack.ellipsoidHeightM) / FT_M),
        baroRateFpm: rateFpm, geomRateFpm: rateFpm,
      } : {}),
      groundSpeedKt: round(this.speedMs / KT_MS, 1), trackDeg: directionDeg, trueHeadingDeg: directionDeg, method: 'adsb', category,
      squawk: '1200', description: 'SIMULATED',
      ...(this.callsign === undefined ? {} : { callsign: this.callsign }), ...(registration === undefined ? {} : { registration }), ...(typeCode === undefined ? {} : { typeCode }),
    }
  }
}

const round = (value: number, digits: number): number => Number(value.toFixed(digits))
