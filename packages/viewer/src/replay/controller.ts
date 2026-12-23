// A replay is a second source for the same store. This is the only writer of `state.replay` and `state.replayed`.
// Frames become flights through decodeHistoryFrame in packages/model.
import type { HistoryIndex, Movement, Ms } from '@msp-live/model'
import type { Api, Simulation } from '../api.ts'
import { notBuilt } from '@msp-live/model'
import type { ReplayClock } from '../state/clock.ts'
import type { Store } from '../state/store.ts'

export const RATES = [1, 10, 30, 60] as const

export interface OpenReplay {
  at?: Ms                              // default: startOf(index)
  rate?: number                        // default 30, or 1 with `flight`
  playing?: boolean                    // default true
  simulation?: Simulation
  flight?: Movement                    // limits it to that flight's clip
}

/** Enough to put a replay back exactly as it was. */
export interface ReplayPlace { simulation?: Simulation; flight?: Movement; at: Ms; rate: number; playing: boolean }

export interface Replay {
  /** False: nothing is recorded there, or something newer was asked for meanwhile. */
  open(options?: OpenReplay): Promise<boolean>
  seek(at: Ms, playing?: boolean): Promise<void>
  setRate(rate: number): void
  setPlaying(playing: boolean): void   // playing again at the end starts 30 min back
  close(): void                        // back to live at once
  place(): ReplayPlace | undefined
  /** Called by the frame, first thing: moves the playhead and puts the frame that is due into the store. */
  step(): void
}

export function createReplay(options: { store: Store; clock: ReplayClock; api: Pick<Api, 'historyIndex' | 'history'> }): Replay { return notBuilt('createReplay') }

// ---- rules, tested alone

export interface BusyHour { from: Ms; to: Ms; movements: number }
/** The busiest hour in the last three, or undefined when nothing moved. */
export function busiestHour(index: HistoryIndex): BusyHour | undefined { return notBuilt('busiestHour') }
/** Where a replay opens: 30 min back, or the busiest hour when nothing is arriving or departing now. */
export function startOf(index: HistoryIndex, quietNow: boolean): Ms { return notBuilt('startOf') }
/** Where a clip opens: 90 s before a landing, 33 s before a take-off, the start of a partial departure. Never before
 * clipBounds(flight).from. */
export function clipStart(flight: Movement): Ms { return notBuilt('clipStart') }

export interface QuietOffer { kind: 'busy-hour' | 'simulated-rush'; open: OpenReplay; text: string; button: string }
/** What to offer when no one is arriving or departing. The rush only in the pack's quiet hours. */
export function quietOffer(index: HistoryIndex | undefined, movingNow: number, localMinutes: number, quiet: { from: string; to: string }): QuietOffer | undefined {
  return notBuilt('quietOffer')
}
