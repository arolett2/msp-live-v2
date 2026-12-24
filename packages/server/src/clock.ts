// Three clocks with one interface. Core code never calls Date.now, setTimeout or AbortSignal.timeout.
import type { Clock, Ms } from '@msp-live/model'

const LONGEST_TIMER_MS = 2 ** 31 - 1

// NaN compares false with everything: a timer with it would never run and nobody would know why.
function checked(ms: number): number {
  if (Number.isNaN(ms)) throw new RangeError('a time in ms is NaN')
  return ms
}

// Node fires a timer of more than 2^31 - 1 ms (24.8 days) at once, so a longer one is set again in pieces.
export const systemClock = (): Clock => ({
  now: () => Date.now(),
  setTimer(fn, delayMs) {
    let left = Math.max(0, checked(delayMs))
    let timer: ReturnType<typeof setTimeout>
    const next = (): void => {
      const piece = Math.min(left, LONGEST_TIMER_MS)
      left -= piece
      timer = setTimeout(left > 0 ? next : fn, piece)
    }
    next()
    return () => clearTimeout(timer)
  },
})

interface Timer { due: Ms; fn: () => void; cancelReal?: () => void }

// Lets everything else that is waiting run once. For long work, and whatever clock is used: time has no part in it.
export const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
// In one turn of the event loop Node runs every promise callback that is ready, and those they make ready. The second
// is a margin.
async function settle(): Promise<void> { await nextTurn(); await nextTurn() }

// Due first; of those due together, the one set first, because a Set keeps its order.
function nextDue(timers: Set<Timer>, target: Ms): Timer | undefined {
  let first: Timer | undefined
  for (const timer of timers) if (timer.due <= target && (!first || timer.due < first.due)) first = timer
  return first
}

// The steps of advance(), as docs/ARCHITECTURE.md lists them. `moveTo` sets the clock.
async function run(timers: Set<Timer>, target: Ms, moveTo: (at: Ms) => void): Promise<void> {
  await settle()
  for (let timer = nextDue(timers, target); timer; timer = nextDue(timers, target)) {
    timers.delete(timer)
    moveTo(timer.due)
    timer.fn()
    await settle()
  }
  moveTo(target)
  await settle()
}

function checkAdvance(ms: number, advancing: boolean): void {
  if (advancing) throw new Error('advance() was called before the last one ended')
  if (!(ms >= 0 && ms < Infinity)) throw new RangeError(`cannot advance by ${ms} ms`)
}

// Moves only when told to. The exact order of events is in docs/ARCHITECTURE.md, "The virtual clock".
export interface VirtualClock extends Clock {
  advance(ms: number): Promise<void>   // fires every timer that falls due, each at its own time, with settle() after each
  settle(): Promise<void>              // lets promises that are ready run; time does not move
  pendingTimers(): number
}
export function createVirtualClock(startMs: Ms): VirtualClock {
  let at = checked(startMs), advancing = false
  const timers = new Set<Timer>()
  return {
    now: () => at,
    setTimer(fn, delayMs) {
      const timer = { due: at + Math.max(0, checked(delayMs)), fn }
      timers.add(timer)
      return () => { timers.delete(timer) }
    },
    async advance(ms) {
      checkAdvance(ms, advancing)
      advancing = true
      try { await run(timers, at + ms, (to) => { at = to }) } finally { advancing = false }
    },
    settle,
    pendingTimers: () => timers.size,
  }
}

// Real time that can also be moved forward, for simulated runs in development mode (POST /dev/clock). advance() fires
// the timers in between in order, as the virtual clock does.
// While held, time stands still and no timer fires except through advance().
export interface SkippableClock extends Clock { advance(ms: number): Promise<void>; hold(on: boolean): void }
export function createSkippableClock(real: Clock): SkippableClock {
  let skipped = 0                      // how far this clock is from the real one while it runs
  let stoppedAt: Ms | undefined        // set while held or advancing: then `timers` wait here and not in the real clock
  let held = false, advancing = false
  const timers = new Set<Timer>()
  const now = (): Ms => stoppedAt ?? real.now() + skipped

  function startReal(timer: Timer): void {
    timer.cancelReal = real.setTimer(() => { timers.delete(timer); timer.fn() }, timer.due - now())
  }
  function stop(): void {
    if (stoppedAt !== undefined) return
    stoppedAt = now()
    for (const timer of timers) timer.cancelReal?.()
  }
  function goOn(): void {
    if (stoppedAt === undefined || held || advancing) return
    skipped = stoppedAt - real.now()
    stoppedAt = undefined
    // In order of time, so that those due together keep their order in the real clock too.
    for (const timer of [...timers].sort((a, b) => a.due - b.due)) startReal(timer)
  }
  return {
    now,
    setTimer(fn, delayMs) {
      const timer: Timer = { due: now() + Math.max(0, checked(delayMs)), fn }
      timers.add(timer)
      if (stoppedAt === undefined) startReal(timer)
      return () => { timers.delete(timer); timer.cancelReal?.() }
    },
    async advance(ms) {
      checkAdvance(ms, advancing)
      stop()
      advancing = true
      // A timer that the busy computer had not run yet is due before now; time still never goes back.
      try { await run(timers, now() + ms, (to) => { stoppedAt = Math.max(now(), to) }) } finally { advancing = false; goOn() }
    },
    hold(on) {
      held = on
      if (on) stop()
      else goOn()
    },
  }
}
