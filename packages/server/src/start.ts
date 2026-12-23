// What `npm start` does, with the real things passed in: reads settings, finds plugins, pack and visuals, starts the
// app and listens. main.ts and the tests that start a server "as a user would" call it.
import { notBuilt } from '@msp-live/model'
import type { Clock, Source } from '@msp-live/model'
import type { App } from './app.ts'
import type { SkippableClock } from './clock.ts'
import type { Env } from './config.ts'
import type { Fetch } from './scheduler.ts'

export interface StartOptions {
  root: string                         // the project folder: airports/, sources/, plugins/, visuals/
  pagesDir?: string                    // default <root>/dist
  buildPages?(outDir: string): Promise<void> // buildViewer; run before listening. Absent: pagesDir is used as it is
  sources?: Source[]                   // tests: used in place of those found in sources/ and plugins/
  epoch: string
  args: string[]                       // ['--simulate', 'rush', '--seed', '7']
  env: Env
  clock: Clock | SkippableClock        // a skippable one is also the devClock, whatever the traffic. A plain one is made skippable for a simulated run in development mode
  fetch: Fetch
  log(line: string): void
}
export interface Started { app: App; url: string; close(): Promise<void> }
export const start = (options: StartOptions): Promise<Started> => notBuilt('start') // rejects with StartupError
