import { notBuilt } from '@msp-live/model'
import type { Flight, Movement } from '@msp-live/model'
import type { Truth, TrueMovement } from '@msp-live/source-kit'

export const GRACE_MS = 15_000

// What a flight says that the truth does not allow, one line each; empty when it agrees. `truth` is the one at the time
// of the flight's report. The rules are in docs/ARCHITECTURE.md, "Comparing with the truth".
export const flightProblems = (flight: Flight, truth: Truth): string[] => notBuilt('flightProblems')

// Missing, extra and wrong movements, one line each.
export const movementProblems = (found: Movement[], expected: TrueMovement[]): string[] => notBuilt('movementProblems')
