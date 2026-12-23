import { fileURLToPath } from 'node:url'
import { applyStreamMessage } from '@msp-live/model'
import type { AirportPack, Config, LivePicture, Ms, Source, StreamMessage } from '@msp-live/model'
import { configureSources, createApp, createMemoryStorage, createVirtualClock, decodeEvents, loadConfig, loadPack } from '@msp-live/server'
import type { ApiResponse, App, Storage, VirtualClock, VisualsDir } from '@msp-live/server'
import { createScenario } from '../../sources/simulator/index.ts'
import { createFakeFetch } from './fake-fetch.ts'
import type { FakeFetch } from './fake-fetch.ts'
import { createLife } from './life.ts'

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

export interface TestAppOptions {
  sources?: Source[]                   // each on, unless `settings` says otherwise; standby through `settings` too
  pack?: 'kmsp' | 'testfield' | AirportPack // default 'testfield'
  settings?: DeepPartial<Config>
  env?: Record<string, string>         // settings and this go through loadConfig, so a variable wins as it does for a user
  startMs?: Ms                         // default 2026-01-15T18:00:00Z
  fetch?: (clock: VirtualClock) => FakeFetch // default: a fake with no rules
  storage?: Storage                    // default: a new memory storage; stays empty when a source is made-up
  visuals?: VisualsDir[]               // default: the repository's public folder
  devMode?: boolean                    // default false. True: /dev/clock works, and answers after its settle()
  pagesDir?: string                    // a folder served as the built pages; builtPages() for the real ones. Default: none
}
export interface TestReply<T> { status: number; headers: ApiResponse['headers']; body: T }

export interface TestApp extends App {
  clock: VirtualClock
  web: FakeFetch
  storage: Storage
  log: string[]
  advance(ms: number): Promise<void>   // clock.advance
  get<T>(target: string, headers?: Record<string, string>): Promise<TestReply<T>> // through handle(), with Host: localhost
  post<T>(target: string, body: unknown, headers?: Record<string, string | undefined>): Promise<TestReply<T>> // with Origin: http://localhost; undefined leaves a header out
  viewer(): TestViewer                 // opens a stream, which makes the server active
  restart(change?: Partial<TestAppOptions>): Promise<TestApp> // close(), then a new app: same clock, web and storage
  crash(change?: Partial<TestAppOptions>): Promise<TestApp>   // the same without close(): nothing more is saved
}
export interface TestViewer {
  messages: StreamMessage[]
  picture(): LivePicture | undefined   // through applyStreamMessage
  closed: boolean                      // the server ended it
  behind(bytes: number): void          // pretends the client has not read this much
  close(): void
}
// Started, and settled once: sources that answer at once have delivered. Epochs are 'e1', then 'e2' after a restart. The
// simulator's createScenario is always given, for ?simulation=.
export const createTestApp = async (options: TestAppOptions = {}): Promise<TestApp> => {
  const clock = createVirtualClock(options.startMs ?? Date.parse('2026-01-15T18:00:00Z'))
  return startApp(options, 1, clock, options.fetch?.(clock) ?? createFakeFetch(clock), options.storage ?? createMemoryStorage())
}

const folder = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url))
export const testPack = (id: 'kmsp' | 'testfield'): AirportPack => loadPack(folder(`airports/${id}`))

async function startApp(options: TestAppOptions, run: number, clock: VirtualClock, web: FakeFetch, storage: Storage): Promise<TestApp> {
  const env = options.env ?? {}
  // Port 0 unless the test names one: a test that listens must not take the port of the real server.
  const { config, devMode } = loadConfig(JSON.stringify({ ...options.settings, server: { port: 0, ...options.settings?.server } }), env)
  const pack = typeof options.pack === 'object' ? options.pack : testPack(options.pack ?? 'testfield')
  const found = (options.sources ?? []).map((source) => ({ folder: source.id, source }))
  const log: string[] = []
  const life = createLife({ clock, fetch: web.fetch, storage, log: (line) => { log.push(line) } })
  const app = createApp({
    config, devMode: options.devMode ?? devMode, epoch: `e${run}`, pack, createScenario,
    sources: found.length === 0 ? [] : configureSources(found, config, env), // step 1 drops the condition: settings need checking without sources too
    clock: life.clock, fetch: life.fetch, storage: life.storage, log: life.log,
    // Time here moves only when it is told to, so there is nothing to hold.
    devClock: { ...life.clock, advance: clock.advance, hold: () => {} },
    visuals: options.visuals ?? [{ dir: folder('visuals'), origin: 'public' }],
    ...(options.pagesDir === undefined ? {} : { pagesDir: options.pagesDir }),
  })
  await clock.settle()

  // A later header replaces an earlier one, whatever its capitals; undefined leaves it out.
  async function ask<T>(method: string, target: string, headers: [string, string | undefined][], body?: string): Promise<TestReply<T>> {
    const sent = Object.fromEntries(headers.map(([name, value]) => [name.toLowerCase(), value]))
    const reply = await app.handle({ method, target, headers: sent, ...(body === undefined ? {} : { body }) })
    const isJson = typeof reply.body === 'string' && /json/.test(reply.headers['content-type'] ?? '')
    return { status: reply.status, headers: reply.headers, body: (isJson ? JSON.parse(reply.body as string) : reply.body) as T }
  }
  const next = (change: Partial<TestAppOptions> = {}): Promise<TestApp> => {
    if (change.startMs !== undefined) throw new Error('the clock goes on after a restart: use advance()')
    return startApp({ ...options, ...change }, run + 1, clock, change.fetch?.(clock) ?? web, change.storage ?? storage)
  }
  return {
    ...app, clock, web, storage, log,
    advance: clock.advance,
    get: (target, headers = {}) => ask('GET', target, [['host', 'localhost'], ...Object.entries(headers)]),
    // A text is sent as it is, so that a test can send what is not JSON.
    post: (target, body, headers = {}) => ask('POST', target, [['host', 'localhost'], ['origin', 'http://localhost'], ['content-type', 'application/json'], ...Object.entries(headers)], typeof body === 'string' ? body : JSON.stringify(body)),
    viewer: () => openViewer(app),
    async restart(change) { await app.close(); return next(change) },
    async crash(change) { life.end(); return next(change) },
  }
}

function openViewer(app: App): TestViewer {
  let rest = '', behind = 0, picture: LivePicture | undefined, lost: string | undefined
  const end = (): void => stop()
  const viewer: TestViewer = {
    messages: [],
    picture() {
      if (lost) throw new Error(lost)
      return picture
    },
    closed: false,
    behind(bytes) { behind = bytes },
    close: end,
  }
  const stop = app.openStream({
    send(text) {
      const decoded = decodeEvents(rest + text)
      rest = decoded.rest
      for (const message of decoded.messages) {
        viewer.messages.push(message)
        const applied = applyStreamMessage(picture, message)
        // Nothing gets lost on the way here, so a gap is the server's fault. An old picture must not hide it.
        if (applied.needSnapshot) lost = `message ${message.epoch}.${message.seq} does not follow ${picture?.epoch}.${picture?.seq}`
        picture = applied.picture
      }
    },
    behindBytes: () => behind,
    close() { viewer.closed = true },
  })
  return viewer
}
