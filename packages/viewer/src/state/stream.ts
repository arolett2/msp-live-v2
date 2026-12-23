// Keeps the store equal to the server: opens the stream, reconnects, closes it while the tab is hidden.
import type { Clock, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'
import type { Store } from './store.ts'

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
}): StreamClient { return notBuilt('createStreamClient') }
