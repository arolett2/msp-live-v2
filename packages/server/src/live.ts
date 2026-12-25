// The current flights. Resolves every track after each batch, tick, answer or change of source, and says what changed.
import { isDeepStrictEqual } from 'node:util'
import { countRoles, resolveFlight } from '@msp-live/engine'
import type { AircraftId, AirportPack, Envelope, Flight, FlightDetail, LiveState, Ms, SourceHealth } from '@msp-live/model'
import type { Claims } from './claims.ts'
import type { Picture } from './picture.ts'
import type { RouteBook } from './route-book.ts'

export interface LiveContent { flights: ReadonlyMap<AircraftId, Flight>; state: LiveState }
export interface LiveChange { upsert: Flight[]; remove: AircraftId[]; state: Partial<LiveState> }

// What turns `before` into `after`, compared by value; undefined when nothing differs. State fields are whole or absent.
// `clockHeld` is for snapshots only.
export const diffLive = (before: LiveContent, after: LiveContent): LiveChange | undefined => {
  const upsert = [...after.flights.values()].filter((flight) => !isDeepStrictEqual(before.flights.get(flight.aircraftId), flight))
  const remove = [...before.flights.keys()].filter((id) => !after.flights.has(id))
  const changed = Object.fromEntries(Object.entries(after.state).filter(([name, value]) => name !== 'clockHeld' && !isDeepStrictEqual(before.state[name as keyof LiveState], value)))
  return upsert.length || remove.length || Object.keys(changed).length ? { upsert, remove, state: changed } : undefined
}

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
}): Live => {
  const { pack, mode, picture, claims, routes, health } = options
  const seen = new Map<AircraftId, FlightDetail['track']>()
  const stateOf = (flights: ReadonlyMap<AircraftId, Flight>, now: Ms): LiveState => {
    const sources = health()
    return {
      counts: countRoles(flights.values()), runwaysInUse: picture.runwaysInUse(now), positions: positionsState(sources), sources,
      ...(options.visualsVersion ? { visualsVersion: options.visualsVersion() } : {}),
    }
  }

  const resolveAll = (now: Ms): Map<AircraftId, Flight> => {
    const tracks = [...picture.tracks().values()], schedule = claims.schedule(), weather = claims.weather()
    const senders = new Map<string, number>() // how many aircraft send each callsign
    for (const { kind, identity: { callsign } } of tracks) if (callsign && kind !== 'vehicle') senders.set(callsign.value, (senders.get(callsign.value) ?? 0) + 1)
    return new Map(tracks.flatMap((track) => {
      const { aircraftId, kind, position, identity, held } = track, status = picture.status(aircraftId), runwayToward = picture.runwayToward(aircraftId), callsign = identity.callsign?.value
      if (!status) return []           // the engine has let it go; its next report brings it back
      return [[aircraftId, resolveFlight({
        pack, now, mode, aircraftId, kind, position, identity, held, status, schedule, callsignShared: callsign !== undefined && (senders.get(callsign) ?? 0) > 1,
        route: callsign === undefined ? { state: 'pending' } : routes.claim(callsign), ...(weather ? { weather } : {}), ...(runwayToward ? { runwayToward } : {}),
      })] as const]
    }))
  }

  // Only what this server has shown: the altitude as it was reported, none on the ground. A report that has no altitude
  // and is not from the ground is left out, or nobody could tell the two apart.
  const remember = (flights: ReadonlyMap<AircraftId, Flight>, now: Ms): void => {
    for (const id of seen.keys()) if (!flights.has(id)) seen.delete(id)
    for (const { aircraftId, position: { observedAt: t, lat, lon, ground, altBaroFt, altGeomHaeFt } } of flights.values()) {
      let track = seen.get(aircraftId)
      if (!track) seen.set(aircraftId, track = [])
      const altFt = ground === 'ground' ? undefined : altBaroFt ?? altGeomHaeFt
      if ((ground === 'ground' || altFt !== undefined) && t > (track.at(-1)?.t ?? -Infinity)) track.push({ t, lat, lon, ...(altFt === undefined ? {} : { altFt }) })
      while (track[0] && now - track[0].t > TRACK_MS) track.shift()
    }
  }

  // Before the first update nothing is known, so that one says everything.
  let content: LiveContent = { flights: new Map(), state: { counts: countRoles([]), runwaysInUse: [], positions: { ok: false }, sources: [] } }
  return {
    update(now) {
      const flights = resolveAll(now), after = { flights, state: stateOf(flights, now) }
      const change = diffLive(content, after)
      content = after
      remember(flights, now)
      return change
    },
    // Asked for each time: while the clock is held nothing updates.
    content: () => (options.clockHeld?.() ? { ...content, state: { ...content.state, clockHeld: true } } : content),
    track: (id) => [...seen.get(id) ?? []],
  }
}

// All position sources taken together: one that works is enough. `retryAt`: the first of them to be asked again.
export const positionsState = (sources: SourceHealth[]): LiveState['positions'] => {
  const givers = sources.filter(({ provides }) => provides.includes('positions')), ok = givers.some(({ state }) => state === 'ok')
  const lastOkAt = givers.flatMap((source) => source.lastOkAt ?? []), retryAt = ok ? [] : givers.flatMap((source) => source.retryAt ?? [])
  return { ok, ...(lastOkAt.length ? { lastOkAt: Math.max(...lastOkAt) } : {}), ...(retryAt.length ? { retryAt: Math.min(...retryAt) } : {}) }
}
