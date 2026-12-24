// A merge and an engine that belong together. There are two when some positions may not be recorded: one sees every
// source and feeds the API, the other sees only recordable sources and feeds history and the saved state. Each has its
// own merge, because which report wins must not depend on a source that may not be recorded (HIS-2).
import { aircraftIn, createEngine, seedEngine } from '@msp-live/engine'
import { createField } from '@msp-live/model'
import type { AircraftId, AirportPack, Fact, Movement, Ms, RecordedAircraft, RecordedFrame, RecordedStatus, RunwayFact, RunwayInUse } from '@msp-live/model'
import { HISTORY } from './history.ts'
import { createMerge } from './merge.ts'
import type { MergeEvent, MergeSettings, Track } from './merge.ts'
import type { SavedState } from './saved-state.ts'
import type { ReceivedBatch, SourceStanding } from './scheduler.ts'

export interface Picture {
  batch(received: ReceivedBatch): void
  setStandings(standings: SourceStanding[], now: Ms): void
  tick(now: Ms): void
  tracks(): ReadonlyMap<AircraftId, Track>
  status(id: AircraftId): RecordedStatus | undefined
  runwayToward(id: AircraftId): Fact<RunwayFact> | undefined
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

const KEPT_AFTER_REMOVAL_MS = 60_000
// As long as an aircraft can stay known without a restart: 30 s after its last report, or 60 s more when it was watched.
const UNHEARD_MS = 90_000
const REPORT_COUNTS_MS = 60_000        // an older report counts as absent (SPEC section 7)

export const createPicture = (options: PictureOptions): Picture => {
  const { pack, simulated, from } = options, field = createField(pack.center)
  const saved = from && 'engine' in from ? from : undefined
  const engine = createEngine(pack, saved?.engine, { simulated })
  if (from && 'frames' in from) seedEngine(engine, from.frames)
  const merge = createMerge({ pack, priority: options.priority, ...(options.merge ? { settings: options.merge } : {}), ...(saved ? { tracks: saved.tracks } : {}) })
  // Aircraft from the saved state that no source has reported since: known, and not shown.
  const unseen = new Set(saved?.tracks.map((track) => track.aircraftId))
  // Aircraft that only the engine knows: from recorded frames, or removed and watched when the state was saved. No merge
  // will say that these have gone, so they are let go when sources have worked for a while and not brought them back.
  const waiting = new Set(from ? aircraftIn(engine.save()).filter((id) => !merge.tracks().has(id)) : [])
  let isWorking = false, workedMs = 0, countedTo: Ms | undefined
  const countWork = (now: Ms): void => {
    if (isWorking && countedTo !== undefined) workedMs += Math.max(0, now - countedTo)
    countedTo = now
    if (workedMs <= UNHEARD_MS) return
    for (const id of waiting) engine.remove(id)
    waiting.clear()
  }
  const leaving = new Map<AircraftId, Ms>() // when an aircraft that somebody was watching was removed

  const follow = (events: MergeEvent[], now: Ms): void => {
    for (const event of events) {
      if (event.type === 'accepted') {
        leaving.delete(event.track.aircraftId)
        waiting.delete(event.track.aircraftId)
        engine.accept(event.input)
      } else if (event.type === 'removed') {
        unseen.delete(event.aircraftId)
        if (options.wanted(event.aircraftId, now)) leaving.set(event.aircraftId, now)
        else engine.remove(event.aircraftId)
      }
    }
  }
  const tracks = (): ReadonlyMap<AircraftId, Track> =>
    unseen.size === 0 ? merge.tracks() : new Map([...merge.tracks()].filter(([id]) => !unseen.has(id)))

  // SPEC section 9: near, low or on the ground, and heard lately. In the air without any altitude is not kept, as before.
  const isKept = ({ position }: Track, t: Ms): boolean => {
    const { historyNm, historyMaxAltFt } = pack.range, altFt = position.altBaroFt ?? position.altGeomHaeFt
    return t - position.observedAt < HISTORY.reportMaxAgeMs && field.nmFromCenter(position) <= historyNm
      && (position.ground === 'ground' || (altFt !== undefined && altFt <= historyMaxAltFt))
  }

  return {
    batch(received) {
      const { receivedAt, batch } = received
      follow(merge.batch(received), receivedAt)
      // The same report as before the restart is not accepted again, and still says that the aircraft is there.
      if (unseen.size > 0) for (const { aircraftId } of batch.positions ?? []) {
        const track = merge.tracks().get(aircraftId)
        if (track && receivedAt - track.position.observedAt <= REPORT_COUNTS_MS) unseen.delete(aircraftId)
      }
    },
    setStandings(standings, now) {
      countWork(now)
      isWorking = standings.some(({ working, provides }) => working && provides.includes('positions'))
      follow(merge.setStandings(standings, now), now)
    },
    tick(now) {
      countWork(now)
      follow(merge.tick(now), now)
      for (const [id, since] of leaving) if (now - since >= KEPT_AFTER_REMOVAL_MS) { leaving.delete(id); engine.remove(id) }
      engine.tick(now)
    },
    tracks,
    status: engine.status,
    runwayToward: engine.runwayToward,
    runwaysInUse: engine.runwaysInUse,
    takeMovements: engine.takeMovements,
    clockSuspect: merge.clockSuspect,
    frame: (t) => ({
      t, simulated, runwaysInUse: engine.runwaysInUse(t).map(({ name }) => name),
      aircraft: [...tracks().values()].flatMap((track): RecordedAircraft[] => {
        const { aircraftId, kind, identity, position } = track, status = engine.status(aircraftId)
        return status && isKept(track, t) ? [{ aircraftId, kind, identity, position, status }] : []
      }),
    }),
    save: (at) => ({ version: 1, at, engine: engine.save(), tracks: [...merge.tracks().values()] }),
  }
}
