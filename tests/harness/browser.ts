// Browser tests import this as well as index.ts. Always headless, except for verify:perf.
import { notBuilt } from '@msp-live/model'
import type { Config, Movement, Ms, RecordedFrame, Source } from '@msp-live/model'
import type { Started } from '@msp-live/server'
import type { Browser, Page } from 'playwright'
import type { DeepPartial } from './test-app.ts'

export interface ServerOptions {
  simulate?: string                    // default 'rush', or '' (none) when `sources` is given
  sources?: Source[]                   // instead: live-shaped traffic from tests/harness/sources.ts; `mode` is then 'live'
  startMs?: Ms                         // the server's clock starts here; default 2026-01-15T18:00Z when held, else now
  history?: string | { frames: RecordedFrame[]; movements: Movement[] } // written before the start; a string: a folder kept from before
  seed?: number                        // default 7
  settings?: DeepPartial<Config>
  pluginsDir?: string                  // copied into `root` as plugins/; default: none
  heldClock?: boolean                  // default false. True: held from the very start, so that runs are exactly alike
  devMode?: boolean                    // default true, so that a test can use /dev/scenario, /dev/outage and /dev/clock
}
export interface TestServer extends Started {
  root: string                         // a temporary project folder: links to airports/ and sources/, copies of visuals/ and plugins/. Tools take it as --root
  historyDir: string
}
// start() in this process: a skippable clock, port 0, a fetch that fails on any use. The pages come from builtPages().
export const startServer = (options?: ServerOptions): Promise<TestServer> => notBuilt('startServer')

export interface OpenPageOptions {
  width?: number; height?: number; path?: string; reducedMotion?: boolean; timeZone?: string
  // Changes replies on their way to the page, by path: '/api/v1/airport'. For '/api/v1/stream' it changes the first message.
  replies?: Record<string, (body: unknown) => unknown>
}
export interface TestPage {
  page: Page
  consoleErrors: string[]
  tiles: string[]                      // map tile addresses asked for; each was answered with a local picture
  blocked: string[]                    // any other address outside this computer; the part fails when there is one
}
export const launchBrowser = (): Promise<Browser> => notBuilt('launchBrowser')
export const openPage = (browser: Browser, url: string, options?: OpenPageOptions): Promise<TestPage> => notBuilt('openPage')
