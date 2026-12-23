// The current flights. Resolves every track after each batch, tick, answer or change of source, and says what changed.
import { notBuilt } from '@msp-live/model'
import type { AircraftId, AirportPack, Envelope, Flight, FlightDetail, LiveState, Ms, SourceHealth } from '@msp-live/model'
import type { Claims } from './claims.ts'
import type { Picture } from './picture.ts'
import type { RouteBook } from './route-book.ts'

export interface LiveContent { flights: ReadonlyMap<AircraftId, Flight>; state: LiveState }
export interface LiveChange { upsert: Flight[]; remove: AircraftId[]; state: Partial<LiveState> }

// What turns `before` into `after`, compared by value; undefined when nothing differs. State fields are whole or absent.
export const diffLive = (before: LiveContent, after: LiveContent): LiveChange | undefined => notBuilt('diffLive')

export const TRACK_MS = 15 * 60_000

export interface Live {
  update(now: Ms): LiveChange | undefined // resolves everything again; one call is one change on the stream
  content(): LiveContent
  track(id: AircraftId): FlightDetail['track'] // the last 15 min, oldest first, from what this server has seen
}
export const createLive = (options: {
  pack: AirportPack
  mode: Envelope['mode']
  picture: Picture
  claims: Claims
  routes: RouteBook
  health(): SourceHealth[]
  visualsVersion?(): string            // given in development mode
  clockHeld?(): boolean                // the same; only snapshots carry it, so diffLive ignores it
}): Live => notBuilt('createLive')
