// Joins the rules: for each accepted report, take-off, runway, classifier, movement, in that order.
import { FT_M, NM_M, createField, drawnHeightM } from '@msp-live/model'
import type { AcceptedPosition, AircraftId, AircraftKind, Basis, CreateEngine, Engine, EngineCheckpoint, EngineInput, Fact, Movement, Ms, Phase, RecordedFrame, RecordedStatus, Role, RunwayFact, RunwayInUse, TakeoffState } from '@msp-live/model'
import { createClassifier } from './classify.ts'
import type { ClassifierSample, ClassifierState } from './classify.ts'
import { MOVEMENT, createMovementDetector } from './movements.ts'
import type { MovementSample } from './movements.ts'
import { RUNWAY, createRunwaysInUse, runwayAhead, runwayUnder } from './runways.ts'
import { TAKEOFF, pavementAt, startTakeoff, stepTakeoff, takeoffIsStale } from './takeoff.ts'
import type { TakeoffTrack } from './takeoff.ts'

// Changed whenever a rule or the saved state changes, so an old saved state is not loaded into new rules.
export const ENGINE_VERSION = '2'

const DESCENDING_MS = -1.5             // metres a second, and below this height: on its way down to somewhere
const DESCENDING_BELOW_FT = 6000
const SURFACE_NM = 3, TAXI_KT = 60     // seen this near and this slow on the ground, it is on our surface
const CLIMB_NM = 5, CLIMB_BELOW_FT = 3000 // a first report that climbs inside these can be a take-off from here
const HOLD_MS = 10_000, SEED_OLD_MS = 20_000

// Plain JSON, saved as it is.
interface Tracked {
  t: Ms
  side?: 'ground' | 'air'              // from the last report that said
  headingDeg?: number                  // where the nose pointed last; kept through reports without a direction
  classifier: ClassifierState
  takeoff?: TakeoffTrack               // absent beyond 6 nm
  flewAt?: Ms                          // last seen truly flying, for the take-off rule
  onSurfaceHere: boolean               // was on this airport's surface: when it flies, it lifted off here
  flew: boolean                        // was truly flying: when it is on the ground, it landed
  assigned?: { runway: string; aligned: boolean }
  landedOn?: string; landedAt?: Ms
  touched?: true                       // flying again after a touch-and-go here, until it comes back to land
  toward?: Fact<RunwayFact>            // `assigned` as it would be if it were arriving; for one that only a listing calls that
  told: MovementSample                 // what the movement rule heard last
  status?: RecordedStatus              // absent only until its first report is through
}
interface Saved {
  aircraft: [AircraftId, Tracked][]
  heard: [AircraftId, Ms][]
  runwaysInUse: RunwayInUse[]
  movements: unknown
  untaken: Movement[]
}

// The aircraft a saved state knows. The engine forgets none of them by itself: whoever restarts it does (Picture).
export const aircraftIn = ({ state }: EngineCheckpoint): AircraftId[] => (state as Saved).aircraft.map(([id]) => id)

const isVehicle = (category: string | undefined): boolean => category === 'C1' || category === 'C2'
export const kindOf = (category: string | undefined): AircraftKind => // P-B20
  isVehicle(category) ? 'vehicle' : category === 'A7' ? 'heli' : category === 'A1' || category === 'B1' || category === 'B4' ? 'light' : 'jet'

// `asOf` moves only when the value does.
const factFrom = <T>(before: Fact<T> | undefined, value: T, basis: Basis, t: Ms, same = before?.value === value): Fact<T> =>
  ({ value, basis, source: 'engine', asOf: before && same ? before.asOf : t })

const runwayFact = (before: Fact<RunwayFact> | undefined, runway: RunwayFact, t: Ms): Fact<RunwayFact> =>
  factFrom(before, runway, runway.relation === 'likely' ? 'inferred' : 'observed', t, before?.value.name === runway.name && before.value.relation === runway.relation)

// The least of two, where a missing one says nothing.
const least = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined ? b : b === undefined ? a : Math.min(a, b))

// How seedEngine tells an engine that what it has heard so far was recorded.
const afterSeeding = new WeakMap<Engine, () => void>()

// Throws when `from` has another engineVersion or packId; the caller checks its age.
export const createEngine: CreateEngine = (pack, from, options = {}) => {
  if (from && (from.engineVersion !== ENGINE_VERSION || from.packId !== pack.id)) {
    throw new Error(`This saved state is of engine ${from.engineVersion} at ${from.packId}, not of engine ${ENGINE_VERSION} at ${pack.id}`)
  }
  const saved = from && (structuredClone(from.state) as Saved), { simulated = false } = options
  const field = createField(pack.center), classifier = createClassifier(pack)
  const detector = createMovementDetector(pack, { simulated, ...(saved ? { from: saved.movements } : {}) })
  const inUse = createRunwaysInUse(saved?.runwaysInUse)
  const aircraft = new Map(saved?.aircraft), heard = new Map(saved?.heard)
  let untaken = new Map(saved?.untaken.map((m) => [m.id, m])), at = from?.at ?? 0
  const seeded = new Set<AircraftId>() // known from recorded frames and not heard since

  // One report as the rules read it.
  interface Reading {
    t: Ms; position: AcceptedPosition; nm: number
    said: boolean                      // whether it says if it is on the ground
    onGround: boolean
    trackDeg: number; headingDeg: number | undefined
    kt: number; rateFpm: number
    altFt: number | undefined          // pressure altitude first, as every rule but the runway's has it; none on the ground
    vehicle: boolean
    told: MovementSample
  }
  const read = ({ report: position, identity }: EngineInput, before: Tracked | undefined): Reading => {
    const { observedAt: t, lat, lon, ground, trackDeg, trueHeadingDeg } = position
    // A report that does not say keeps the side last known; with none it is read as in the air.
    const said = ground !== 'unknown', onGround = (said ? ground : before?.side) === 'ground'
    const kt = position.groundSpeedKt ?? 0, rateFpm = onGround ? 0 : position.verticalRateFpm ?? 0
    const altFt = onGround ? undefined : position.altBaroFt ?? position.altGeomHaeFt
    // On the ground the nose says more than the track, and at a standstill the track says nothing.
    const direction = onGround ? trueHeadingDeg ?? trackDeg : trackDeg ?? trueHeadingDeg
    const headingDeg = direction !== undefined && (!onGround || kt > 2 || before?.headingDeg === undefined || trueHeadingDeg !== undefined) ? direction : before?.headingDeg
    const moving = trackDeg ?? trueHeadingDeg
    const told: MovementSample = {
      t, lat, lon, onGround, groundSpeedKt: kt, verticalRateFpm: rateFpm, ...(altFt === undefined ? {} : { altFt }), ...(moving === undefined ? {} : { trackDeg: moving }),
      ...(identity.callsign === undefined ? {} : { callsign: identity.callsign }), ...(identity.registration === undefined ? {} : { registration: identity.registration }),
      ...(identity.typeCode === undefined ? {} : { typeCode: identity.typeCode }), ...(identity.category === undefined ? {} : { category: identity.category }),
    }
    // Nor may it prove a lift-off. A climb is seen in more height, rate or speed than before, so it is given no more.
    if (!said && !onGround && before && !before.told.onGround) {
      const height = least(altFt, before.told.altFt)
      if (height !== undefined) told.altFt = height
      told.groundSpeedKt = Math.min(kt, before.told.groundSpeedKt)
      told.verticalRateFpm = Math.min(rateFpm, before.told.verticalRateFpm ?? 0)
    }
    return { t, position, nm: field.nmFromCenter(position), said, onGround, trackDeg: trackDeg ?? headingDeg ?? 0, headingDeg, kt, rateFpm, altFt, vehicle: isVehicle(identity.category), told }
  }

  const followTakeoff = (a: Tracked, r: Reading): void => {
    if (r.vehicle || r.nm > TAKEOFF.nearNm) { delete a.takeoff; delete a.flewAt; return }
    if (!a.takeoff || takeoffIsStale(a.takeoff, r.t)) { a.takeoff = startTakeoff(); delete a.flewAt }
    // Rolling, and the report does not say: it may have left the ground or not, so nothing is concluded from where it
    // is. It was heard all the same, so the roll does not grow old.
    if (!r.said && a.takeoff.phase === 'roll') { a.takeoff.unsaidAt = r.t; return }
    if (r.onGround) {
      // Remembered for three minutes, so that the rollout and taxi in are an arrival's; then it can depart again.
      if (a.flewAt !== undefined && r.t - a.flewAt > TAKEOFF.flewForgetMs) { delete a.flewAt; a.takeoff.flew = false }
      const { phase } = a.takeoff
      // A take-off is over once it is on the ground again, a rejected one once it is back to a taxi.
      if (phase === 'airborne' || phase === 'climb') { a.takeoff = { ...startTakeoff(), flew: true }; a.flewAt = r.t }
      else if (phase === 'rejected' && r.kt < TAKEOFF.lineupKt) { a.takeoff = startTakeoff(); delete a.flewAt }
    }
    // What was known before this report (C-40): its own first report does not make it one that flew before.
    const arrived = a.flewAt !== undefined
    // Truly flying, not a roll whose ground flag has cleared.
    if (!r.onGround && a.takeoff.phase === 'none') a.flewAt = r.t
    const on = pavementAt(field, pack.runwayEnds, r.position, r.headingDeg), { altFt, groundSpeedKt, verticalRateFpm = 0 } = r.told
    // A go-around climbs away low too.
    const lowNear = !r.onGround && r.nm < CLIMB_NM && (r.altFt ?? 0) - pack.elevationMslFt < CLIMB_BELOW_FT && a.classifier.role !== 'arriving' && !a.classifier.goAround
    stepTakeoff(a.takeoff, { t: r.t, onGround: r.onGround, groundSpeedKt, verticalRateFpm, arrived, lowNear, ...(altFt === undefined ? {} : { altFt }), ...(on ? { on } : {}) })
    if (a.takeoff.liftoff) a.onSurfaceHere = true
    if (a.takeoff.phase === 'roll') { forgetLanding(a); a.flew = false }
  }

  // Its next flight: the landing before it, hours ago perhaps, is no longer what it is doing.
  const forgetLanding = (a: Tracked): void => { delete a.landedOn; delete a.landedAt; delete a.touched; delete a.assigned }
  // It can also leave without a roll: after a touch-and-go, or because nobody reported the roll. A ground flag that
  // flickers in the rollout is not enough. `began`: the take-off rule or the movement rule has just seen it climb.
  const followLiftoff = (a: Tracked, r: Reading, began: boolean): void => {
    const high = a.landedOn !== undefined && r.said && !r.onGround && a.classifier.role !== 'ground' && (r.altFt ?? 0) - pack.elevationMslFt > MOVEMENT.airborneFt
    if (began || high) {
      const touched = a.landedAt !== undefined && r.t - a.landedAt < TAKEOFF.flewForgetMs
      forgetLanding(a)
      if (touched) a.touched = true
    } else if (!r.onGround && a.classifier.role === 'arriving') delete a.touched
  }

  const followRunway = (a: Tracked, r: Reading, role: Role | undefined): void => {
    if (r.onGround) {
      if (r.kt < TAXI_KT && r.nm < SURFACE_NM) a.onSurfaceHere = true
      if (a.assigned && a.flew && a.landedOn === undefined) {
        const under = runwayUnder(field, pack.runwayEnds, r.position, r.trackDeg)
        if (under !== undefined) { a.landedOn = under; a.landedAt = r.t }
      }
      delete a.toward
      return
    }
    if (r.nm > RUNWAY.farNm) { delete a.toward; return }
    const ahead = runwayAhead(field, pack.runwayEnds, r.position, r.trackDeg)
    if (!ahead) return
    // Once lined up, only lining up with another runway changes it.
    if (ahead.aligned || a.toward?.value.relation !== 'aligned') a.toward = runwayFact(a.toward, { name: ahead.end.name, relation: ahead.aligned ? 'aligned' : 'likely' }, r.t)
    // The old rule used the drawn height here, geometric first, and none as nought.
    const heightFt = (drawnHeightM(r.position, pack) ?? 0) / FT_M
    const descending = (r.rateFpm * FT_M) / 60 < DESCENDING_MS && heightFt < DESCENDING_BELOW_FT
    if (role !== 'arriving' && !descending) return
    if (ahead.aligned || !a.assigned?.aligned) a.assigned = { runway: ahead.end.name, aligned: ahead.aligned }
    if (ahead.aligned && ahead.alongM > -RUNWAY.inUseNm * NM_M && heightFt < RUNWAY.inUseBelowFt) inUse.note(ahead.end.name, r.t)
  }

  const classify = (a: Tracked, r: Reading, category: string | undefined, wasSeeded: boolean): void => {
    // A report that does not say proves neither a landing nor a lift-off, and breaks no run of reports that do.
    if (!r.said && (r.onGround || a.classifier.role === 'ground')) return
    const sample: ClassifierSample = {
      t: r.t, onGround: r.onGround, lat: r.position.lat, lon: r.position.lon, trackDeg: r.trackDeg, groundSpeedKt: r.kt, verticalRateFpm: r.rateFpm,
      ...(r.altFt === undefined ? {} : { altFt: r.altFt }), ...(category === undefined ? {} : { category }),
    }
    // Recorded frames that ended a while ago may give a role the aircraft has since left: it climbed out of what history
    // keeps, or flew out of range. Its report then counts twice, 10 s apart, and is taken at its word like a first one.
    const { role, t } = a.classifier
    if (wasSeeded && (role === 'arriving' || role === 'departing') && t !== undefined && r.t - t > SEED_OLD_MS) classifier.step(a.classifier, { ...sample, t: r.t - HOLD_MS })
    classifier.step(a.classifier, sample)
  }

  const phaseOf = (a: Tracked, r: Reading, under: string | undefined): Phase => {
    if (r.vehicle) return 'vehicle'
    // The ground flag clears well before the wheels leave, so until a climb is reported this is a roll.
    if (a.takeoff?.phase === 'roll') return 'takeoff-roll'
    if (!r.onGround) {
      if (a.classifier.role === 'ground' && r.kt < 70) return 'uncertain'
      return r.rateFpm > 300 ? 'climbing' : r.rateFpm < -300 ? 'descending' : 'level'
    }
    return under !== undefined ? 'on-runway' : r.kt >= 3 ? 'taxiing' : 'stopped'
  }

  const statusOf = (a: Tracked, r: Reading, before: RecordedStatus | undefined): RecordedStatus => {
    const { t, onGround } = r, says = a.classifier.role ?? 'passing', takeoff = a.takeoff?.phase
    const under = onGround ? runwayUnder(field, pack.runwayEnds, r.position, r.trackDeg) : undefined
    const phase = phaseOf(a, r, under)
    // A cleared flag on a rejected roll, or a flicker at the gate, is no flight, so what follows is no landing.
    if ((phase === 'climbing' || phase === 'descending' || phase === 'level') && takeoff !== 'rejected') a.flew = true
    const landedHere = a.landedOn !== undefined || a.touched === true || (onGround && a.flew && r.nm < SURFACE_NM)
    const liftedOffHere = a.onSurfaceHere && !onGround && takeoff !== 'roll' // C-42

    // C-41: the classifier wants two reports in the air; the take-off rule has seen the climb.
    const leaving = takeoff === 'roll' || (takeoff === 'airborne' && says === 'ground' && !onGround)
    const role: Role = r.vehicle ? 'vehicle' : leaving ? 'departing' : says
    const observed = r.vehicle || leaving || onGround || says === 'ground' || (role === 'departing' && liftedOffHere) || (role === 'arriving' && landedHere)

    const runway = ((): RunwayFact | undefined => {
      if (r.vehicle) return undefined
      if (a.landedOn !== undefined) return { name: a.landedOn, relation: 'landed' }
      if (under !== undefined) return { name: under, relation: 'on' }
      if (takeoff === 'roll' && a.takeoff?.runway !== undefined) return { name: a.takeoff.runway, relation: 'rolling' }
      if (onGround || !a.assigned || (role !== 'arriving' && !a.assigned.aligned)) return undefined
      return { name: a.assigned.runway, relation: a.assigned.aligned ? 'aligned' : 'likely' }
    })()
    const runwayBefore = before?.runway.state === 'known' ? before.runway : undefined
    return {
      role: factFrom(before?.role, role, observed ? 'observed' : 'inferred', t),
      phase: factFrom(before?.phase, phase, phase === 'uncertain' ? 'inferred' : 'observed', t),
      goAround: a.classifier.goAround, liftedOffHere, landedHere,
      runway: runway
        ? { state: 'known', ...runwayFact(runwayBefore, runway, t) }
        : { state: 'unknown', reason: role === 'arriving' ? 'pending' : 'not-applicable' },
      ...(a.takeoff ? { takeoff: takeoffState(a.takeoff) } : {}),
    }
  }

  const engine: Engine = {
    accept(input) {
      const id = input.aircraftId, before = aircraft.get(id), r = read(input, before)
      at = Math.max(at, r.t)
      if (before && r.t <= before.t) return
      const wasSeeded = seeded.delete(id)
      heard.set(id, r.t)

      const a: Tracked = before ?? { t: r.t, classifier: classifier.start(), onSurfaceHere: false, flew: false, told: r.told }
      a.t = r.t
      if (r.said) a.side = r.onGround ? 'ground' : 'air'
      if (r.headingDeg !== undefined) a.headingDeg = r.headingDeg
      const wasClimb = a.takeoff?.phase === 'climb'
      followTakeoff(a, r)
      followRunway(a, r, a.status?.role.value)
      classify(a, r, input.identity.category, wasSeeded)
      const movement = detector.step(id, r.told)
      if (movement) {
        untaken.set(movement.id, movement)
        if (!movement.partial && movement.direction === 'departure') a.onSurfaceHere = true // C-43
        if (!movement.partial && movement.direction === 'arrival' && movement.runway !== undefined) inUse.note(movement.runway, movement.t)
      }
      // A movement that is only made longer has an older time.
      followLiftoff(a, r, (movement?.direction === 'departure' && movement.t === r.t) || (a.takeoff?.phase === 'climb' && !wasClimb))
      a.told = r.told
      a.status = statusOf(a, r, a.status)
      aircraft.set(id, a)
    },
    tick(now) {
      at = Math.max(at, now)
      // What it was doing 20 s ago on a runway says nothing about now. The rest stays what the last report said.
      for (const a of aircraft.values()) {
        if (a.takeoff && a.status?.takeoff && a.status.takeoff.phase !== 'none' && takeoffIsStale(a.takeoff, now)) a.status = { ...a.status, takeoff: { phase: 'none', why: 'no report for 20 s' } }
      }
      // The movement rule starts again after such a gap anyway.
      for (const [id, t] of heard) if (now - t > MOVEMENT.longGapMs) { detector.forget(id); heard.delete(id) }
    },
    // The movement rule keeps its memory: a gap longer than the 30 s after which an aircraft is taken away can still
    // leave a partial clip.
    remove(id) { aircraft.delete(id); seeded.delete(id) },
    status: (id) => aircraft.get(id)?.status,
    runwayToward: (id) => aircraft.get(id)?.toward,
    runwaysInUse: (now) => inUse.at(now),
    takeMovements() {
      const taken = [...untaken.values()]
      untaken = new Map()
      return taken
    },
    save() {
      const state: Saved = { aircraft: [...aircraft], heard: [...heard], runwaysInUse: inUse.at(at), movements: detector.save(), untaken: [...untaken.values()] }
      return { engineVersion: ENGINE_VERSION, packId: pack.id, at, state: structuredClone(state) }
    },
  }
  afterSeeding.set(engine, () => {
    detector.closeClips()
    for (const id of aircraft.keys()) seeded.add(id)
  })
  return engine
}

const takeoffState = ({ phase, runway, why, rollStartedAt, liftoff }: TakeoffTrack): TakeoffState => ({
  phase, why, ...(runway === undefined ? {} : { runway }), ...(rollStartedAt === undefined ? {} : { rollStartedAt }), ...(liftoff ? { liftoff: { ...liftoff } } : {}),
})

const GONE_MS = 120_000

// Runs recorded frames through an engine with nothing saved. Leaves out simulated frames, and the rows of an aircraft
// that was on the ground and then missing for 2 minutes while frames went on (js/seed.js, goneBefore): it had gone, and
// an old state on the ground would hold a slow climb-out there. Rows in the air are kept across gaps, because the
// aircraft may have been above or beyond what history keeps. Takes and drops the movements it makes: they are in the
// history already.
export const seedEngine = (engine: Engine, frames: RecordedFrame[]): void => {
  const recorded = frames.filter((frame) => !frame.simulated), times = recorded.map((frame) => frame.t)
  const last = new Map<AircraftId, { t: Ms; onGround: boolean }>()
  // Whether frames went on for 2 minutes without it before `t`.
  const goneBefore = (id: AircraftId, t: Ms): boolean => {
    const seen = last.get(id)
    return seen !== undefined && seen.onGround && t - seen.t > GONE_MS && times.some((frame) => frame >= seen.t + GONE_MS && frame < t)
  }
  for (const { t, aircraft } of recorded) {
    for (const { aircraftId, position, identity } of aircraft) {
      if (goneBefore(aircraftId, t)) engine.remove(aircraftId)
      const values = Object.fromEntries(Object.entries(identity).map(([name, fact]) => [name, fact.value])) as EngineInput['identity']
      engine.accept({ aircraftId, report: position, identity: values })
      last.set(aircraftId, { t, onGround: position.ground === 'ground' })
    }
  }
  const end = (times.at(-1) ?? 0) + 1
  for (const id of last.keys()) if (goneBefore(id, end)) engine.remove(id)
  engine.takeMovements()
  afterSeeding.get(engine)?.()
}
