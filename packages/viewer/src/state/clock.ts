// The only source of time in the pages. Everything else is handed a Clock, so a test can hold it still.
import type { Clock, Ms } from '@msp-live/model'

/** What the browser provides. `monotonic` never jumps, but on some computers and phones it stands still while they sleep.
 * `date` is the computer's own date: only how far it moves is used, to notice such a sleep. */
export interface BrowserTime {
  monotonic(): number
  date(): Ms
  setTimer(fn: () => void, delayMs: number): () => void
}

/** The server's time, kept between messages. `now()` never runs backwards, except when hold(at) sets it, and
 * when a sleep it had noticed was none: then the computer's date had been put right. */
export interface ServerClock extends Clock {
  /** Call with each reply's `serverNow` as it arrives. */
  observe(serverNow: Ms): void
  readonly held: boolean
  /** Tests only: time stands still, at `at` when given: the `serverNow` of the message or reply that said the server's
   * clock is held. The page may have run a little ahead of it. */
  hold(at?: Ms): void
  release(): void
  /** While held: move time on and run the timers that fall due, in order. */
  advance(ms: number): void
}

interface Timer { due: Ms; delayMs: number; fn: () => void }

const KEPT = 10                        // messages that say what time it is: the one least delayed on its way is right
const SLEPT_MS = 1000                  // the date moved on by this much more than the browser's time: it was asleep
const LONGEST_TIMER_MS = 2 ** 31 - 1

/** Observe a reply before setting the first timer: until then the clock shows the page's age. */
export function createServerClock(time: BrowserTime): ServerClock {
  const timers = new Set<Timer>()      // in the order they were set
  let at = time.monotonic(), since = at // `at` is what the clock showed when the browser's time was `since`
  let date = time.date(), hasSlept = false // `hasSlept`: and no message has confirmed it yet
  let stopped = false, ahead: number[] = [] // server time less browser time, for the last messages
  let cancelReal = (): void => {}

  // Running. If it is ahead of the server it goes slower until it is right again, as it may not go back.
  function read(): Ms {
    if (stopped) return at
    const real = time.monotonic(), today = time.date(), slept = today - date - (real - since)
    date = today
    // Without this, positions from before the sleep would look seconds old until the first message comes.
    if (slept > SLEPT_MS) {
      at += slept + Math.max(0, real - since)
      since = real
      ahead = []                       // they were measured against a time that has since stood still
      hasSlept = true
      return at
    }
    const passed = Math.max(0, real - since), tooFar = ahead.length ? at - (since + Math.max(...ahead)) : 0
    const slow = tooFar > 1000 ? 0.5 : 0.95, slowFor = tooFar > 0 ? tooFar / (1 - slow) : 0
    at += Math.min(passed, slowFor) * slow + Math.max(0, passed - slowFor)
    since = real
    return at
  }
  function nextDue(until: Ms): Timer | undefined {
    let first: Timer | undefined
    for (const timer of timers) if (timer.due <= until && (!first || timer.due < first.due)) first = timer
    return first
  }
  // Every timer begins again. A page that starts held has run for some real seconds by then: kept as they were, its timers
  // would be that much late, and in each run by another amount.
  function setBack(to: Ms): void {
    at = to
    for (const timer of timers) timer.due = to + Math.max(0, timer.delayMs)
  }
  // One real timer, for the one that is due first.
  function arm(): void {
    cancelReal()
    cancelReal = () => {}
    const next = stopped ? undefined : nextDue(Infinity)
    if (next) cancelReal = time.setTimer(fire, Math.min(LONGEST_TIMER_MS, Math.max(0, Math.ceil(next.due - read()))))
  }
  function fire(): void {
    const until = read()
    try { for (let timer = nextDue(until); timer && !stopped; timer = nextDue(until)) { timers.delete(timer); timer.fn() } } finally { arm() }
  }
  return {
    now: read,
    setTimer(fn, delayMs) {
      const timer = { due: read() + Math.max(0, delayMs), delayMs, fn }
      timers.add(timer)
      arm()
      return () => { if (timers.delete(timer)) arm() }
    },
    observe(serverNow) {
      if (stopped) return
      const now = read()
      ahead = [...ahead.slice(1 - KEPT), serverNow - since]
      const right = since + Math.max(...ahead)
      if (hasSlept && now - right > SLEPT_MS) setBack(right)
      else at = Math.max(now, right)
      hasSlept = false
      arm()
    },
    get held() { return stopped },
    hold(to = read()) {
      if (to < read()) setBack(to)
      at = to
      stopped = true
      arm()
    },
    release() {
      if (!stopped) return
      stopped = false; ahead = []; since = time.monotonic(); date = time.date()
      arm()
    },
    advance(ms) {
      if (!stopped) throw new Error('the clock is not held')
      const until = at + ms
      for (let timer = nextDue(until); timer; timer = nextDue(until)) { timers.delete(timer); at = Math.max(at, timer.due); timer.fn() }
      at = until
    },
  }
}

/** The replay's playhead, driven by the server clock so that holding one holds both. */
export interface ReplayClock {
  now(): Ms
  readonly rate: number
  readonly playing: boolean
  set(at: Ms, rate: number, playing: boolean): void
}
export function createReplayClock(base: Clock): ReplayClock {
  let from: Ms = 0, since = base.now(), rate = 1, playing = false
  return {
    now: () => (playing ? from + Math.max(0, base.now() - since) * rate : from),
    get rate() { return rate },
    get playing() { return playing },
    set(at, newRate, nowPlaying) { from = at; since = base.now(); rate = newRate; playing = nowPlaying },
  }
}
