// The time half of window.viewerTest, for all three pages: hold the page's clock, and the server's with it, and run exact
// frames.
import type { DevClockReply, DevClockRequest, Ms } from '@msp-live/model'
import type { BrowserTime, ServerClock } from '../state/clock.ts'
import type { StoreState } from '../state/store.ts'
import type { AdvanceOptions, TestClock } from './surface.ts'

export interface TimeParts {
  clock: ServerClock
  time: BrowserTime                    // real time, for the ends of waits
  devClock(body: DevClockRequest): Promise<DevClockReply | undefined>
  stream(): Pick<StoreState, 'connection' | 'live'> // how far this page has read
  holdLoop(on: boolean): void          // stop or start the browser's own frames
  frame(draw: boolean): void           // one frame at the clock's time
  drawingEnds?(): () => boolean        // whether what was drawn until now is finished
}
export type PageClock = Pick<TestClock, 'serverNow' | 'held' | 'hold' | 'release' | 'advance'>

const MESSAGE_MS = 10_000              // real time in which a message that was sent must arrive
const DRAWING_MS = 60_000              // and in which the frames must be finished

/** Waits in real time until something is so. Rejects with what it was waiting for. */
export async function until(time: BrowserTime, limitMs: number, waitingFor: () => string | undefined): Promise<void> {
  const end = time.monotonic() + limitMs
  for (let what = waitingFor(); what !== undefined; what = waitingFor()) {
    if (time.monotonic() > end) throw new Error(`still waiting after ${limitMs / 1000} s for ${what}`)
    await new Promise<void>((resolve) => { time.setTimer(resolve, 5) })
  }
}

export function createPageClock({ clock, time, devClock, stream, holdLoop, frame, drawingEnds }: TimeParts): PageClock {
  let serverMoves = clock.held         // a page that began held did so because its server's clock is
  let advancing = false
  let expected: Ms | undefined         // on the server's clock, if nobody but this page moves it

  // No message comes while the stream is closed.
  const reached = ({ epoch, seq }: DevClockReply) => (): string | undefined => {
    const { connection: { state }, live } = stream()
    if (state === 'paused' || state === 'lost' || (live?.epoch === epoch && live.seq >= seq)) return undefined
    return `message ${epoch}.${seq}; the page has ${live?.epoch}.${live?.seq}`
  }
  async function moveServer(body: DevClockRequest): Promise<Ms | undefined> {
    const reply = await devClock(body)
    if (reply) await until(time, MESSAGE_MS, reached(reply))
    return reply?.serverNow
  }
  // A server that was started again stands where it began, while the page's time went on without it. It catches up.
  async function stepServer(advanceMs: Ms, pageThen: Ms): Promise<void> {
    const reply = await devClock({ advanceMs })
    if (!reply) throw new Error("this server's clock cannot be moved")
    const startedAgain = expected !== undefined && reply.serverNow !== expected + advanceMs, behind = startedAgain ? pageThen - reply.serverNow : 0
    if (behind > 0) expected = await moveServer({ advanceMs: behind })
    else { expected = reply.serverNow; await until(time, MESSAGE_MS, reached(reply)) }
  }

  async function run(ms: number, { frameMs = 1000 / 60, server = serverMoves, serverStepMs = 250, drawEvery = 1 }: AdvanceOptions): Promise<void> {
    if (!(ms >= 0 && frameMs > 0 && serverStepMs > 0 && drawEvery >= 1)) throw new RangeError('advance() needs a time of 0 or more, and steps of more than 0')
    const start = clock.now()
    let passed = 0, frames = 0
    for (let served = 0; served < ms;) {
      const step = server ? Math.min(serverStepMs, ms - served) : ms
      served += step
      if (server) await stepServer(step, start + served)
      while (passed < served) {
        // Counted from the start, so that no rounding adds up. The last frame is exactly at the end.
        const next = Math.min((frames + 1) * frameMs, ms)
        if (next > served + 1e-6) break
        clock.advance(Math.max(0, start + next - clock.now()))
        await null                     // what a timer resolved goes on before the frame
        passed = next
        frames++
        frame(next >= ms || frames % drawEvery === 0)
        await null
      }
    }
    const ended = drawingEnds?.()
    if (ended) await until(time, DRAWING_MS, () => (ended() ? undefined : 'the drawing of the last frame'))
  }
  return {
    get serverNow() { return clock.now() },
    get held() { return clock.held },
    async hold() {
      const at = await moveServer({ advanceMs: 0, hold: true })
      serverMoves = at !== undefined
      holdLoop(true)
      clock.hold(at)
    },
    async release() {
      if (serverMoves) await devClock({ advanceMs: 0, hold: false })
      clock.release()
      holdLoop(false)
    },
    async advance(ms, options = {}) {
      if (!clock.held) throw new Error('hold the clock before you advance it')
      if (advancing) throw new Error('advance() was called before the last one ended')
      advancing = true
      try { await run(ms, options) } finally { advancing = false }
    },
  }
}
