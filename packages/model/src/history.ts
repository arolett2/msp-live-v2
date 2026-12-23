// History between the server's store, the wire and the viewer. The store and the encoder work with RecordedFrame; the
// viewer turns one wire frame back into Flight[], the same shape as live.
import type { AcceptedPosition, AircraftId, AircraftKind, Envelope, Flight, HistoryRange, HistoryRow, Ms, RecordedStatus, RunwayInUse } from '../../../spec/contracts.ts'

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

// ---------------------------------------------------------------- one frame, packed as on the wire and in the files

export type PackedFrame = HistoryRange['frames'][number]
export type PackedLists = Pick<HistoryRange, 'identities' | 'statuses' | 'sources'>
const GROUND = ['air', 'ground', 'unknown'] as const

// Equal identities and equal statuses are written once. This works because an `asOf` moves only when its value does.
// Row times: observedAt = frame.t - observedAgoMs; receivedAt = observedAt + lagMs; movedAt = observedAt - movedAgoMs.
// The lists are kept as JSON, so nothing that changes later can change what was packed.
export interface FramePacker { pack(frame: RecordedFrame): PackedFrame; lists(): Record<keyof PackedLists, string[]> }
export const createFramePacker = (): FramePacker => {
  const identities = new Map<string, number>(), statuses = new Map<string, number>(), sources = new Map<string, number>()
  const numbered = (list: Map<string, number>, value: unknown): number => {
    const text = JSON.stringify(value), known = list.get(text) ?? list.size
    list.set(text, known)
    return known
  }
  return {
    pack: ({ t, simulated, runwaysInUse, aircraft }) => ({
      t, simulated, runwaysInUse: [...runwaysInUse],
      rows: aircraft.map(({ aircraftId, kind, identity, status, position: p }): HistoryRow => [
        numbered(identities, { aircraftId, kind, identity }), numbered(statuses, status), numbered(sources, p.source),
        t - p.observedAt, Math.round(p.lat * 1e5), Math.round(p.lon * 1e5), GROUND.indexOf(p.ground) as 0 | 1 | 2,
        p.altBaroFt ?? null, p.altGeomHaeFt ?? null, p.groundSpeedKt ?? null, p.trackDeg ?? null, p.trueHeadingDeg ?? null, p.verticalRateFpm ?? null,
        p.method, p.receivedAt - p.observedAt, p.observedAt - p.movedAt,
      ]),
    }),
    lists: () => ({ identities: [...identities.keys()], statuses: [...statuses.keys()], sources: [...sources.keys()] }),
  }
}

export const unpackFrame = ({ identities, statuses, sources }: PackedLists, { t, simulated, runwaysInUse, rows }: PackedFrame): RecordedFrame => ({
  t, simulated, runwaysInUse,
  aircraft: rows.map(([identity, status, source, ago, lat, lon, ground, altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg, verticalRateFpm, method, lag, movedAgo]): RecordedAircraft => ({
    ...identities[identity]!, status: statuses[status]!,
    position: {
      observedAt: t - ago, receivedAt: t - ago + lag, movedAt: t - ago - movedAgo, source: sources[source]!, method, lat: lat / 1e5, lon: lon / 1e5, ground: GROUND[ground],
      ...(altBaroFt === null ? {} : { altBaroFt }), ...(altGeomHaeFt === null ? {} : { altGeomHaeFt }), ...(groundSpeedKt === null ? {} : { groundSpeedKt }),
      ...(trackDeg === null ? {} : { trackDeg }), ...(trueHeadingDeg === null ? {} : { trueHeadingDeg }), ...(verticalRateFpm === null ? {} : { verticalRateFpm }),
    },
  })),
})

// ---------------------------------------------------------------- a range for the wire, and back to flights

export const encodeHistory = (envelope: Envelope, from: Ms, to: Ms, frames: RecordedFrame[]): HistoryRange => {
  const packer = createFramePacker(), packed = frames.map(packer.pack), { identities, statuses, sources } = packer.lists()
  const parsed = <T>(list: string[]): T[] => list.map((text) => JSON.parse(text) as T)
  return { ...envelope, from, to, identities: parsed(identities), statuses: parsed(statuses), sources: parsed(sources), frames: packed }
}

export interface DecodedFrame { flights: Flight[]; runwaysInUse: RunwayInUse[] }
// Frame `index` as a page needs it. Runways: basis 'inferred', lastEvidenceAt = the frame's time. Flights: held false, conflicts empty; route, schedule and gate unknown with reason 'historical', or
// 'simulated' for a simulated frame. Throws RangeError for a frame that is not there.
export const decodeHistoryFrame = (range: HistoryRange, index: number): DecodedFrame => {
  const packed = range.frames[index]
  if (!packed) throw new RangeError(`There is no frame ${index} among ${range.frames.length}`)
  const { t, simulated, runwaysInUse, aircraft } = unpackFrame(range, packed)
  const unknown = { state: 'unknown', reason: simulated ? 'simulated' : 'historical' } as const
  return {
    flights: aircraft.map(({ aircraftId, kind, identity, status, position }) => ({
      aircraftId, kind, position, held: false, ...identity, ...status, route: unknown, schedule: unknown, gate: unknown, conflicts: [],
    })),
    runwaysInUse: runwaysInUse.map((name) => ({ name, lastEvidenceAt: t, basis: 'inferred' })),
  }
}

// Newest frame at or before t; -1 for none.
export const frameIndexAt = ({ frames }: HistoryRange, t: Ms): number => {
  let low = 0, high = frames.length    // everything before `low` is at or before t, everything from `high` on is after it
  while (low < high) {
    const middle = (low + high) >> 1
    if (frames[middle]!.t <= t) low = middle + 1
    else high = middle
  }
  return low - 1
}
