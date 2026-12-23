// Connects the parts. Everything real is passed in, so a test can run it on a virtual clock.
import type { AirportPack, ApiError, Clock, Config, Flight, LiveState, SourceHealth } from '@msp-live/model'
import type { CreateScenario } from '@msp-live/source-kit'
import type { Handle } from './api.ts'
import { createClaims } from './claims.ts'
import { createHistoryStore } from './history.ts'
import type { HistoryStore } from './history.ts'
import { listen } from './http.ts'
import type { Listening } from './http.ts'
import { createLive, positionsState } from './live.ts'
import { createPicture } from './picture.ts'
import type { Picture, PictureOptions } from './picture.ts'
import { isMadeUp } from './plugins.ts'
import type { ConfiguredSource } from './plugins.ts'
import type { RouteBook } from './route-book.ts'
import { loadState, saveState } from './saved-state.ts'
import { createScheduler } from './scheduler.ts'
import type { Fetch } from './scheduler.ts'
import type { SkippableClock } from './clock.ts'
import { createRequestCounts } from './storage.ts'
import type { Storage } from './storage.ts'
import type { StreamSink } from './stream.ts'
import type { VisualsDir } from './visuals.ts'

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
  // For the terminal and for tests in steps 1 to 3, before the API exists.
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

  // Step 4 puts createRouteBook here. Until then nobody can ask, so every answer is still to come.
  const askable = sources.some(({ enabled, source }) => enabled && source.mode === 'lookup')
  const routes: RouteBook = { want() {}, isWanted: () => false, claim: () => ({ state: askable ? 'pending' : 'source-off' }) }

  // Where the engine was, else what it can learn from the last half hour on record.
  const now = clock.now(), from: PictureOptions['from'] = history && ((storage && loadState(storage, pack, now)) ?? { frames: history.range(now - SEED_MS, now) })
  const newPicture = (): Picture => createPicture({
    pack, priority: config.priority.positions ?? [], simulated: madeUp, wanted: (id) => routes.isWanted(id),
    ...(config.merge ? { merge: config.merge } : {}), ...(from ? { from } : {}),
  })
  // The second one only when something may not be recorded: no trace of that, nor of when it arrived, may reach the disk.
  const secret = new Set(sources.filter(({ enabled, source }) => enabled && source.provides.some((kind) => kind === 'positions') && !source.terms.mayRecord).map(({ source }) => source.id))
  const picture = newPicture(), recording = secret.size > 0 ? newPicture() : picture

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
    onStandings() { tellStandings(); update() },
  })
  const health = (): SourceHealth[] => scheduler.health().map((one) => ({ ...one, clockSuspect: picture.clockSuspect(one.id) }))
  const live = createLive({ pack, mode: madeUp ? 'simulated' : 'live', picture, claims, routes, health })

  // Step 4 sends what update() gives to the streams.
  function update(): void { live.update(clock.now()) }
  function tellStandings(): void {
    const standings = scheduler.standings()
    picture.setStandings(standings, clock.now())
    if (recording !== picture) recording.setStandings(standings.filter(({ id }) => !secret.has(id)), clock.now())
    tellClaims()
  }
  // A first failure changes no standing, only the health: it was not working before either.
  function tellClaims(): void {
    const starting = new Set(scheduler.health().filter(({ state }) => state === 'starting').map(({ id }) => id))
    claims.setStandings(scheduler.standings().map((standing) => ({ ...standing, starting: starting.has(standing.id) })))
  }
  function recordMovements(): void {
    history?.addMovements(recording.takeMovements())
    if (recording !== picture) picture.takeMovements() // nobody wants these, and they must not pile up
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
    update()
  })
  const stopSaving = every(SAVE_MS, save)

  // Step 4 puts the stream hub here. Until then an open stream gets no messages; it only keeps the server active.
  const streams = new Set<{ sink: StreamSink }>()
  // Step 4 puts createApi here. Until then there is nothing to ask for.
  const nothing: ApiError = { error: { code: 'not-found', message: 'There is nothing at this address.' } }
  const handle: Handle = async () => ({ status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(nothing) })
  return {
    handle,
    openStream(sink) {
      if (closing) throw new Error('openStream() after close()')
      const stream = { sink }
      streams.add(stream)
      scheduler.setViewers(streams.size)
      return () => { if (streams.delete(stream)) scheduler.setViewers(streams.size) }
    },
    async listen() {
      if (closing) throw new Error('listen() after close()')
      return listening ??= listen(handle, config.server)
    },
    close: () => closing ??= (async () => {
      scheduler.stop()
      stopTicking()
      stopSaving()
      save()
      const ended = [...streams]
      streams.clear() // first: a sink that ends its stream while it is closed finds it gone
      for (const { sink } of ended) sink.close()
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
