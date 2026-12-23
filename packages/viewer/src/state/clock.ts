// The only source of time in the pages. Everything else is handed a Clock, so a test can hold it still.
import type { Clock, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

/** What the browser provides. `monotonic` never jumps; the computer's own date is not used. */
export interface BrowserTime {
  monotonic(): number
  setTimer(fn: () => void, delayMs: number): () => void
}

/** The server's time, kept between messages. `now()` never runs backwards. */
export interface ServerClock extends Clock {
  /** Call with each reply's `serverNow` as it arrives. */
  observe(serverNow: Ms): void
  readonly held: boolean
  hold(): void                         // tests only: time stands still
  release(): void
  /** While held: move time on and run the timers that fall due, in order. */
  advance(ms: number): void
}
export function createServerClock(time: BrowserTime): ServerClock { return notBuilt('createServerClock') }

/** The replay's playhead, driven by the server clock so that holding one holds both. */
export interface ReplayClock {
  now(): Ms
  readonly rate: number
  readonly playing: boolean
  set(at: Ms, rate: number, playing: boolean): void
}
export function createReplayClock(base: Clock): ReplayClock { return notBuilt('createReplayClock') }
