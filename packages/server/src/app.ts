// Connects the parts. Everything real is passed in, so a test can run it on a virtual clock.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Clock, Config, Flight, LiveState } from '@msp-live/model'
import type { CreateScenario } from '@msp-live/source-kit'
import type { Handle } from './api.ts'
import type { HistoryStore } from './history.ts'
import type { Listening } from './http.ts'
import type { ConfiguredSource } from './plugins.ts'
import type { Fetch } from './scheduler.ts'
import type { SkippableClock } from './clock.ts'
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
// Loads saved state, starts polling and ticking, and returns. The first requests go out before it returns, so on a
// virtual clock `await clock.settle()` is enough to have the first replies. Throws StartupError.
export const createApp = (options: AppOptions): App => notBuilt('createApp')
