import { notBuilt } from '@msp-live/model'
import type { AirportPack, Config, LivePicture, Ms, Source, StreamMessage } from '@msp-live/model'
import type { ApiResponse, App, Storage, VirtualClock, VisualsDir } from '@msp-live/server'
import type { FakeFetch } from './fake-fetch.ts'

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
export const createTestApp = (options?: TestAppOptions): Promise<TestApp> => notBuilt('createTestApp')
export const testPack = (id: 'kmsp' | 'testfield'): AirportPack => notBuilt('testPack')
