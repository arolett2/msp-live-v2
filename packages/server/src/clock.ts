// Three clocks with one interface. Core code never calls Date.now, setTimeout or AbortSignal.timeout.
import { notBuilt } from '@msp-live/model'
import type { Clock, Ms } from '@msp-live/model'

// Node fires a timer of more than 2^31 - 1 ms (24.8 days) at once, so a longer one is set again in pieces.
export const systemClock = (): Clock => notBuilt('systemClock')

// Moves only when told to. The exact order of events is in docs/ARCHITECTURE.md, "The virtual clock".
export interface VirtualClock extends Clock {
  advance(ms: number): Promise<void>   // fires every timer that falls due, each at its own time, with settle() after each
  settle(): Promise<void>              // lets promises that are ready run; time does not move
  pendingTimers(): number
}
export const createVirtualClock = (startMs: Ms): VirtualClock => notBuilt('createVirtualClock')

// Real time that can also be moved forward, for simulated runs in development mode (POST /dev/clock). advance() fires
// the timers in between in order, as the virtual clock does.
// While held, time stands still and no timer fires except through advance().
export interface SkippableClock extends Clock { advance(ms: number): Promise<void>; hold(on: boolean): void }
export const createSkippableClock = (real: Clock): SkippableClock => notBuilt('createSkippableClock')
