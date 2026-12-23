// One track for each aircraft from every positions source. No timers: time comes with each call.
import { notBuilt } from '@msp-live/model'
import type { AcceptedPosition, AircraftId, AircraftKind, AirportPack, EngineInput, IdentityFacts, Ms } from '@msp-live/model'
import type { ReceivedBatch, SourceStanding } from './scheduler.ts'

export interface MergeSettings { switchAfterMs: number; preferAfterMs: number; jumpExcessM: number; removeAfterMs: number; holdMaxMs: number }
export const DEFAULT_MERGE: MergeSettings = { switchAfterMs: 4_000, preferAfterMs: 10_000, jumpExcessM: 10_000, removeAfterMs: 30_000, holdMaxMs: 10 * 60_000 }

export interface Track {               // replaced, never changed in place
  aircraftId: AircraftId
  kind: AircraftKind
  position: AcceptedPosition           // without altCorrectedFt
  identity: IdentityFacts              // each field's newest non-empty value; asOf: when that value was first sent
  held: boolean
}
export type MergeEvent =
  | { type: 'accepted'; track: Track; input: EngineInput }
  | { type: 'updated'; track: Track }  // held or identity changed without a new position
  | { type: 'removed'; aircraftId: AircraftId }

export interface Merge {
  batch(received: ReceivedBatch): MergeEvent[] // in the order things happened
  setStandings(standings: SourceStanding[], now: Ms): MergeEvent[]
  tick(now: Ms): MergeEvent[]
  tracks(): ReadonlyMap<AircraftId, Track>
  clockSuspect(sourceId: string): boolean
}
export const createMerge = (options: { pack: AirportPack; priority: string[]; settings?: Partial<MergeSettings>; tracks?: Track[] }): Merge => notBuilt('createMerge')
