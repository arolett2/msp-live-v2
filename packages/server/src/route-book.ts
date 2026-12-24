// Route lookups on request: who is wanted, the cache, and one request for one question. Ports server/routes.mjs.
import { isLookupCallsign } from '@msp-live/model'
import type { AircraftId, Clock, Ms } from '@msp-live/model'
import type { RouteClaim } from '@msp-live/engine'
import type { ConfiguredSource } from './plugins.ts'
import type { LookupOutcome, SourceStanding } from './scheduler.ts'

export const WANTED_MS = 60_000
const MOST_CALLSIGNS = 5000            // kept in memory; the oldest answers go first

export interface RouteBook {
  want(id: AircraftId, callsign: string | undefined): void // from GET /flights/{id}; looks up when the cache has no answer
  isWanted(id: AircraftId): boolean
  claim(callsign: string): RouteClaim
}

interface Answer { outcome: LookupOutcome; at: Ms; keepMs: number }

// onAnswer runs once for each new answer, so the flight can be resolved again. Sources are asked in priority order; the
// next is asked when one says unknown, or could not answer. Nothing is asked for a callsign isLookupCallsign refuses.
export const createRouteBook = (options: {
  sources: ConfiguredSource[]          // lookup sources only; none in a simulated run. want() and isWanted() work without any
  priority: string[]
  clock: Clock
  standings(): SourceStanding[]
  lookup(sourceId: string, callsign: string): Promise<LookupOutcome>
  onAnswer(callsign: string): void
}): RouteBook => {
  const { priority, clock } = options
  const place = (id: string): number => { const i = priority.indexOf(id); return i < 0 ? priority.length : i }
  const sources = options.sources.flatMap(({ source }) => source.mode === 'lookup' ? [{ id: source.id, cache: source.cache }] : []).sort((a, b) => place(a.id) - place(b.id))
  const wanted = new Map<AircraftId, Ms>()
  // By callsign and source: after an error only the source that failed is asked again.
  const answers = new Map<string, Map<string, Answer>>()
  const asking = new Set<string>()     // callsigns

  // Either way, because the computer's clock may have been set back.
  const isWithin = (at: Ms, ms: number): boolean => Math.abs(clock.now() - at) < ms
  const answerOf = (callsign: string, sourceId: string): Answer | undefined => {
    const answer = answers.get(callsign)?.get(sourceId)
    return answer && isWithin(answer.at, answer.keepMs) ? answer : undefined
  }
  const foundOf = (callsign: string): RouteClaim | undefined => {
    for (const { id } of sources) {
      const answer = answerOf(callsign, id)
      if (answer && 'found' in answer.outcome) return { state: 'found', source: id, asOf: answer.at, route: answer.outcome.found }
    }
    return undefined
  }
  // Those the core asks now: a standby at rest is not one of them.
  const activeSources = (): typeof sources => {
    const active = new Set(options.standings().filter((s) => s.active).map((s) => s.id))
    return sources.filter(({ id }) => active.has(id))
  }

  function keep(callsign: string, sourceId: string, answer: Answer): void {
    const known = answers.get(callsign) ?? new Map<string, Answer>()
    answers.delete(callsign)           // so that it becomes the newest
    answers.set(callsign, known.set(sourceId, answer))
    if (answers.size > MOST_CALLSIGNS) answers.delete(answers.keys().next().value!)
  }

  async function ask(callsign: string): Promise<void> {
    const asked = new Set<string>()
    asking.add(callsign)
    try {
      while (!foundOf(callsign)) {
        // Looked up anew each time: a failure can have woken a standby.
        const next = activeSources().find(({ id }) => !asked.has(id) && !answerOf(callsign, id))
        if (!next) break
        asked.add(next.id)
        const outcome = await options.lookup(next.id, callsign), { foundMs, unknownMs, errorMs } = next.cache
        keep(callsign, next.id, { outcome, at: clock.now(), keepMs: 'found' in outcome ? foundMs : 'unknown' in outcome ? unknownMs : errorMs })
      }
    } finally { asking.delete(callsign) }
    if (asked.size > 0) options.onAnswer(callsign)
  }

  return {
    want(id, callsign) {
      for (const [other, at] of wanted) if (!isWithin(at, WANTED_MS)) wanted.delete(other)
      wanted.set(id, clock.now())
      const question = callsign?.toUpperCase()
      if (question !== undefined && isLookupCallsign(question) && !asking.has(question)) void ask(question)
    },
    isWanted(id) {
      const at = wanted.get(id)
      return at !== undefined && isWithin(at, WANTED_MS)
    },
    claim(given) {
      const callsign = given.toUpperCase(), found = foundOf(callsign)
      if (found) return found
      const active = activeSources()
      if (active.length === 0) return { state: 'source-off' }
      if (!isLookupCallsign(callsign)) return { state: 'not-found' }
      const heard = active.map(({ id }) => ({ source: id, answer: answerOf(callsign, id) }))
      if (heard.some(({ answer }) => !answer)) return { state: 'pending' }
      if (heard.some(({ answer }) => 'failed' in answer!.outcome)) return { state: 'source-down' }
      return { state: 'not-found', source: heard[0]!.source, asOf: heard[0]!.answer!.at }
    },
  }
}
