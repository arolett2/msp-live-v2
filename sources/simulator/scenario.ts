// The pure generator. Ports server/synthetic.mjs, with pack values in place of one airport's.
import { FT_M, KT_MS, NM_M } from '@msp-live/model'
import type { AirportPack, Ms } from '@msp-live/model'
import type { CreateScenario, Scenario, ScenarioName, TrueMovement, Truth } from '@msp-live/source-kit'
import { Aircraft, KEEP_MS, randomFrom, STEP_MS } from './aircraft.ts'
import type { Body, Identity, Story, World } from './aircraft.ts'
import { createAirfield } from './airfield.ts'
import type { Airfield, Runway } from './airfield.ts'
import {
  VEHICLE_MS, beginDeparture, beginFinal, beginLevel, climbOut, crossRunway, depart, driveRunwayAndTaxiways, flySlowly, goAround, land, landAndStop, landNearby,
  overfly, rejectTakeOff, takeOffNearby, taxiUpAndDown, touchAndGo, turnOnCourse, wait,
} from './stories.ts'

interface Silence { from: Ms; to: Ms }

// All aircraft of one run, moved on together.
class Traffic implements World {
  readonly airfield: Airfield
  readonly movements: TrueMovement[] = []
  now: Ms
  readonly reportEveryMs: number
  record: TrueMovement['record'] = 'movement'
  readonly #silence: Silence | undefined
  aircraft: Aircraft[] = []
  departed: { aircraft: Aircraft; at: Ms }[] = [] // still in the truths of the last two minutes
  readonly #seed: number
  #made = 0
  #later: { at: Ms; run: () => void }[] = []
  readonly #each: () => void

  constructor(name: ScenarioName, seed: number, airfield: Airfield, startMs: Ms, reportEveryMs: number, silence?: Silence) {
    this.airfield = airfield; this.now = startMs; this.reportEveryMs = reportEveryMs; this.#silence = silence
    this.#seed = seed
    this.#each = CASTS[name](this) ?? (() => {})
  }

  add(body: Body | ((random: () => number) => Body), begin: (a: Aircraft) => Story, identity?: Identity): Aircraft {
    const aircraft = new Aircraft(this, ++this.#made, this.#seed, body, begin, identity)
    this.aircraft.push(aircraft)
    return aircraft
  }
  later(afterMs: number, run: () => void): void { this.#later.push({ at: this.now + afterMs, run }) }
  clear(): void { for (const a of this.aircraft) a.vanish(); this.#sweep() }
  random(): () => number { return randomFrom(this.#seed, 0) }

  isSilent(t: Ms): boolean { return this.#silence !== undefined && t > this.#silence.from && t < this.#silence.to }
  landedOrLeft(movement: TrueMovement): void { this.movements.push(movement) }

  step(): void {
    this.now += STEP_MS
    for (const a of this.aircraft) a.step()
    this.#sweep()
    const due = this.#later.filter((l) => l.at <= this.now)
    this.#later = this.#later.filter((l) => l.at > this.now)
    for (const { run } of due) run()
    this.#each()
  }
  #sweep(): void {
    if (this.aircraft.some((a) => a.gone)) {
      for (const aircraft of this.aircraft) if (aircraft.gone) this.departed.push({ aircraft, at: this.now })
      this.aircraft = this.aircraft.filter((a) => !a.gone)
    }
    while (this.departed[0] && this.departed[0].at < this.now - KEEP_MS) this.departed.shift()
  }
  // Nothing more will happen: every story has been told.
  get over(): boolean { return this.#later.length === 0 && this.aircraft.every((a) => a.finished || a.background) }
}

// ---------------------------------------------------------------- who is in each scenario

// What a scenario starts with; the function it may give back runs after every step.
type Cast = (w: Traffic) => (() => void) | void

const home = (w: Traffic): Runway => w.airfield.runway(w.airfield.pack.simulator.defaultRunway)
// `also` runs after each step of the story and before the report of that step is made.
const arrive = (w: Traffic, also: (a: Aircraft) => void = () => {}, toGoM = 12 * NM_M, identity?: Identity): Aircraft => {
  const runway = home(w)
  return w.add('airliner', (a) => {
    beginFinal(a, runway, toGoM); also(a)
    return (function* () {
      const story = land(a, w.airfield, runway, toGoM)
      while (!story.next().done) { also(a); yield }
      yield* wait(a, 45)
    })()
  }, identity)
}

const airlineTraffic = (rush: boolean): Cast => (w) => {
  const { airfield } = w, { arrivalRunways, departureRunways } = airfield.pack.simulator
  const SPACING_M = 2.8 * NM_M, FARTHEST_M = 14 * NM_M
  const arrivals = (rush ? arrivalRunways : arrivalRunways.slice(0, 1)).map((name) => airfield.runway(name))
  const departures = rush ? departureRunways.map((name) => airfield.runway(name)) : []

  const landing = (runway: Runway, toGoM: number, spreadM = 0): Aircraft => w.add('airliner', (a) => {
    const fromM = toGoM + a.random() * spreadM
    beginFinal(a, runway, fromM)
    return (function* () { yield* land(a, airfield, runway, fromM); yield* wait(a, 45); a.gone = true })()
  })
  const leaving = (choose: (random: () => number) => Runway, holdS: number): Aircraft => w.add('airliner', (a) => {
    const runway = choose(a.random)
    beginDeparture(a, runway)
    return depart(a, airfield, runway, holdS)
  })
  const passing = (body: 'airliner' | 'ga' | 'heli', onItsWay: boolean) => ({ body, aircraft: w.add(body, (a) => overfly(a, body, onItsWay)) })

  const last = arrivals.map((runway) => { // the farthest out on each final
    let farthest: Aircraft | undefined
    for (let toGoM = (rush ? 1.5 : 6) * NM_M; toGoM < FARTHEST_M; toGoM += rush ? SPACING_M : Infinity) farthest = landing(runway, toGoM, 0.4 * NM_M)
    return { runway, farthest }
  })
  departures.forEach((runway, i) => leaving(() => runway, 8 + i * 20))
  if (rush) for (let i = 0; i < 6; i++) { // already on their way out
    w.add('airliner', (a) => {
      const first = departures.slice(0, 2), runway = first[Math.floor(a.random() * first.length)]!
      beginDeparture(a, runway)
      a.takeoff = 'airborne'; a.airRole = 'departing'; a.wheelsDown = false; a.liftedOffHere = true
      a.heightM = 300 + i * 500; a.speedMs = 120
      const story = climbOut(a, airfield, turnOnCourse(a))
      for (let steps = 40 + i * 36; steps > 0; steps--) story.next()
      return story
    })
  }

  const random = w.random(), stands = airfield.stands.map((stand) => ({ stand, order: random() })).sort((p, q) => p.order - q.order)
  for (const { stand } of stands.slice(0, rush ? 96 : 9)) {
    w.add((draw) => draw() < 0.1 ? 'ga' : 'airliner', (a) => { a.move(stand); return wait(a, 0) })
  }
  const room = Math.floor(airfield.taxiwaysM / TAXIWAY_M_EACH), { taxiways } = airfield
  for (let i = 0; i < Math.min(rush ? 54 : 3, room); i++) w.add('airliner', (a) => taxiUpAndDown(a, taxiways))
  for (let i = 0; i < (rush ? 6 : 1); i++) w.add('vehicle', (a) => taxiUpAndDown(a, taxiways, VEHICLE_MS))
  const overhead = [...Array<'airliner'>(rush ? 29 : 5).fill('airliner'), ...Array<'ga'>(rush ? 3 : 1).fill('ga'), 'heli' as const].map((body) => passing(body, true))

  let nextDeparture = w.now + 80_000   // after the three that were waiting
  return () => {
    for (const final of last) {
      const { farthest } = final, toGoM = farthest?.toGoM ?? 0
      if (toGoM < (rush ? FARTHEST_M - SPACING_M : 6 * NM_M)) final.farthest = landing(final.runway, rush ? FARTHEST_M : 12 * NM_M)
    }
    if (rush && w.now >= nextDeparture) {
      leaving((draw) => departures[Math.floor(draw() * departures.length)]!, 8)
      nextDeparture += 40_000
    }
    overhead.forEach(({ body, aircraft }, i) => { if (aircraft.gone) overhead[i] = passing(body, false) })
  }
}
const TAXIWAY_M_EACH = 500             // room for one taxiing aircraft; fewer where there is less

const crowd: Cast = (w) => {
  const { taxiways } = w.airfield, bodies = ['airliner', 'airliner', 'ga', 'heli', 'vehicle'] as const, draw = w.random()
  const replace = (): void => {
    w.clear()
    for (let i = 0; i < 40; i++) {
      const body = bodies[Math.floor(draw() * bodies.length)]!
      if (body === 'vehicle') w.add(body, (a) => taxiUpAndDown(a, taxiways, VEHICLE_MS))
      else if (i % 3 === 0) w.add('airliner', (a) => taxiUpAndDown(a, taxiways))
      else w.add(body, (a) => overfly(a, body, true))
    }
  }
  replace()
  let steps = 0
  return () => { if (++steps % (2000 / STEP_MS) === 0) replace() }
}

// The same single aircraft again and again, a new one each time.
const again = (add: (w: Traffic) => void): Cast => (w) => { add(w); return () => { if (w.aircraft.length === 0) add(w) } }

const oneDeparture = (w: Traffic, how: Parameters<typeof depart>[4] = {}, runway = home(w)): Aircraft => w.add('airliner', (a) => {
  beginDeparture(a, runway)
  return depart(a, w.airfield, runway, 28, how)
})
const inBackground = (a: Aircraft): void => { a.background = true } // the scenario does not wait for it

const CASTS: Record<ScenarioName, Cast> = {
  rush: airlineTraffic(true),
  thin: airlineTraffic(false),
  empty: () => {},
  churn: crowd,
  arrival: again((w) => {
    const runway = home(w), toGoM = 12 * NM_M
    w.add('airliner', (a) => {
      beginFinal(a, runway, toGoM)
      return (function* () { yield* landAndStop(a, runway, toGoM); yield* wait(a, 30); a.gone = true })()
    })
  }),
  departure: again((w) => { oneDeparture(w) }),

  'go-around': (w) => { w.add('airliner', (a) => goAround(a, w.airfield, home(w))) },
  'rejected-takeoff': (w) => {
    w.add('airliner', (a) => {
      beginDeparture(a, home(w))
      return (function* () { yield* wait(a, 28); yield* rejectTakeOff(a, w.airfield, home(w)); yield* wait(a, 45) })()
    })
  },
  overflight: (w) => {
    const turn = w.random()() * 360
    // Far enough on that the 16,000 ft one goes straight out, but first seen before the field.
    for (const [i, heightFt, speedKt, beforeNm] of [[0, 9_000, 340, 40], [1, 16_000, 420, 15], [2, 37_000, 460, 45]] as const) {
      const courseDeg = (turn + i * 110) % 360, back = (courseDeg + 180) * Math.PI / 180, m = beforeNm * NM_M
      w.add('airliner', (a) => beginLevel(a, { x: m * Math.sin(back), y: m * Math.cos(back), courseDeg }, heightFt * FT_M, speedKt))
    }
  },
  vehicle: (w) => { w.add('vehicle', (a) => driveRunwayAndTaxiways(a, w.airfield, home(w))) },
  'runway-crossing': (w) => { w.add('airliner', (a) => crossRunway(a, w.airfield, home(w))) },
  'touch-and-go': (w) => { w.add('airliner', (a) => touchAndGo(a, w.airfield, home(w))) },
  'nearby-field': (w) => {
    for (const place of w.airfield.pack.nearbyFields) {
      w.add('ga', (a) => landNearby(a, w.airfield, place))
      w.add('ga', (a) => takeOffNearby(a, w.airfield, place))
    }
  },
  'early-airborne-flag': (w) => { oneDeparture(w, { flagClearsMs: 100 * KT_MS }) },
  'late-ground-flag': (w) => {
    let downMs = 0
    arrive(w, (a) => {
      const late = a.landedHere && downMs < 8000
      a.saysAirborne = late || undefined; a.unclear = late ? 'late-flag' : undefined
      if (a.landedHere) downMs += STEP_MS
    })
  },
  'callsign-change': (w) => {
    const startMs = w.now
    arrive(w, (a) => {
      const right = a.identity.callsign, wrong = `${right.slice(0, 3)}${9999 - Number(right.slice(3))}`, t = w.now - startMs
      a.callsign = t < 60_000 ? undefined : t < 150_000 ? wrong : right
    })
  },
  'round-trip': (w) => {
    const first = oneDeparture(w)
    let away = false
    return () => {
      if (!first.gone || away) return
      away = true
      w.later(150 * 60_000, () => { arrive(w, undefined, 40 * NM_M, first.identity) })
    }
  },
  'slow-flyer': (w) => {
    w.record = 'nothing'
    w.add('trainer', (a) => flySlowly(a, home(w)))
  },
  'gap-arrival': (w) => { w.record = 'partial'; arrive(w) },
  'gap-departure': (w) => { w.record = 'partial'; oneDeparture(w) },
  'two-sources': (w) => {
    const { airfield } = w, { taxiways, stands } = airfield
    arrive(w)
    oneDeparture(w, {}, airfield.runway(airfield.pack.simulator.departureRunways.find((name) => name !== home(w).name) ?? home(w).name))
    for (let i = 0; i < 2; i++) inBackground(w.add('airliner', (a) => taxiUpAndDown(a, taxiways)))
    for (const stand of stands.slice(0, 2)) inBackground(w.add('airliner', (a) => { a.move(stand); return wait(a, 0) }))
    inBackground(w.add('airliner', (a) => overfly(a, 'airliner', false)))
    // Low enough for both to hear.
    inBackground(w.add('heli', (a) => beginLevel(a, { x: -20_000, y: 12_000, courseDeg: 80 }, 1000 * FT_M, 110)))
  },
}

// ---------------------------------------------------------------- the scenario

const REPORT_EVERY_MS = 1000
const LONGEST_MS = 24 * 3_600_000
const FOR_EVER: readonly ScenarioName[] = ['rush', 'thin', 'empty', 'arrival', 'departure', 'churn']
const AIR_CLOCK_FAST_MS = 4000, GROUND_LATE_MS = 2000

interface Receiver { id: string; partial: boolean; hears(heightFt: number, wheelsDown: boolean): boolean; clockFastMs: number; lateMs: number; losesTypes: boolean }
const ONE: Receiver[] = [{ id: 'main', partial: false, hears: () => true, clockFastMs: 0, lateMs: 0, losesTypes: false }]
const TWO: Receiver[] = [
  { id: 'air', partial: true, hears: (heightFt, wheelsDown) => !wheelsDown && heightFt > 300, clockFastMs: AIR_CLOCK_FAST_MS, lateMs: 0, losesTypes: false },
  { id: 'ground', partial: false, hears: (heightFt) => heightFt <= 1500, clockFastMs: 0, lateMs: GROUND_LATE_MS, losesTypes: true },
]

export const createScenario: CreateScenario = (name, seed, pack, { startMs, reportEveryMs = REPORT_EVERY_MS }): Scenario => {
  if (!(reportEveryMs > 0) || reportEveryMs % STEP_MS !== 0) throw new RangeError(`reportEveryMs is ${reportEveryMs}, should be a multiple of ${STEP_MS}`)
  const airfield = createAirfield(pack)
  // A case that ends is played once beforehand, to know when that is and, for a gap, when the wheels will touch or leave.
  const playedOut = (): Traffic => {
    const w = new Traffic(name, seed, airfield, startMs, reportEveryMs)
    while (!w.over) {
      if (w.now - startMs > LONGEST_MS) throw new Error(`The scenario ${name} does not end at ${pack.id}.`)
      w.step()
    }
    return w
  }
  const whole = FOR_EVER.includes(name) ? undefined : playedOut()
  const around = (beforeS: number, afterS: number): Silence => {
    const { wheelsAt } = whole!.movements[0]!
    return { from: wheelsAt - beforeS * 1000, to: wheelsAt + afterS * 1000 }
  }
  const silence = name === 'gap-arrival' ? around(15, 15) : name === 'gap-departure' ? around(10, 20) : undefined
  const world = new Traffic(name, seed, airfield, startMs, reportEveryMs, silence)
  const receivers = name === 'two-sources' ? TWO : ONE
  const asked = new Map<string, Ms>()

  const receiver = (id = receivers[0]!.id): Receiver => {
    const found = receivers.find((r) => r.id === id)
    if (!found) throw new Error(`The scenario ${name} has no receiver "${id}".`)
    return found
  }
  // Moves the world on to the last step at or before t, and gives that step's time.
  const reach = (t: Ms): Ms => {
    if (!(t >= startMs)) throw new RangeError(`${t} is before the scenario starts`)
    const step = startMs + Math.floor((t - startMs) / STEP_MS) * STEP_MS
    while (world.now < step) world.step()
    if (step < world.now - KEEP_MS) throw new RangeError(`${t} is more than ${KEEP_MS / 1000} s back`)
    return step
  }
  const everyone = (): Aircraft[] => [...world.departed.map((d) => d.aircraft), ...world.aircraft]

  return {
    name, seed, startMs, ...(whole ? { endsAt: whole.now } : {}),
    receivers: receivers.map(({ id, partial }) => ({ id, partial })),
    batch: (t, id) => {
      const { hears, clockFastMs, lateMs, losesTypes, id: name } = receiver(id)
      if (t < (asked.get(name) ?? startMs)) throw new RangeError(`${t} is before the last time asked for`)
      reach(t)
      asked.set(name, t)
      const asOf = t - lateMs, step = asOf < startMs ? undefined : reach(asOf)
      const positions = step === undefined ? [] : everyone().flatMap((a) => {
        const heard = a.heardBy(step, hears)
        if (!heard) return []
        const { typeCode, ...rest } = heard.report, keepsType = typeCode !== undefined && !(losesTypes && (heard.no + a.no) % 3 === 0)
        return [{ ...rest, ...(keepsType ? { typeCode } : {}), observedAt: rest.observedAt + clockFastMs }]
      })
      return { providerNow: t + clockFastMs, positions }
    },
    truths: (t) => { const step = reach(t); return everyone().flatMap((a): Truth[] => { const truth = a.truthAt(step); return truth ? [truth] : [] }) },
    truthFor: (aircraftId, t) => {
      const step = reach(t)
      for (const a of everyone()) if (a.identity.aircraftId === aircraftId) { const truth = a.truthAt(step); if (truth) return truth }
      return undefined
    },
    movements: (t) => { reach(t); return world.movements.filter((m) => m.wheelsAt <= t) },
    trueTime: (providerTime, id) => providerTime - receiver(id).clockFastMs,
  }
}
