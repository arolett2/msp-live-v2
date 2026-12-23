// Route lookups on request: who is wanted, the cache, and one request for one question. Ports server/routes.mjs.
import { notBuilt } from '@msp-live/model'
import type { AircraftId, Clock } from '@msp-live/model'
import type { RouteClaim } from '@msp-live/engine'
import type { ConfiguredSource } from './plugins.ts'
import type { LookupOutcome, SourceStanding } from './scheduler.ts'

export const WANTED_MS = 60_000

export interface RouteBook {
  want(id: AircraftId, callsign: string | undefined): void // from GET /flights/{id}; looks up when the cache has no answer
  isWanted(id: AircraftId): boolean
  claim(callsign: string): RouteClaim
}
// onAnswer runs once for each new answer, so the flight can be resolved again. Sources are asked in priority order; the
// next is asked when one says unknown. Nothing is asked for a callsign isLookupCallsign refuses.
export const createRouteBook = (options: {
  sources: ConfiguredSource[]          // lookup sources only; none in a simulated run. want() and isWanted() work without any
  priority: string[]
  clock: Clock
  standings(): SourceStanding[]
  lookup(sourceId: string, callsign: string): Promise<LookupOutcome>
  onAnswer(callsign: string): void
}): RouteBook => notBuilt('createRouteBook')
