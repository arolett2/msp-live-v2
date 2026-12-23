// Arriving, departing, on the ground, passing. Ports js/classify.js; its numbers for one airport are in the pack.
//
// Each report in the air is judged on its own (`verdictOf`): distance, height against the climbs and descents this
// airport's traffic really flies, direction, vertical rate, speed, and whether it is low near another field. The role
// follows those verdicts slowly: a new one needs verdicts that agree for 10 s. Most level flight gives no verdict, so an
// arrival stays arriving through downwind and base legs, and a departure through a level-off. Level flight can start
// an arrival but never turns a departure into one, and starts a departure only on a first report. A first report is
// taken at its word.
//
//   ground     until two reports in a row are in the air above 80 kt, or in the air and 500 ft up (C-02)
//   arriving   until it lands, or the verdicts disagree for 10 s. After an approach it stays arriving within 15 nm: a
//              climb then is a go-around
//   departing  until out of range, slow, at another field, or coming back down toward the airport
//   passing    overflights, traffic of other fields, light aircraft below, helicopters
//
// Some things seen earlier are remembered, and only ever stop a call: low at another field, it is that field's; well
// under the arrival flow, it is not arriving; outbound under the slowest climb, it is not departing. All are forgotten
// once it is low over the airport or on a final. The route database is not used: an outdated route must not hold a
// wrong role against what the aircraft does.
import { M_PER_DEG, angleBetweenDeg, createField, runwayOffset } from '@msp-live/model'
import type { AirportPack, Line, Ms, Role } from '@msp-live/model'

export interface ClassifierSample {
  t: Ms
  onGround: boolean
  lat: number; lon: number
  altFt?: number                       // altBaroFt, else altGeomHaeFt; absent on the ground
  trackDeg?: number
  groundSpeedKt: number                // 0 when not reported
  verticalRateFpm: number              // 0 when not reported
  category?: string
}
// Plain JSON, saved with the engine. The old Infinity is an absent field here.
export interface ClassifierState {
  role?: Role                          // absent before the first report
  t?: Ms
  samples: number
  groundRun: number; airRun: number
  pending?: { role: Role; since: Ms }
  smoothedRateFpm?: number
  lowestNearFt?: number; lowestOnFinalFt?: number
  goAround: boolean
  otherField?: string                  // 'elsewhere', or a nearby field's id
  underArrivals: boolean; underDepartures: boolean
  outboundSince?: Ms
}
export interface Classifier {
  start(): ClassifierState
  // Changes `state` and gives it back. A report no newer than the last one changes nothing.
  step(state: ClassifierState, sample: ClassifierSample): ClassifierState
}

const HOLD_MS = 10_000, RATE_SMOOTHING_MS = 10_000
// An arrival flies away from the airport only on a downwind leg or a hold's outbound leg: minutes, not more (the longest
// recorded was 201 s). Level or climbing away for longer than this, it is not arriving.
const OUTBOUND_MS = 300_000
const CLIMB_FPM = 500, DESCENT_FPM = -500 // smoothed vertical rate that counts as a climb or a descent
const FLYING_KT = 80, FLYING_FT = 500
const NO_HEIGHT_FT = 99_999            // the rules read an unknown altitude as very high, so it is never low anywhere
const RAD = Math.PI / 180
const NM = M_PER_DEG / 60               // the nautical mile of these rules, a sixtieth of a degree, in metres

// final      lined up with one of our runways on the way down
// arriving, departing   on this airport's profiles
// low        climbing, but under the slowest climb from here
// level-in   level where arrivals fly level: can start an arrival, does not turn a departure into one
// level-out  level straight out at a departure's level-off height, which an overflight also is: only for a first report
// not-ours   certainly not: out of range, slow, at another field
// off-profile   on no profile of ours
// not-arriving  level and too high to arrive; says nothing about a departure
type Verdict = 'final' | 'arriving' | 'departing' | 'low' | 'level-in' | 'level-out' | 'not-ours' | 'off-profile' | 'not-arriving'

export const createClassifier = (pack: Pick<AirportPack, 'center' | 'elevationMslFt' | 'runwayEnds' | 'nearbyFields' | 'classifier'>): Classifier => {
  const { rangeNm, farNm, behindNm, fitLow, fitHigh, climbTable, bands } = pack.classifier
  const field = createField(pack.center)
  const at = (line: Line, nm: number): number => line.baseFt + line.ftPerNm * nm
  const slowestDepartureFt = (nm: number): number => (nm < bands.depMin.fromNm ? -Infinity : Math.min(bands.depMin.capFt, at(bands.depMin, nm)))

  // How well a climb out of here explains where the aircraft is, how high and which way it is going: 0 is the typical
  // climb, -1 and +1 the slowest and fastest recorded. The distance flown is taken as the shortest smooth path that
  // arrives on its track: the arc nm * phi / sin(phi) for a track phi off straight away. So flying toward the field is
  // ruled out: no climb is that slow.
  const climbFit = (s: ClassifierSample, track: number, nm: number, heightFt: number): number => {
    const phi = angleBetweenDeg(track, field.bearingDeg(field.center, s)) * RAD
    if (phi > 3) return -Infinity
    const flown = phi < 0.02 ? nm : (nm * phi) / Math.sin(phi)
    const last = climbTable.length - 1, found = climbTable.findIndex(([d], i) => i > 0 && d >= flown), i = found < 0 ? last : found
    const a = climbTable[i - 1]!, b = climbTable[i]!, k = Math.min(1, (flown - a[0]) / (b[0] - a[0]))
    const slowest = a[1] + (b[1] - a[1]) * k, typical = a[2] + (b[2] - a[2]) * k, fastest = a[3] + (b[3] - a[3]) * k
    return heightFt < typical ? (heightFt - typical) / (typical - slowest) : (heightFt - typical) / (fastest - typical)
  }

  // Lined up with one of our runways and on the way down: within 15 nm, in a funnel 0.3 nm wide at the threshold and
  // 1.35 nm at 15 nm, within 25 degrees, not climbing, and between a 2 degree path (about where aircraft join the final
  // from below) and well above the usual 3 degrees. Lower than that it is crossing under the approach. Whatever its speed
  // or what it did before, it is landing here: a headwind final is slow over the ground.
  const onFinal = (s: ClassifierSample, track: number, heightFt: number, rate: number): boolean =>
    rate <= CLIMB_FPM && pack.runwayEnds.some((end) => {
      if (angleBetweenDeg(track, end.trueBearingDeg) > 25) return false
      const { alongM, acrossM } = runwayOffset(field, end, s), before = -alongM / NM
      return before >= 0 && before <= 15 && acrossM / NM <= 0.3 + 0.07 * before && heightFt >= 212 * before - 300 && heightFt <= 450 * before + 800
    })

  // Low near another field and closer to it than to ours: landing there or just taken off from there.
  const atOtherField = (s: ClassifierSample, track: number, nm: number, descending: boolean, climbing: boolean): string | undefined =>
    pack.nearbyFields.find((other) => {
      const away = field.nmBetween(s, other), aboveFt = (s.altFt ?? NO_HEIGHT_FT) - other.elevationFt
      if (away > 6 || away > nm) return false
      if (away < 3 && aboveFt < 2000) return true // in its circuit
      if (descending && angleBetweenDeg(track, field.bearingDeg(s, other)) < 35 && aboveFt < 1000 + 300 * away && s.groundSpeedKt < 220) return true
      return climbing && angleBetweenDeg(track, field.bearingDeg(other, s)) < 50 && aboveFt < 1200 + 500 * away && (s.groundSpeedKt < 220 || away < 2)
    })?.id

  // One report in the air, read on its own. Undefined: no evidence either way, as most level flight.
  // `off`: 0 pointed at the airport, 180 straight away from it.
  const verdictOf = (s: ClassifierSample, track: number, nm: number, off: number, heightFt: number, rate: number, otherField: string | undefined): Verdict | undefined => {
    const kt = s.groundSpeedKt
    // How far the track, traced back, passes from the airport.
    const tracedBackNm = off > 90 ? nm * Math.sin((180 - off) * RAD) : Infinity
    if (nm > rangeNm || s.category === 'A7' || kt < FLYING_KT) return 'not-ours'
    if (onFinal(s, track, heightFt, rate)) return 'final'
    if (otherField) return 'not-ours'
    // Jets and turboprops are faster than this out here (the slowest recorded beyond 20 nm: 186 kt).
    const slow = nm >= 6 && kt < (nm >= 20 ? 170 : 140)
    if (rate > CLIMB_FPM) {
      if (nm < 5 && heightFt < 5000) return 'departing' // just off our runways
      if (heightFt > at(bands.depMax, nm) || slow) return 'off-profile'
      // Too low to have climbed from here along the shortest path: another field's. Far out and above the fastest climbs:
      // more likely a climb that began somewhere else. Close in that only means a longer way round.
      const fit = climbFit(s, track, nm, heightFt)
      if (fit < fitLow) return 'low'
      if (nm > farNm && fit > fitHigh) return 'off-profile'
      // Climbing away: close in, anywhere outward; farther out, on a track that traced back passes near the airport,
      // because a departure turns on course within a few miles.
      return (nm < 8 ? off >= 60 : off > 90 && tracedBackNm <= behindNm) ? 'departing' : 'off-profile'
    }
    if (rate < DESCENT_FPM) {
      if (heightFt < at(bands.arrMin, nm) || heightFt > at(bands.arrMax, nm) || slow) return 'off-profile'
      if (off <= 75) return 'arriving'
      // Downwind or base leg; else descending away from here.
      return nm < 20 && !(nm < 8 && off > 100 && heightFt < 4000) ? 'arriving' : 'off-profile'
    }
    if (nm >= 8 && tracedBackNm <= 10 && heightFt >= 10_000 && heightFt <= 25_000) return 'level-out'
    if (heightFt > at(bands.lvlAny, nm)) return off < 120 ? 'off-profile' : 'not-arriving'
    if (nm < 3 && heightFt < 1500 && off > 90) return undefined // over the runways: landing, or just lifted off
    if (kt >= 140 && kt < 270 && heightFt >= at(bands.arrMin, nm)) { // below 10,000 ft: 250 kt and some wind
      if (nm < 12 && heightFt < 4000 && (off < 150 || nm < 6) && (nm >= 3 || heightFt < 1500)) return 'level-in' // low and fast near us: our circuit
      if (nm < 25 && off <= 60 && heightFt <= at(bands.lvlMax, nm)) return 'level-in' // pointed at us, under the profile
    }
    return undefined
  }

  const stepOnGround = (state: ClassifierState, s: ClassifierSample, nm: number): void => {
    const { role } = state
    state.groundRun++; state.airRun = 0
    delete state.smoothedRateFpm; delete state.pending
    // One report on the ground at speed does not end a flight.
    if (role !== undefined && role !== 'vehicle' && role !== 'ground' && state.groundRun < 2 && s.groundSpeedKt >= 50) return
    if (role !== 'ground') {
      delete state.otherField; delete state.lowestNearFt; delete state.lowestOnFinalFt; delete state.outboundSince
      if (nm > 4) state.otherField = 'elsewhere'
      state.goAround = state.underArrivals = state.underDepartures = false
    }
    state.role = 'ground'
  }

  // On the ground until now. One odd report while taxiing is noise, so it takes two.
  const stepLiftoff = (state: ClassifierState, s: ClassifierSample, nm: number, heightFt: number): void => {
    const role: Role = state.otherField === undefined && nm < 6 ? 'departing' : 'passing'
    const high = s.altFt !== undefined && heightFt >= FLYING_FT
    // Here `pending` marks that the report before this one was high enough.
    if ((state.airRun >= 2 && s.groundSpeedKt > FLYING_KT) || (high && state.pending)) {
      state.role = role
      delete state.pending
    } else if (high) state.pending = { role, since: s.t }
    else delete state.pending
  }

  const stepInAir = (state: ClassifierState, s: ClassifierSample, nm: number, elapsedMs: number): void => {
    const { t } = s, track = s.trackDeg ?? 0
    state.airRun++; state.groundRun = 0
    const heightFt = (s.altFt ?? NO_HEIGHT_FT) - pack.elevationMslFt
    const off = angleBetweenDeg(track, field.bearingDeg(s, field.center))
    const was = state.smoothedRateFpm
    const rate = state.smoothedRateFpm = was === undefined ? s.verticalRateFpm : was + (s.verticalRateFpm - was) * (1 - Math.exp(-elapsedMs / RATE_SMOOTHING_MS))
    if (state.role === 'ground') { stepLiftoff(state, s, nm, heightFt); return }

    const nearby = atOtherField(s, track, nm, rate < DESCENT_FPM, rate > CLIMB_FPM)
    // An arrival in our flow, not under it, that passes a nearby field on its base leg is not landing there.
    const inFlow = state.role === 'arriving' && heightFt >= at(bands.arrMin, nm)
    if (nearby !== undefined && !inFlow) state.otherField = nearby
    // Well below the heights our traffic flies at this distance: not arriving, or, outbound, not departing.
    if (nm > 12 && heightFt < at(bands.arrMin, nm) - 300) state.underArrivals = true
    if (nm > 12 && off > 90 && heightFt < slowestDepartureFt(nm) - 300) state.underDepartures = true
    if (off >= 120 && rate > DESCENT_FPM) state.outboundSince ??= t
    else if (off < 90 || rate < DESCENT_FPM) delete state.outboundSince

    const verdict = verdictOf(s, track, nm, off, heightFt, rate, nearby)
    // Climbing under our slowest climb: another field's, unless it is already known to be our departure.
    if (verdict === 'low' && nm > 8 && off >= 120 && state.role !== 'departing') state.underDepartures = true
    const final = verdict === 'final'
    if ((nm < 4 && heightFt < 2500) || final) { delete state.otherField; state.underArrivals = state.underDepartures = false }

    let says = verdict
    if (verdict === 'not-ours' && nearby !== undefined && inFlow) says = undefined
    else if (verdict === 'low') says = 'off-profile'
    else if (final) says = 'arriving'
    else if (verdict === 'level-in') says = state.role === 'departing' ? undefined : 'arriving'
    else if (verdict === 'level-out') says = state.role === undefined ? 'departing' : undefined
    if (says === undefined && verdict !== 'level-out' && state.role === 'arriving' && state.outboundSince !== undefined && t - state.outboundSince > OUTBOUND_MS) says = 'not-arriving'
    if (state.otherField !== undefined && (says === 'arriving' || says === 'departing')) says = 'not-ours'
    if ((state.underArrivals && says === 'arriving') || (state.underDepartures && says === 'departing')) says = 'off-profile'
    if (state.role === undefined || state.role === 'vehicle') {
      state.role = says === 'arriving' || says === 'departing' ? says : 'passing'
      delete state.pending
      return
    }

    // Go-around: within 15 nm of an approach here (on a final, or low within 5 nm), climbing or slowing is still the
    // arrival, on a missed approach and its circuit.
    if (state.role === 'arriving') {
      if (nm <= 5 && rate < 100) state.lowestNearFt = Math.min(state.lowestNearFt ?? Infinity, heightFt)
      if (final) state.lowestOnFinalFt = Math.min(state.lowestOnFinalFt ?? Infinity, heightFt)
      const lowNear = state.lowestNearFt !== undefined && state.lowestNearFt < 1500
      if ((lowNear && heightFt - state.lowestNearFt! > 1500) || (state.lowestOnFinalFt !== undefined && heightFt - state.lowestOnFinalFt > 800)) state.goAround = true
      if ((lowNear || state.lowestOnFinalFt !== undefined) && (says === 'departing' || says === 'off-profile') && nm < 15) says = undefined
    }
    // What a verdict can change. A departure is not dropped for climbing faster or higher than usual.
    const role: Role | undefined = says === 'arriving' || says === 'departing' ? says
      : says === 'not-ours' ? 'passing'
      : says === 'not-arriving' ? (state.role === 'arriving' ? 'passing' : undefined)
      : says === 'off-profile' && state.role !== 'departing' ? 'passing' : undefined
    if (role === undefined || role === state.role) delete state.pending
    else if (state.pending?.role !== role) state.pending = { role, since: t }
    else if (t - state.pending.since >= HOLD_MS) { state.role = role; delete state.pending }
  }

  return {
    start: () => ({ samples: 0, groundRun: 0, airRun: 0, goAround: false, underArrivals: false, underDepartures: false }),
    step(state, s) {
      if (state.t !== undefined && s.t <= state.t) return state
      const elapsedMs = state.t === undefined ? 0 : s.t - state.t, nm = field.nmFromCenter(s)
      state.t = s.t; state.samples++
      if (s.category === 'C1' || s.category === 'C2') state.role = 'vehicle'
      else if (s.onGround) stepOnGround(state, s, nm)
      else stepInAir(state, s, nm, elapsedMs)
      return state
    },
  }
}
