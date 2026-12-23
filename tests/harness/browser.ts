// Browser tests import this as well as index.ts. Always headless, except for verify:perf.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { notBuilt } from '@msp-live/model'
import type { Config, Movement, Ms, RecordedFrame, Source } from '@msp-live/model'
import { DEFAULT_CONFIG, createHistoryStore, createSkippableClock, loadPack, openStorage, start, systemClock } from '@msp-live/server'
import type { Started } from '@msp-live/server'
import type { Browser, Page } from 'playwright'
import { builtPages, repositoryRoot, temporaryFolder } from './folders.ts'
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
export const startServer = async (options: ServerOptions = {}): Promise<TestServer> => serveIn(await builtPages(), options)

// The same with other pages, for tests of the harness itself.
export async function serveIn(pagesDir: string, options: ServerOptions): Promise<TestServer> {
  const { settings = {}, sources, history, seed = 7, heldClock = false, devMode = true } = options, { simulate = sources ? '' : 'rush' } = options
  const root = temporaryFolder('server'), historyDir = typeof history === 'string' ? history : join(root, 'history')
  for (const name of ['airports', 'sources', 'node_modules']) symlinkSync(join(repositoryRoot, name), join(root, name))
  // Copies, because a test may change a model or a map while the server runs.
  cpSync(join(repositoryRoot, 'visuals'), join(root, 'visuals'), { recursive: true })
  if (options.pluginsDir === undefined) mkdirSync(join(root, 'plugins'))
  else cpSync(options.pluginsDir, join(root, 'plugins'), { recursive: true })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ ...settings, server: { ...settings.server, port: 0 }, history: { ...settings.history, dir: historyDir } }))

  const real = systemClock(), startMs = options.startMs ?? (heldClock ? Date.parse('2026-01-15T18:00:00Z') : real.now())
  // Time begins only below: a held server would otherwise stand still a millisecond or two later, each time another.
  let beganAt: Ms | undefined
  const clock = createSkippableClock({ now: () => beganAt === undefined ? startMs : startMs + real.now() - beganAt, setTimer: real.setTimer })
  if (heldClock) clock.hold(true)
  beganAt = real.now()
  if (typeof history === 'object') {
    const { airport = DEFAULT_CONFIG.airport, history: { maxMb = DEFAULT_CONFIG.history.maxMb } = {} } = settings
    const store = createHistoryStore({ pack: loadPack(join(root, 'airports', airport)), clock, storage: openStorage(historyDir), maxMb, log: (line) => assert.fail(line) })
    for (const frame of history.frames) store.add(frame)
    store.addMovements(history.movements)
    store.flush()
  }
  const started = await start({
    root, pagesDir, epoch: 'e1', clock, log: () => {}, env: { DEV_MODE: devMode ? '1' : '0' }, args: simulate === '' ? [] : ['--simulate', simulate, '--seed', String(seed)],
    ...(sources ? { sources } : {}),
    fetch: async (url) => { throw new Error(`a test server has no internet, and asked for ${url}`) },
  })
  // The clock stands still already. This tells the server so, which says it in each snapshot, and lets the first replies in.
  if (heldClock && devMode) {
    const { host, origin } = new URL(started.url)
    const reply = await started.app.handle({ method: 'POST', target: '/api/v1/dev/clock', headers: { host, origin }, body: JSON.stringify({ advanceMs: 0, hold: true }) })
    assert.equal(reply.status, 200, String(reply.body))
  }
  return { ...started, root, historyDir }
}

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
