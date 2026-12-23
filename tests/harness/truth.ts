import type { Flight, Movement, Ms } from '@msp-live/model'
import type { Scenario, TrueMovement, TruthFact } from '@msp-live/source-kit'

export const GRACE_MS = 15_000
const PARTIAL_MS = 60_000              // the gaps of the scenarios are 30 s
const GAP_MS = 20_000                  // a longer silence than this and the rules start again

// Compares flights with a scenario's truth, one flight at a time. It remembers when each aircraft was first heard, its
// gaps, and whether its roll was reported, because the rules depend on them: use one checker for a whole run and give it
// every flight at every step, in order. The rules are in docs/ARCHITECTURE.md, "Comparing with the truth".
export interface TruthChecker {
  check(flight: Flight): string[]      // what the flight says that the truth does not allow, one line each
  readonly judged: number              // reports judged; the same report again counts once. For check.sample()
  readonly skipped: number             // reports in a time of grace
}

const time = (scenario: Scenario, t: Ms): string => `at ${((t - scenario.startMs) / 1000).toFixed(1)} s`

export const createTruthChecker = (scenario: Scenario): TruthChecker => {
  interface Heard { since: Ms; last: Ms; rollReported: boolean } // `since`: the first report, or the first after a gap
  const heard = new Map<string, Heard>()
  let judged = 0, skipped = 0

  return {
    get judged() { return judged },
    get skipped() { return skipped },
    check(flight) {
      const { aircraftId, position: { observedAt: t }, runway } = flight
      const name = `${aircraftId}${flight.callsign ? ` ${flight.callsign.value}` : ''} ${time(scenario, t)}`
      let memory = heard.get(aircraftId)
      // A report is judged once, when it is new. Later the rules may rightly let go of what it said: a roll with no more
      // reports goes stale, while the truth for that moment stays a roll.
      if (memory && t === memory.last) return []
      if (memory && t < memory.last) return [`${name}: observedAt went back ${memory.last - t} ms`]
      if (!memory) heard.set(aircraftId, memory = { since: t, last: t, rollReported: false })
      else if (t - memory.last > GAP_MS) { memory.since = t; memory.rollReported = false }
      memory.last = t

      const truth = scenario.truthFor(aircraftId, t)
      if (truth?.takeoff.value === 'roll') memory.rollReported = true
      else if (truth?.takeoff.value === 'lineup') memory.rollReported = false
      if (t - memory.since <= GRACE_MS) { skipped++; return [] }
      judged++
      if (!truth) return [`${name}: no such aircraft in the truth`]

      const problems: string[] = []
      function judge<T extends string | boolean>(
        field: string, fact: TruthFact<T>, said: string, right: (allowed: T) => boolean, unsure = false,
      ): void {
        const allowed = [fact.value, ...fact.also ?? []]
        const changing = t - fact.since <= GRACE_MS
        if (changing && fact.was !== undefined) allowed.push(fact.was)
        if (allowed.some(right) || (changing && unsure)) return
        problems.push(`${name}: ${field} is ${said}, should be ${allowed.join(' or ')}`)
      }

      const role = flight.role.value, phase = flight.phase.value, takeoff = flight.takeoff?.phase ?? 'none'
      judge('role', truth.role, role, (allowed) =>
        allowed === role || (allowed === 'airborne' && role !== 'ground' && role !== 'vehicle'))
      judge('phase', truth.phase, phase, (allowed) => allowed === phase, phase === 'uncertain')
      const { rollReported } = memory
      judge('takeoff', truth.takeoff, takeoff, (allowed) =>
        allowed === takeoff || (allowed === 'airborne' && takeoff === 'climb' && !rollReported))
      const known = runway.state === 'known' ? runway.value : undefined
      judge('runway', truth.runway, known ? `${known.name} (${known.relation})` : 'unknown', (allowed) =>
        allowed === 'any' || (allowed === 'none' ? !known : known?.name === allowed && known.relation !== 'likely'), !known)
      for (const field of ['goAround', 'liftedOffHere', 'landedHere'] as const) {
        judge(field, truth[field], String(flight[field]), (allowed) => allowed === flight[field])
      }
      return problems
    },
  }
}

// Missing, extra and wrong movements, one line each.
export const movementProblems = (found: Movement[], expected: TrueMovement[]): string[] => {
  const wanted = expected.filter((movement) => movement.record !== 'nothing')
  // The nearest in time belong together, so one that is missing does not make all later ones look wrong.
  const pairs = wanted.flatMap((truth) => found
    .filter((movement) => movement.aircraftId === truth.aircraftId && movement.direction === truth.direction &&
      movement.partial === (truth.record === 'partial'))
    .map((movement) => ({ truth, movement, apart: Math.abs(movement.t - truth.wheelsAt) })))
    .sort((a, b) => a.apart - b.apart)
  const matched = new Map<TrueMovement, Movement>()
  const used = new Set<Movement>()
  for (const { truth, movement } of pairs) {
    if (matched.has(truth) || used.has(movement)) continue
    matched.set(truth, movement)
    used.add(movement)
  }

  const problems: string[] = []
  for (const truth of wanted) {
    const name = `${truth.aircraftId} ${truth.record} ${truth.direction} at ${truth.wheelsAt}`
    const movement = matched.get(truth)
    if (!movement) { problems.push(`${name}: missing`); continue }
    if (movement.callsign !== truth.callsign) problems.push(`${name}: callsign is ${movement.callsign}, should be ${truth.callsign}`)
    if (truth.record === 'partial') {
      // One side of a gap around the wheels: its time is that of the report there. A runway would be a guess.
      if (movement.runway !== undefined) problems.push(`${name}: names runway ${movement.runway}, should name none`)
      const apart = Math.abs(movement.t - truth.wheelsAt)
      if (apart > PARTIAL_MS) problems.push(`${name}: is ${apart} ms from the wheels, should be at most ${PARTIAL_MS}`)
      continue
    }
    if (movement.runway !== truth.runway) problems.push(`${name}: runway is ${movement.runway}, should be ${truth.runway}`)
    const late = movement.t - truth.wheelsAt
    if (late < -500 || late > 15_000) problems.push(`${name}: confirmed ${late} ms after the wheels, should be -500 to 15000`)
    if (movement.notBefore >= movement.t) problems.push(`${name}: notBefore ${movement.notBefore} is not before ${movement.t}`)
  }
  for (const movement of found) if (!used.has(movement)) problems.push(`${movement.id}: not in the truth`)
  return problems
}
