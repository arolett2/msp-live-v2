// The types of made-up traffic. sources/simulator has the generator; the server gets it from the plugin's module as the
// named export `createScenario`, so no source id appears in core. Truths go to tests only: the server never calls the
// methods marked "tests only".
import type { AircraftId, AircraftKind, AirportPack, Batch, Direction, Ms, Phase, Role, TakeoffState } from '@msp-live/model'

export const SCENARIOS = [
  'rush', 'thin', 'empty', 'arrival', 'departure', 'churn',
  'go-around', 'rejected-takeoff', 'overflight', 'vehicle', 'runway-crossing', 'touch-and-go',
  'nearby-field', 'early-airborne-flag', 'late-ground-flag', 'callsign-change', 'round-trip', 'slow-flyer',
  'gap-arrival', 'gap-departure', 'two-sources',
] as const
export type ScenarioName = typeof SCENARIOS[number]
export const isScenarioName = (name: string): name is ScenarioName => (SCENARIOS as readonly string[]).includes(name)

export interface ScenarioOptions {
  startMs: Ms
  reportEveryMs?: number               // how often each aircraft reports; a multiple of 500; default 1000
}
export type CreateScenario = (name: ScenarioName, seed: number, pack: AirportPack, options: ScenarioOptions) => Scenario

// The world moves in fixed steps of 500 ms from startMs, and every random draw belongs to a step and an aircraft. So
// two scenarios made with the same arguments agree at every time, however often either was asked.
export interface Scenario {
  name: ScenarioName
  seed: number
  startMs: Ms
  endsAt?: Ms                          // when the case has played out; absent when traffic goes on for ever
  receivers: { id: string; partial: boolean }[] // one, 'main', except in two-sources: 'air' and 'ground'

  // What a receiver would answer at time t: a complete snapshot, faults included, on that receiver's own clock.
  // t may not go back; that throws RangeError.
  batch(t: Ms, receiver?: string): Batch

  // --- tests only ---
  truths(t: Ms): Truth[]               // every aircraft in the world at t, reported or not; t may go back 120 s
  truthFor(aircraftId: AircraftId, t: Ms): Truth | undefined
  movements(t: Ms): TrueMovement[]     // every landing and lift-off up to t, oldest first
  trueTime(providerTime: Ms, receiver?: string): Ms // undoes that receiver's clock fault, for a time taken from a batch
}

// A value, since when it has been true, and what was true before. An engine needs a few reports to see a change, so a
// test accepts `was` for the first 15 s after `since`, and nothing else. See "Comparing with the truth" in
// docs/ARCHITECTURE.md.
export interface TruthFact<T> {
  value: T; since: Ms; was?: T
  also?: T[]                           // right too at this moment, because no rule could know better; see "What the truth means"
}

export interface Truth {
  t: Ms
  aircraftId: AircraftId
  agent: string                        // the airframe in the simulator; stays when the callsign changes
  kind: AircraftKind
  callsign?: string                    // what it sends now; absent while it sends none
  lat: number; lon: number
  heightFt: number                     // of the wheels above the field; 0 on the ground
  onGround: boolean                    // the wheels, whatever the reported flag says
  trackDeg: number; headingDeg: number
  groundSpeedKt: number
  verticalRateFpm: number
  role: TruthFact<Role | 'airborne'>   // 'airborne': any role except ground and vehicle is right
  phase: TruthFact<Phase>              // the value is never 'uncertain'; `also` can be
  takeoff: TruthFact<TakeoffState['phase']>
  runway: TruthFact<string | 'none' | 'any'> // 'none': naming one is wrong; 'any': not judged
  goAround: TruthFact<boolean>
  liftedOffHere: TruthFact<boolean>
  landedHere: TruthFact<boolean>
}

export interface TrueMovement {
  aircraftId: AircraftId
  agent: string
  direction: Direction
  wheelsAt: Ms                         // the instant the main wheels touched or left the runway
  runway: string
  callsign?: string
  record: 'movement' | 'partial' | 'nothing' // what a correct engine writes: 'partial' across a gap in the reports
}
