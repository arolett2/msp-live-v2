import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DevClockReply, DevClockRequest } from '@msp-live/model'
import { createServerClock } from '@msp-live/viewer'
import type { StoreState } from '@msp-live/viewer'
import { createPageClock, until } from '../src/testing/time.ts'

const NOW = 1_768_500_000_000
const time = { monotonic: () => performance.now(), date: () => Date.now(), setTimer(fn: () => void, ms: number) { const timer = setTimeout(fn, ms); return () => clearTimeout(timer) } }

// A server whose messages reach the page 20 ms after the reply that tells of them.
function make({ held = true, movable = true, state = 'open' as StoreState['connection']['state'], arrives = true } = {}) {
  const clock = createServerClock(time), asked: DevClockRequest[] = [], frames: [at: number, draw: boolean, seq: number][] = []
  let serverNow = NOW, seq = 0
  const read = { connection: { state }, live: { epoch: 'e1', seq: 0 } }
  const loop: boolean[] = []
  if (held) clock.hold(NOW)
  const page = createPageClock({
    clock, time, stream: () => read as unknown as StoreState, holdLoop: (on) => { loop.push(on) },
    frame: (draw) => { frames.push([clock.now() - NOW, draw, read.live.seq]) },
    async devClock(body): Promise<DevClockReply | undefined> {
      if (!movable) return undefined
      asked.push(body); serverNow += body.advanceMs
      const sent = ++seq
      if (arrives) setTimeout(() => { read.live.seq = sent }, 20)
      return { apiVersion: 1, airport: 'test', mode: 'simulated', serverNow, epoch: 'e1', seq: sent }
    },
  })
  return { clock, page, asked, frames, loop, startAgain(at: number) { serverNow = at } }
}

test('advance moves the server first, waits for its messages, and then runs the frames up to there', async () => {
  const { page, asked, frames } = make()
  await page.advance(600, { frameMs: 100 })
  assert.deepEqual(asked.map(({ advanceMs }) => advanceMs), [250, 250, 100])
  assert.deepEqual(frames.map(([at, , seq]) => [at, seq]), [[100, 1], [200, 1], [300, 2], [400, 2], [500, 2], [600, 3]])
})

test('a server that was started again catches up with the page, one that is only left behind does not', async () => {
  const { page, asked, clock, startAgain } = make()
  await page.advance(100)
  await page.advance(5000, { server: false, frameMs: 100 })
  await page.advance(100)
  startAgain(NOW + 2000)
  await page.advance(200)
  assert.equal(clock.now(), NOW + 5400)
  assert.deepEqual(asked.map(({ advanceMs }) => advanceMs), [100, 100, 200, 3200])
})

test('frames are counted from the start, end exactly at the end, and only some are drawn', async () => {
  const { page, frames, clock } = make()
  await page.advance(10_010, { server: false, drawEvery: 200 })
  assert.equal(frames.length, 601)     // 600 whole ones and the rest
  assert.equal(clock.now(), NOW + 10_010)
  assert.ok(Math.abs(frames[299]![0] - 5000) < 0.01)
  assert.deepEqual(frames.flatMap(([, draw], i) => (draw ? [i + 1] : [])), [200, 400, 600, 601])
  await page.advance(0)
  assert.equal(frames.length, 601)
})

test('page timers run within the frames, with what they start', async () => {
  const { page, frames, clock } = make(), seen: number[] = []
  clock.setTimer(() => { void Promise.resolve().then(() => seen.push(frames.length)) }, 150)
  await page.advance(400, { server: false, frameMs: 100 })
  assert.deepEqual(seen, [1], 'after the frame at 100, before the one at 200')
})

test('nobody waits for a message while the stream is closed; one that never comes is an error', async () => {
  for (const state of ['paused', 'lost'] as const) await make({ state, arrives: false }).page.advance(500)
  await assert.rejects(until(time, 30, () => 'message e1.7'), /message e1\.7/)
})

test('hold and release take the server along, unless it cannot be moved', async () => {
  const { page, clock, asked, loop } = make({ held: false })
  clock.observe(NOW + 77)
  await page.hold()
  assert.deepEqual([page.held, page.serverNow, loop], [true, NOW, [true]])
  await page.release()
  assert.deepEqual([page.held, loop, asked], [false, [true, false], [{ advanceMs: 0, hold: true }, { advanceMs: 0, hold: false }]])

  const alone = make({ held: false, movable: false })
  alone.clock.observe(NOW)
  await alone.page.hold()
  await alone.page.advance(100, { frameMs: 100 })
  assert.equal(alone.frames.length, 1)
  await assert.rejects(alone.page.advance(100, { server: true }), /cannot be moved/)
})

test('time that is not held, or steps of nothing, are refused', async () => {
  await assert.rejects(make({ held: false }).page.advance(100), /hold/)
  await assert.rejects(make().page.advance(100, { frameMs: 0 }), RangeError)
  const { page } = make(), first = page.advance(100)
  await assert.rejects(page.advance(100), /before the last one ended/)
  await first
})
