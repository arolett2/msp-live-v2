import { notBuilt } from '@msp-live/model'
import type { Flight, Movement } from '@msp-live/model'
import type { Scenario, TrueMovement } from '@msp-live/source-kit'

export const GRACE_MS = 15_000

// Compares flights with a scenario's truth, one flight at a time. It remembers when each aircraft was first heard, its
// gaps, and whether its roll was reported, because the rules depend on them: use one checker for a whole run and give it
// every flight at every step, in order. The rules are in docs/ARCHITECTURE.md, "Comparing with the truth".
export interface TruthChecker {
  check(flight: Flight): string[]      // what the flight says that the truth does not allow, one line each
  readonly judged: number              // reports judged; the same report again counts once. For check.sample()
  readonly skipped: number             // reports in a time of grace
}
export const createTruthChecker = (scenario: Scenario): TruthChecker => notBuilt('createTruthChecker')

// Missing, extra and wrong movements, one line each.
export const movementProblems = (found: Movement[], expected: TrueMovement[]): string[] => notBuilt('movementProblems')
