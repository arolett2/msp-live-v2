// Keeps the store equal to the server: opens the stream, reconnects, closes it while the tab is hidden.
import type { Clock, Ms, StreamMessage } from '@msp-live/model'
import type { Connection, Store } from './store.ts'

const STREAM_URL = '/api/v1/stream'
const SILENT_MS = 12_000               // the server says something every 5 s: after two missing beats it is gone
const RETRY_MS = 5_000
const GLIDE_MS = 5_000                 // hidden for longer than this: aircraft jump to where they are

export interface EventStream { close(): void }
/** The browser's EventSource behind a function, so Node tests can feed messages. */
export type OpenStream = (url: string, on: { message(data: string): void; failed(): void }) => EventStream

export interface Page { readonly hidden: boolean; onChange(fn: () => void): () => void }

export interface StreamClient {
  start(): void
  stop(): void
  /** True once if the tab was hidden for more than 5 s before the state now shown. The frame reads and clears it. */
  takeJump(): boolean
}
export function createStreamClient(options: {
  store: Store; clock: Clock; page: Page; open: OpenStream; observe(serverNow: Ms, held: boolean): void // held: a snapshot with `clockHeld`
}): StreamClient {
  const { store, clock, page, observe } = options
  let stream: EventStream | undefined, cancel = (): void => {}, stopWatching = (): void => {}
  let hiddenAt: Ms | undefined, awayLong = false, jump = false

  const say = (connection: Connection): void => {
    const { lastMessageAt } = store.state.connection
    store.set({ connection: { ...lastMessageAt === undefined ? {} : { lastMessageAt }, ...connection } })
  }
  function close(): void {
    cancel()
    stream?.close()
    stream = undefined
  }
  // While it is lost it stays lost, with the time of the next attempt, until a message proves otherwise.
  function lose(): void {
    close()
    cancel = clock.setTimer(connect, RETRY_MS)
    say({ state: 'lost', retryAt: clock.now() + RETRY_MS })
  }
  function connect(): void {
    close()
    const mine: EventStream = options.open(STREAM_URL, {
      message: (data) => { if (stream === mine) take(data) },
      failed: () => { if (stream === mine) lose() },
    })
    stream = mine
    cancel = clock.setTimer(lose, SILENT_MS)
  }
  function take(data: string): void {
    let message: StreamMessage
    try { message = JSON.parse(data) as StreamMessage } catch { lose(); return }
    observe(message.serverNow, message.type === 'snapshot' && message.clockHeld === true)
    cancel()
    cancel = clock.setTimer(lose, SILENT_MS)
    // Before the store tells anyone of the new traffic: whoever draws it then must know.
    if (message.type === 'snapshot' && awayLong) { jump = true; awayLong = false }
    let fits = true
    try { fits = store.applyStream(message) } finally { say({ state: 'open', lastMessageAt: clock.now() }) } // a part of the page that fails is no lost server
    if (!fits) connect()
  }
  function onVisibility(): void {
    if (page.hidden) {
      hiddenAt ??= clock.now()
      close()
      say({ state: 'paused' })
    } else if (hiddenAt !== undefined) {
      awayLong ||= clock.now() - hiddenAt > GLIDE_MS
      hiddenAt = undefined
      say({ state: 'connecting' })
      connect()
    }
  }
  return {
    start() {
      stopWatching = page.onChange(onVisibility)
      if (page.hidden) onVisibility()
      else connect()
    },
    stop() { stopWatching(); close() },
    takeJump() { const was = jump; jump = false; return was },
  }
}
