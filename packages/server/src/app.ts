// Connects the parts. Everything real is passed in, so a test can run it on a virtual clock.
import type { AirportPack, Clock, Config, Envelope, Flight, LiveState, MapSetup, SourceHealth } from '@msp-live/model'
import type { CreateScenario } from '@msp-live/source-kit'
import { createApi } from './api.ts'
import type { DevActions, Handle } from './api.ts'
import { createClaims } from './claims.ts'
import { createHistoryStore } from './history.ts'
import type { HistoryStore } from './history.ts'
import { listen } from './http.ts'
import type { Listening } from './http.ts'
import { createLive, positionsState } from './live.ts'
import type { Live } from './live.ts'
import { createPicture } from './picture.ts'
import type { Picture, PictureOptions } from './picture.ts'
import { isMadeUp } from './plugins.ts'
import type { ConfiguredSource } from './plugins.ts'
import { createRouteBook } from './route-book.ts'
import { loadState, saveState } from './saved-state.ts'
import { createScheduler } from './scheduler.ts'
import type { Fetch, SourceStanding } from './scheduler.ts'
import { createSimulatedHistories } from './simulated-history.ts'
import type { SkippableClock } from './clock.ts'
import { createRequestCounts } from './storage.ts'
import type { Storage } from './storage.ts'
import { createStreamHub } from './stream.ts'
import type { StreamHub, StreamSink } from './stream.ts'
import { chooseMap, findVisuals, visualsVersion } from './visuals.ts'
import type { FoundMap, VisualsDir } from './visuals.ts'

export interface AppOptions {
  config: Config
  devMode: boolean
  epoch: string                        // new for each start; main.ts passes a random one, tests 'e1', 'e2'
  pack: AirportPack
  sources: ConfiguredSource[]          // from configureSources
  createScenario?: CreateScenario      // for ?simulation=
  clock: Clock
  devClock?: SkippableClock            // the same clock, when POST /dev/clock may move it; used in development mode only
  fetch: Fetch
  storage?: Storage                    // absent: nothing is read or written. Never used while made-up positions are on
  visuals: VisualsDir[]
  pagesDir?: string
  cesiumDir?: string
  log(line: string): void              // addresses and secrets are already removed
}
export interface App {
  handle: Handle
  openStream(sink: StreamSink): () => void // the same as GET /api/v1/stream
  listen(): Promise<Listening>         // on config.server; port 0 asks the system for one
  close(): Promise<void>               // stops polling, saves history and state, closes the port; may be called twice
  // For the terminal, and for tests that ask without the API.
  flights(): Flight[]
  state(): LiveState
  history: HistoryStore | undefined
}

const TICK_MS = 1000, SAVE_MS = 60_000, SEED_MS = 30 * 60_000

// Loads saved state, starts polling and ticking, and returns. The first requests go out before it returns, so on a
// virtual clock `await clock.settle()` is enough to have the first replies. Throws StartupError.
export function createApp(options: AppOptions): App {
  const { config, pack, sources, clock, log } = options
  let listening: Promise<Listening> | undefined, closing: Promise<void> | undefined
  // Made-up positions leave nothing on disk. With history off, only the requests are counted there.
  const madeUp = isMadeUp(sources), storage = madeUp ? undefined : options.storage
  const history = config.history.enabled ? createHistoryStore({ pack, clock, maxMb: config.history.maxMb, log, ...(storage ? { storage } : {}) }) : undefined

  let visuals = findVisuals(options.visuals), map = setupOf(chooseMap(visuals, config.map ?? pack.defaultMap))
  if (map.use === 'unconfirmed') log(`The map "${map.id}" is in use, and its terms of use are not confirmed.`)

  // A made-up aircraft has no route anybody could look up.
  const routes = createRouteBook({
    sources: madeUp ? [] : sources.filter(({ enabled, source }) => enabled && source.mode === 'lookup'), priority: config.priority.route ?? [], clock,
    standings: () => scheduler.standings(), lookup: (sourceId, callsign) => scheduler.lookup(sourceId, callsign), onAnswer: () => update(),
  })

  // Where the engine was, else what it can learn from the last half hour on record.
  const now = clock.now(), from: PictureOptions['from'] = history && ((storage && loadState(storage, pack, now)) ?? { frames: history.range(now - SEED_MS, now) })
  const newPicture = (from?: PictureOptions['from']): Picture => createPicture({
    pack, priority: config.priority.positions ?? [], simulated: madeUp, wanted: (id) => routes.isWanted(id),
    ...(config.merge ? { merge: config.merge } : {}), ...(from ? { from } : {}),
  })
  // The second one only when something may not be recorded: no trace of that, nor of when it arrived, may reach the disk.
  const secret = new Set(sources.filter(({ enabled, source }) => enabled && source.provides.some((kind) => kind === 'positions') && !source.terms.mayRecord).map(({ source }) => source.id))
  let picture = newPicture(from), recording = secret.size > 0 ? newPicture(from) : picture

  const claims = createClaims({ pack, sources, priority: config.priority, clock })
  const scheduler = createScheduler({
    sources, pack, clock, fetch: options.fetch, log, counts: createRequestCounts(storage, clock),
    pollWhenIdle: config.history.enabled && config.history.recordWhenIdle,
    onBatch(received) {
      claims.batch(received)
      if (received.batch.positions) {
        picture.batch(received)
        if (!secret.has(received.source)) {
          if (recording !== picture) recording.batch(received)
          recordMovements()
          history?.offer(() => recording.frame(received.receivedAt))
        }
      }
      update()
    },
    // One answer is one message. Between a source working again and its batch the old data would be shown as current.
    onStandings(_, batchFollows) {
      tellStandings()
      if (!batchFollows) update()
    },
  })
  const health = (): SourceHealth[] => scheduler.health().map((one) => ({ ...one, clockSuspect: picture.clockSuspect(one.id) }))
  const mode: Envelope['mode'] = madeUp ? 'simulated' : 'live'
  let isHeld = false                   // by POST /dev/clock
  const newLive = (): Live => createLive({ pack, mode, picture, claims, routes, health, ...(options.devMode ? { visualsVersion: () => visuals.version, clockHeld: () => isHeld } : {}) })
  let live = newLive()

  // The source of the made-up traffic, when it can play one scenario or another.
  const player = sources.find(({ enabled, source }) => enabled && source.simulated && source.provides.some((kind) => kind === 'positions') && source.config?.['scenario'])
  let scenario = player && String(player.config['scenario'])
  const envelope = (): Envelope => ({ apiVersion: 1, airport: pack.id, mode, ...(scenario === undefined ? {} : { scenario }), serverNow: clock.now() })

  // ---------------------------------------------------------------- streams

  let epoch = options.epoch, changes = 0
  const newHub = (): StreamHub => createStreamHub({ clock, epoch, envelope, content: () => live.content(), onViewers: (open) => scheduler.setViewers(open) })
  let hub = newHub()
  // Kept here as well, because a change of scenario moves every open stream to a new hub.
  const streams = new Set<{ sink: StreamSink; end(): void }>()
  function openStream(sink: StreamSink): () => void {
    if (closing) throw new Error('openStream() after close()')
    const stream = { sink: { send: (text: string) => sink.send(text), behindBytes: () => sink.behindBytes(), close() { streams.delete(stream); sink.close() } }, end() {} }
    streams.add(stream)
    stream.end = hub.open(stream.sink)
    return () => { streams.delete(stream); stream.end() }
  }

  function update(): void {
    const change = live.update(clock.now())
    if (change) hub.publish(change)
  }
  // Being told settles the merge, and that can remove an aircraft before the next tick. So a picture is told only of a
  // change that concerns it: nothing on disk may show when a listing or an unrecordable source failed or came back.
  const told = new WeakMap<Picture, string>()
  function tellPicture(to: Picture, standings: SourceStanding[]): void {
    const text = JSON.stringify(standings)
    if (told.get(to) === text) return
    told.set(to, text)
    to.setStandings(standings, clock.now())
  }
  function tellStandings(): void {
    const standings = scheduler.standings().filter(({ provides }) => provides.includes('positions'))
    tellPicture(picture, standings)
    if (recording !== picture) tellPicture(recording, standings.filter(({ id }) => !secret.has(id)))
    tellClaims()
  }
  // A first failure changes no standing, only the health: it was not working before either.
  function tellClaims(): void {
    const starting = new Set(scheduler.health().filter(({ state }) => state === 'starting').map(({ id }) => id))
    claims.setStandings(scheduler.standings().map((standing) => ({ ...standing, starting: starting.has(standing.id) })))
  }
  function recordMovements(): void {
    const made = recording.takeMovements() // also when history is off: they must not pile up
    history?.addMovements(made)
    if (recording !== picture) picture.takeMovements() // nobody wants these
  }
  // The state first: history keeps what is on disk within its limit, and that file counts too.
  function save(): void {
    if (!history) return
    if (storage) try { saveState(storage, recording.save(clock.now())) } catch (error) {
      const { code, name } = error as NodeJS.ErrnoException // its message can hold a path
      log(`the state could not be saved, trying again at the next save (${code ?? name})`)
    }
    history.flush()
  }
  function every(ms: number, run: () => void): () => void {
    let cancel = clock.setTimer(function again() { cancel = clock.setTimer(again, ms); run() }, ms)
    return () => cancel()
  }

  tellStandings()
  update()
  scheduler.start()
  const stopTicking = every(TICK_MS, () => {
    picture.tick(clock.now())
    if (recording !== picture) recording.tick(clock.now())
    recordMovements()
    tellClaims()
    if (options.devMode) lookAtVisuals()
    update()
  })
  const stopSaving = every(SAVE_MS, save)

  // ---------------------------------------------------------------- development mode

  function lookAtVisuals(): void {
    if (visualsVersion(options.visuals) === visuals.version) return
    visuals = findVisuals(options.visuals)
    const changed = visuals.maps.find(({ id }) => id === map.id)
    if (changed) map = setupOf(changed) // else it is being edited: the last good one stays
  }

  // In one step: nobody sees a mixture of the two. What was recorded stays.
  function changeScenario(sourceId: string, name: string): void {
    recordMovements()
    for (const stream of streams) stream.end()
    hub.close()
    scenario = name
    epoch = `${options.epoch}-${++changes}`
    picture = newPicture()
    recording = secret.size > 0 ? newPicture() : picture
    live = newLive()
    scheduler.setConfig(sourceId, { scenario: name })
    tellStandings()
    update()
    hub = newHub()                     // after the updates above, so that the new epoch begins at 0
    for (const stream of streams) stream.end = hub.open(stream.sink)
  }

  const { devClock } = options
  let moving: Promise<unknown> = Promise.resolve()
  // One after the other: a clock cannot be moved while it moves.
  const moveClock: DevActions['clock'] = devClock && (({ advanceMs, hold }) => {
    const moved = moving.then(async () => {
      if (hold !== undefined) {
        devClock.hold(hold)
        isHeld = hold
        update()
      }
      await devClock.advance(advanceMs)
    })
    moving = moved.catch(() => {})     // whoever asked is told; the next one goes on
    return moved
  })
  const dev: DevActions | undefined = options.devMode ? {
    outage: (request) => scheduler.setOutage(request),
    ...(moveClock ? { clock: moveClock } : {}),
    ...(player ? { scenario: (request) => changeScenario(player.source.id, request.scenario) } : {}),
  } : undefined

  // ---------------------------------------------------------------- the API

  const { createScenario } = options
  const handle = createApi({
    config, pack, clock, envelope, claims, routes,
    get epoch() { return epoch }, get live() { return live }, get map() { return map }, get hub() { return { ...hub, open: openStream } },
    visuals: () => visuals,
    ...(history ? { history } : {}),
    ...(createScenario ? { simulated: createSimulatedHistories({ pack, clock, createScenario }) } : {}),
    ...(options.pagesDir === undefined ? {} : { pagesDir: options.pagesDir }), ...(options.cesiumDir === undefined ? {} : { cesiumDir: options.cesiumDir }),
    ...(dev ? { dev } : {}),
  }, (error) => {
    // Its message can hold a path or an address, so only its kind and its place in our files are told.
    const { code, name, stack = '' } = error as NodeJS.ErrnoException, place = /[\w-]+\.ts:\d+/.exec(stack)?.[0]
    log(`a request failed inside the server (${code ?? name}${place ? ` at ${place}` : ''})`)
  })
  return {
    handle,
    openStream,
    async listen() {
      if (closing) throw new Error('listen() after close()')
      return listening ??= listen(handle, config.server)
    },
    close: () => closing ??= (async () => {
      scheduler.stop()
      stopTicking()
      stopSaving()
      save()
      hub.close()
      // A port that never opened has been reported by listen() and needs no closing.
      const open = await listening?.catch(() => undefined)
      await open?.close()
    })(),
    flights: () => [...live.content().flights.values()],
    // How the sources are now, not at the last update: a failure may be younger.
    state() {
      const now = health()
      return { ...live.content().state, positions: positionsState(now), sources: now }
    },
    history,
  }
}

// Where the map came from is not for the page.
const setupOf = ({ origin: _, ...setup }: FoundMap): MapSetup => setup
