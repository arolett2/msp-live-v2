// History between the server's store, the wire and the viewer. The store and the encoder work with RecordedFrame; the
// viewer turns one wire frame back into Flight[], the same shape as live.
import { notBuilt } from './not-built.ts'
import type { AcceptedPosition, AircraftId, AircraftKind, Envelope, Flight, HistoryRange, Ms, RecordedStatus, RunwayInUse } from '../../../spec/contracts.ts'

export type IdentityFacts = HistoryRange['identities'][number]['identity']
export type IdentityField = keyof IdentityFacts
export const IDENTITY_FIELDS: IdentityField[] = ['callsign', 'registration', 'typeCode', 'category', 'squawk', 'description', 'operator']

export interface RecordedAircraft {
  aircraftId: AircraftId
  kind: AircraftKind
  identity: IdentityFacts              // as of the frame
  position: AcceptedPosition           // altCorrectedFt and methodDetail are not recorded
  status: RecordedStatus               // from the recording engine
}
export interface RecordedFrame { t: Ms; simulated: boolean; runwaysInUse: string[]; aircraft: RecordedAircraft[] }

// Equal identities and equal statuses are written once. This works because an `asOf` moves only when its value does.
// Row times: observedAt = frame.t - observedAgoMs; receivedAt = observedAt + lagMs; movedAt = observedAt - movedAgoMs.
export const encodeHistory = (envelope: Envelope, from: Ms, to: Ms, frames: RecordedFrame[]): HistoryRange => notBuilt('encodeHistory')

export interface DecodedFrame { flights: Flight[]; runwaysInUse: RunwayInUse[] }
// Frame `index` as a page needs it. Runways: basis 'inferred', lastEvidenceAt = the frame's time. Flights: held false, conflicts empty; route, schedule and gate unknown with reason 'historical', or
// 'simulated' for a simulated frame. Throws RangeError for a frame that is not there.
export const decodeHistoryFrame = (range: HistoryRange, index: number): DecodedFrame => notBuilt('decodeHistoryFrame')

export const frameIndexAt = (range: HistoryRange, t: Ms): number => notBuilt('frameIndexAt') // newest frame at or before t; -1 for none
