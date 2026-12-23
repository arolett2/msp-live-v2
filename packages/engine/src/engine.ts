// Joins the rules: for each accepted report, take-off, runway, classifier, movement, in that order.
import { notBuilt } from '@msp-live/model'
import type { AircraftKind, CreateEngine, Engine, RecordedFrame } from '@msp-live/model'

// Changed whenever a rule or the saved state changes, so an old saved state is not loaded into new rules.
export const ENGINE_VERSION = '1'

// Throws when `from` has another engineVersion or packId; the caller checks its age.
export const createEngine: CreateEngine = () => notBuilt('createEngine')

// Runs recorded frames through an engine with nothing saved. Leaves out simulated frames, and the rows of an aircraft
// that was on the ground and then missing for 2 minutes while frames went on (js/seed.js, goneBefore). Takes and drops
// the movements it makes: they are in the history already.
export const seedEngine = (engine: Engine, frames: RecordedFrame[]): void => notBuilt('seedEngine')

export const kindOf = (category: string | undefined): AircraftKind => notBuilt('kindOf') // P-B20
