// What a client holds, and how a stream message changes it. Pure, so the 3D page, the ground map and API-2 share it.
import { notBuilt } from './not-built.ts'
import type { AircraftId, Envelope, Flight, LiveState, StreamMessage } from '../../../spec/contracts.ts'

export interface LivePicture extends Envelope, LiveState {
  epoch: string
  seq: number
  flights: ReadonlyMap<AircraftId, Flight>
}

export interface Applied {
  picture: LivePicture | undefined     // the same object when nothing changed
  needSnapshot: boolean                // a gap or a new epoch: keep showing `picture`, reconnect, and wait for the snapshot
}

// snapshot: replaces everything. delta and heartbeat: applied when epoch matches and seq is current + 1; ignored when
// seq is not newer; anything else asks for a snapshot. A delta's missing LiveState fields keep their value.
export const applyStreamMessage = (current: LivePicture | undefined, message: StreamMessage): Applied => notBuilt('applyStreamMessage')
