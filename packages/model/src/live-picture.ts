// What a client holds, and how a stream message changes it. Pure, so the 3D page, the ground map and API-2 share it.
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
export const applyStreamMessage = (current: LivePicture | undefined, message: StreamMessage): Applied => {
  if (message.type === 'snapshot') {
    const { type: _, flights, ...rest } = message
    return { picture: { ...rest, flights: new Map(flights.map((flight) => [flight.aircraftId, flight])) }, needSnapshot: false }
  }
  if (current === undefined || message.epoch !== current.epoch || message.seq > current.seq + 1) return { picture: current, needSnapshot: true }
  if (message.seq <= current.seq) return { picture: current, needSnapshot: false }
  if (message.type === 'heartbeat') {
    const { type: _, ...rest } = message
    return { picture: { ...current, ...rest }, needSnapshot: false }
  }
  const { type: _, upsert, remove, ...rest } = message
  let { flights } = current
  if (upsert.length > 0 || remove.length > 0) { // else the same map, so nobody looks through it for nothing
    const next = new Map(flights)
    for (const id of remove) next.delete(id)
    for (const flight of upsert) next.set(flight.aircraftId, flight)
    flights = next
  }
  return { picture: { ...current, ...rest, flights }, needSnapshot: false }
}
