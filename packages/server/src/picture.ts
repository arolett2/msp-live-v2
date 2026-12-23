// A merge and an engine that belong together. There are two when some positions may not be recorded: one sees every
// source and feeds the API, the other sees only recordable sources and feeds history and the saved state. Each has its
// own merge, because which report wins must not depend on a source that may not be recorded (HIS-2).
import { notBuilt } from '@msp-live/model'
import type { AircraftId, AirportPack, Movement, Ms, RecordedFrame, RecordedStatus, RunwayInUse } from '@msp-live/model'
import type { MergeSettings, Track } from './merge.ts'
import type { SavedState } from './saved-state.ts'
import type { ReceivedBatch, SourceStanding } from './scheduler.ts'

export interface Picture {
  batch(received: ReceivedBatch): void
  setStandings(standings: SourceStanding[], now: Ms): void
  tick(now: Ms): void
  tracks(): ReadonlyMap<AircraftId, Track>
  status(id: AircraftId): RecordedStatus | undefined
  runwaysInUse(now: Ms): RunwayInUse[]
  takeMovements(): Movement[]
  clockSuspect(sourceId: string): boolean
  frame(t: Ms): RecordedFrame          // the aircraft section 9 keeps, as they are now
  save(at: Ms): SavedState
}
export interface PictureOptions {
  pack: AirportPack
  priority: string[]
  merge?: Partial<MergeSettings>
  simulated: boolean
  // The engine's state of an aircraft that was removed is kept 60 s when this says yes at the time of removal.
  wanted(id: AircraftId, now: Ms): boolean
  // Saved state, or recorded frames to run the engine through. The movements the frames produce are thrown away: the
  // history they came from has them. takeMovements() is empty at first, but for clips that were still open when saved.
  from?: SavedState | { frames: RecordedFrame[] }
}
export const createPicture = (options: PictureOptions): Picture => notBuilt('createPicture')
