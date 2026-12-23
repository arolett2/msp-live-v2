// Browser tests import this as well as index.ts. Always headless, except for verify:perf.
import { notBuilt } from '@msp-live/model'
import type { Config } from '@msp-live/model'
import type { Started } from '@msp-live/server'
import type { Browser, Page } from 'playwright'
import type { DeepPartial } from './test-app.ts'

export interface ServerOptions {
  simulate?: string                    // default 'rush'; '' for none
  seed?: number                        // default 7
  settings?: DeepPartial<Config>
  pluginsDir?: string                  // copied into the project folder the server sees; default: none
  heldClock?: boolean                  // default false. True: held from the very start, so that runs are exactly alike
  devMode?: boolean                    // default true, so that a test can use /dev/scenario, /dev/outage and /dev/clock
}
// start() in this process: real clock unless held, port 0, a fetch that fails on any use, history in a temporary folder.
// The pages are built once for each test process, into its own temporary folder.
export const startServer = (options?: ServerOptions): Promise<Started> => notBuilt('startServer')

export interface OpenPageOptions { width?: number; height?: number; path?: string; reducedMotion?: boolean; timeZone?: string }
export interface TestPage {
  page: Page
  consoleErrors: string[]
  tiles: string[]                      // map tile addresses asked for; each was answered with a local picture
  blocked: string[]                    // any other address outside this computer; the part fails when there is one
}
export const launchBrowser = (): Promise<Browser> => notBuilt('launchBrowser')
export const openPage = (browser: Browser, url: string, options?: OpenPageOptions): Promise<TestPage> => notBuilt('openPage')
