// One aircraft's recorded reports cut into flights. Ports splitLegs and its readers in js/legs.js.
//
// The address is the airframe; a leg is one flight of it; a callsign is what it sent at a time. A corrected or late
// callsign stays in its leg, and an aircraft that leaves and returns hours later under the same callsign flies two.
// A leg ends at a gap over 40 min, unless the aircraft stood in one place across it, or on the ground between a landing
// and a lift-off at least 4 min later. Nothing else ends one: not a callsign, midnight, an hour file or a restart.
import { createField } from '@msp-live/model'
import type { AircraftId, AirportPack, Direction, Field, Ms } from '@msp-live/model'
import { MOVEMENT, aboveField, stepWheels } from './movements.ts'
import type { MovementSample, WheelEvent, WheelState } from './movements.ts'

export interface Leg {
  aircraftId: AircraftId
  start: Ms; end: Ms
  reports: number
  startReason: 'first' | 'gap' | 'turnaround'
  endReason: 'last' | 'gap' | 'turnaround'
  callsigns: { t: Ms; callsign: string }[] // each from when it was first sent
  callsign?: string                    // the one held longest; the later on a tie
  liftoffs: LegEvent[]; landings: LegEvent[]
  departedHere?: { t: Ms; how: 'observed' | 'inferred' }
  arrivedHere?: { t: Ms; how: 'observed' | 'inferred' }
  gaps: { from: Ms; to: Ms }[]
  uncertain: { origin: boolean; destination: boolean; boundary: boolean; callsign: boolean }
}
export interface LegEvent { t: Ms; notBefore: Ms; here: boolean }

// An end just outside the record is inferred from the 1 to 3 min next to it: farther from the airport and higher. The
// centre is beside the runways, so distances are compared over minutes, not from report to report.
const AWAY = { fromMs: 60_000, toMs: 180_000, holeMs: 60_000, nm: 1, ft: 500 } as const

const wheelEvents = (reports: MovementSample[]): (WheelEvent & { index: number })[] => {
  const state: WheelState = {}
  return reports.flatMap((report, index) => { const event = stepWheels(state, report); return event ? [{ ...event, index }] : [] })
}

// Where the next leg starts, between a landing (index of its first report on the ground) and a lift-off: at a new
// callsign; else, as a guess, after the longest hole there, in the middle of the longest stop, or halfway.
const turnaround = (reports: MovementSample[], landing: number, liftoff: number): { index: number; guessed: boolean } => {
  let known = reports.slice(0, landing + 1).findLast((r) => r.callsign !== undefined)?.callsign
  let hole: { index: number; ms: number } | undefined, stop: { from: number; to: number; ms: number } | undefined, stoppedAt: number | undefined
  for (let index = landing + 1; index < liftoff; index++) {
    const report = reports[index]!, { callsign } = report
    if (callsign !== undefined && known !== undefined && callsign !== known) return { index, guessed: false }
    known ??= callsign
    const ms = report.t - reports[index - 1]!.t
    if (ms > MOVEMENT.shortGapMs && ms > (hole?.ms ?? 0)) hole = { index, ms }
    if (!report.onGround || report.groundSpeedKt >= MOVEMENT.stoppedKt) { stoppedAt = undefined; continue }
    stoppedAt ??= index
    const stoppedMs = report.t - reports[stoppedAt]!.t
    if (!stop || stoppedMs > stop.ms) stop = { from: stoppedAt, to: index, ms: stoppedMs }
  }
  if (hole) return { index: hole.index, guessed: true }
  return { index: Math.max(landing + 1, stop ? (stop.from + stop.to + 1) >> 1 : (landing + liftoff) >> 1), guessed: true }
}

export const splitLegs = (aircraftId: AircraftId, reports: MovementSample[], pack: AirportPack): Leg[] => {
  const field = createField(pack.center), all = reports.map((r) => aboveField(r, pack)).sort((a, b) => a.t - b.t), legs: Leg[] = []
  let from = 0, startReason: Leg['startReason'] = 'first'
  for (let to = 1; to <= all.length; to++) {
    const before = all[to - 1]!, after = all[to]
    if (after) {
      if (after.t - before.t <= MOVEMENT.longGapMs) continue
      if (before.onGround && after.onGround && field.nmBetween(before, after) < MOVEMENT.samePlaceNm) continue
    }
    // One piece of record without a long gap, cut where it turned around.
    const piece = all.slice(from, to), events = wheelEvents(piece)
    let start = 0, guessed = false
    events.forEach((landing, i) => {
      const liftoff = events[i + 1]
      if (landing.direction !== 'arrival' || liftoff?.direction !== 'departure' || liftoff.t - landing.t < MOVEMENT.turnaroundMs) return
      const cut = turnaround(piece, landing.index, liftoff.index)
      if (cut.index <= start) return
      legs.push(describe(aircraftId, piece.slice(start, cut.index), field, startReason, 'turnaround', guessed || cut.guessed))
      start = cut.index; startReason = 'turnaround'; guessed = cut.guessed
    })
    legs.push(describe(aircraftId, piece.slice(start), field, startReason, after ? 'gap' : 'last', guessed))
    from = to; startReason = 'gap'
  }
  return legs
}

const describe = (aircraftId: AircraftId, reports: MovementSample[], field: Field, startReason: Leg['startReason'], endReason: Leg['endReason'], boundary: boolean): Leg => {
  const first = reports[0]!, last = reports.at(-1)!
  const events = wheelEvents(reports).map(({ direction, t, notBefore, at }) => ({ direction, t, notBefore, here: field.nmFromCenter(at) < MOVEMENT.surfaceNm }))
  const those = (direction: Direction): LegEvent[] => events.filter((e) => e.direction === direction).map(({ t, notBefore, here }) => ({ t, notBefore, here }))
  const liftoffs = those('departure'), landings = those('arrival')

  const callsigns: Leg['callsigns'] = [], held = new Map<string, number>(), gaps: Leg['gaps'] = []
  reports.forEach((report, i) => {
    const before = reports[i - 1], current = callsigns.at(-1)?.callsign
    if (before && current !== undefined) held.set(current, (held.get(current) ?? 0) + report.t - before.t)
    if (before && report.t - before.t > MOVEMENT.shortGapMs) gaps.push({ from: before.t, to: report.t })
    if (report.callsign !== undefined && report.callsign !== current) callsigns.push({ t: report.t, callsign: report.callsign })
  })
  let callsign: string | undefined
  for (const entry of callsigns) if (callsign === undefined || (held.get(entry.callsign) ?? 0) >= (held.get(callsign) ?? 0)) callsign = entry.callsign

  // Low and near at the edge of the record, and `inwards` from there it was farther away and higher.
  const cutOff = (edge: MovementSample, inwards: MovementSample[]): boolean => {
    if (edge.onGround || edge.altFt === undefined || edge.altFt >= MOVEMENT.lowFt || field.nmFromCenter(edge) >= MOVEMENT.nearNm) return false
    let previous = edge, far: MovementSample | undefined
    for (const report of inwards) {
      const ms = Math.abs(report.t - edge.t)
      if (report.onGround || Math.abs(report.t - previous.t) > AWAY.holeMs || ms > AWAY.toMs) break
      if (ms >= AWAY.fromMs) far = report
      previous = report
    }
    return far?.altFt !== undefined && far.altFt >= edge.altFt + AWAY.ft && field.nmFromCenter(far) >= field.nmFromCenter(edge) + AWAY.nm
  }
  const end = (observed: LegEvent | undefined, any: LegEvent[], edge: MovementSample, inwards: MovementSample[]): Leg['departedHere'] =>
    observed ? { t: observed.t, how: 'observed' } : any.length === 0 && cutOff(edge, inwards) ? { t: edge.t, how: 'inferred' } : undefined
  const departedHere = end(liftoffs.find((e) => e.here), liftoffs, first, reports.slice(1))
  const arrivedHere = end(landings.findLast((e) => e.here), landings, last, reports.slice(0, -1).reverse())
  return {
    aircraftId, start: first.t, end: last.t, reports: reports.length, startReason, endReason, callsigns, liftoffs, landings, gaps,
    ...(callsign === undefined ? {} : { callsign }), ...(departedHere ? { departedHere } : {}), ...(arrivedHere ? { arrivedHere } : {}),
    // First or last seen in the air: where it came from, or went, is not in the record.
    uncertain: { origin: !first.onGround && !departedHere, destination: !last.onGround && !arrivedHere, boundary, callsign: callsign === undefined },
  }
}

export const legAt = (legs: Leg[], t: Ms): Leg | undefined => legs.find((leg) => leg.start <= t && t <= leg.end)

// `inferred`: none had been sent by then, so it is the first one the same leg sent later.
export const callsignAt = (leg: Leg, t: Ms): { callsign: string; inferred: boolean } | undefined => {
  const sent = leg.callsigns.findLast((c) => c.t <= t), entry = sent ?? leg.callsigns[0]
  return entry && { callsign: entry.callsign, inferred: !sent }
}

// From this leg's own evidence only: a departure after it left here and before any later landing, an arrival before it
// lands here and after any earlier lift-off, 'both' when it left and came back in one leg.
export const legDirectionAt = (leg: Leg, t: Ms, options: { observedOnly?: boolean } = {}): Direction | 'both' | undefined => {
  const inferred = (end: Leg['departedHere'], direction: Direction) => end?.how === 'inferred' && !options.observedOnly ? [{ t: end.t, here: true, direction }] : []
  const events = [
    ...leg.liftoffs.map((e) => ({ ...e, direction: 'departure' as const })), ...inferred(leg.departedHere, 'departure'),
    ...leg.landings.map((e) => ({ ...e, direction: 'arrival' as const })), ...inferred(leg.arrivedHere, 'arrival'),
  ].sort((a, b) => a.t - b.t)
  const before = events.findLast((e) => e.t <= t), after = events.find((e) => e.t > t)
  const departed = before?.direction === 'departure' && before.here, arrives = after?.direction === 'arrival' && after.here
  return departed && arrives ? 'both' : departed ? 'departure' : arrives ? 'arrival' : undefined
}
