import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { createSkippableClock, createVirtualClock, systemClock } from '@msp-live/server'

const T = 1_000_000

test('virtual: timers run at their own times, in order of time and not of setting', async () => {
  const clock = createVirtualClock(T), seen: [string, number][] = []
  for (const [name, delay] of [['c', 300], ['a', 100], ['b', 200], ['late', 301]] as const) clock.setTimer(() => seen.push([name, clock.now() - T]), delay)
  await clock.advance(300)
  assert.deepEqual(seen, [['a', 100], ['b', 200], ['c', 300]])
  assert.equal(clock.now(), T + 300)
  assert.equal(clock.pendingTimers(), 1)
  await clock.advance(1)
  assert.deepEqual(seen.at(-1), ['late', 301])
})

test('virtual: of timers due together the one set first runs first, whatever delay it was given', async () => {
  const clock = createVirtualClock(T), seen: string[] = []
  clock.setTimer(() => { clock.setTimer(() => seen.push('set later, same time'), 50) }, 50)
  clock.setTimer(() => seen.push('first'), 100)
  clock.setTimer(() => { seen.push('second'); clock.setTimer(() => seen.push('delay 0'), 0) }, 100)
  await clock.advance(100)
  assert.deepEqual(seen, ['first', 'second', 'set later, same time', 'delay 0'])
})

test('virtual: a timer set by a timer runs in the same advance, at its own time', async () => {
  const clock = createVirtualClock(T), seen: number[] = []
  const again = (): void => { seen.push(clock.now() - T); clock.setTimer(again, 250) }
  clock.setTimer(again, 250)
  await clock.advance(1000)
  assert.deepEqual(seen, [250, 500, 750, 1000])
  assert.equal(clock.pendingTimers(), 1)
})

test('virtual: a long chain of promises ends before the next timer, and the timers it sets are in time', async () => {
  const clock = createVirtualClock(T), seen: [string, number][] = []
  clock.setTimer(async () => {
    for (let i = 0; i < 1000; i++) await null
    seen.push(['chain', clock.now() - T])
    clock.setTimer(() => seen.push(['from chain', clock.now() - T]), 5)
  }, 10)
  clock.setTimer(() => seen.push(['next', clock.now() - T]), 20)
  await clock.advance(20)
  assert.deepEqual(seen, [['chain', 10], ['from chain', 15], ['next', 20]])
})

test('virtual: reading a large Response made in memory ends before the next timer', async () => {
  const clock = createVirtualClock(T), seen: string[] = []
  const text = JSON.stringify({ text: 'x'.repeat(25 * 1024 * 1024) })
  clock.setTimer(async () => { await new Response(text).json(); seen.push('read') }, 0)
  clock.setTimer(() => seen.push('next'), 1)
  await clock.advance(1)
  assert.deepEqual(seen, ['read', 'next'])
})

test('virtual: work already started sets its timers before time moves', async () => {
  const clock = createVirtualClock(T), seen: number[] = []
  void Promise.resolve().then(() => clock.setTimer(() => seen.push(clock.now() - T), 10))
  await clock.advance(100)
  assert.deepEqual(seen, [10])
})

test('virtual: a timer can cancel another that is due at the same time, and cancelling twice is harmless', async () => {
  const clock = createVirtualClock(T), seen: string[] = []
  clock.setTimer(() => { seen.push('first'); cancel(); cancel(); cancelSelf() }, 10)
  const cancel = clock.setTimer(() => seen.push('cancelled'), 10)
  const cancelSelf = clock.setTimer(() => { seen.push('never') }, 11)
  const own = clock.setTimer(() => { seen.push('own'); own() }, 12)
  clock.setTimer(() => seen.push('last'), 12)
  await clock.advance(20)
  assert.deepEqual(seen, ['first', 'own', 'last'])
  assert.equal(clock.pendingTimers(), 0)
})

test('virtual: a promise between two timers can cancel the second', async () => {
  const clock = createVirtualClock(T), seen: string[] = []
  clock.setTimer(async () => { await null; await null; cancel() }, 10)
  const cancel = clock.setTimer(() => seen.push('no'), 10)
  await clock.advance(10)
  assert.deepEqual(seen, [])
})

test('virtual: a timer never runs inside setTimer or settle; a negative delay is 0', async () => {
  const clock = createVirtualClock(T), seen: number[] = []
  clock.setTimer(() => seen.push(clock.now() - T), 0)
  clock.setTimer(() => seen.push(clock.now() - T), -500)
  await clock.settle()
  assert.deepEqual(seen, [])
  await clock.advance(0)
  assert.deepEqual(seen, [0, 0])
})

test('virtual: an exception rejects advance, stops there, and the clock can go on', async () => {
  const clock = createVirtualClock(T), seen: string[] = []
  clock.setTimer(() => { throw new Error('broken') }, 10)
  clock.setTimer(() => seen.push('after'), 20)
  await assert.rejects(clock.advance(100), /broken/)
  assert.equal(clock.now(), T + 10)
  assert.deepEqual(seen, [])
  await clock.advance(10)
  assert.deepEqual(seen, ['after'])
})

test('virtual: a second advance before the first ends is refused, also from a timer', async () => {
  const clock = createVirtualClock(T)
  const first = clock.advance(10)
  await assert.rejects(clock.advance(5), /before the last one ended/)
  await first
  assert.equal(clock.now(), T + 10)
  let inside: Promise<void> | undefined
  clock.setTimer(() => { inside = clock.advance(1); inside.catch(() => {}) }, 1)
  await clock.advance(1)
  await assert.rejects(inside!, /before the last one ended/)
})

test('virtual: time never goes back, and NaN is refused', async () => {
  const clock = createVirtualClock(T)
  for (const ms of [-1, NaN, Infinity]) await assert.rejects(clock.advance(ms), RangeError)
  assert.throws(() => clock.setTimer(() => {}, NaN), RangeError)
  assert.equal(clock.now(), T)
  await clock.advance(1)
})

test('system: 30 days does not fire at once and can be cancelled; it fires after its pieces', async () => {
  const seen: string[] = []
  const cancelReal = systemClock().setTimer(() => seen.push('early'), 30 * 86_400_000)
  await new Promise((resolve) => setTimeout(resolve, 50))
  cancelReal()
  assert.equal(seen.length, 0)

  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const piece = 2 ** 31 - 1, clock = systemClock()
    clock.setTimer(() => seen.push('fired'), 2 * piece + 5)
    const cancel = clock.setTimer(() => seen.push('cancelled'), 2 * piece)
    mock.timers.tick(piece)
    cancel() // in its second piece
    mock.timers.tick(piece)
    mock.timers.tick(4)
    assert.equal(seen.length, 0)
    mock.timers.tick(1)
    assert.deepEqual(seen, ['fired'])
  } finally { mock.timers.reset() }
})

// The "real" clock below is a virtual one, so that these tests do not wait.
test('skippable: follows the real clock, and after advance stays that much ahead', async () => {
  const real = createVirtualClock(T), clock = createSkippableClock(real), seen: [string, number][] = []
  const mark = (name: string) => () => { seen.push([name, clock.now() - T]) }
  clock.setTimer(mark('a'), 100); clock.setTimer(mark('b'), 1000); clock.setTimer(mark('c'), 5000)
  await real.advance(100)
  assert.deepEqual(seen, [['a', 100]])
  await clock.advance(1000)
  assert.deepEqual(seen, [['a', 100], ['b', 1000]])
  assert.equal(clock.now(), T + 1100)
  await real.advance(3899)
  assert.equal(seen.length, 2)
  await real.advance(1)
  assert.deepEqual(seen.at(-1), ['c', 5000])
  assert.equal(real.pendingTimers(), 0)
})

test('skippable: held, no timer fires and no time passes except through advance', async () => {
  const real = createVirtualClock(T), clock = createSkippableClock(real), seen: number[] = []
  clock.hold(true)
  const again = (): void => { seen.push(clock.now() - T); clock.setTimer(again, 1000) }
  clock.setTimer(again, 1000)
  await real.advance(60_000)
  assert.equal(clock.now(), T)
  await clock.advance(2500)
  assert.deepEqual(seen, [1000, 2000])
  await real.advance(60_000)
  assert.equal(clock.now(), T + 2500)
  clock.hold(false); clock.hold(false)
  await real.advance(500)
  assert.deepEqual(seen, [1000, 2000, 3000])
})

test('skippable: timers due together keep their order after a hold, and cancel works in every state', async () => {
  const real = createVirtualClock(T), clock = createSkippableClock(real), seen: string[] = []
  clock.setTimer(() => seen.push('later'), 20)
  clock.setTimer(() => seen.push('one'), 10)
  const early = clock.setTimer(() => seen.push('no'), 10)
  clock.hold(true)
  early()
  const whileHeld = clock.setTimer(() => seen.push('no'), 10)
  clock.setTimer(() => seen.push('two'), 10)
  clock.hold(false)
  whileHeld(); whileHeld()
  await real.advance(20)
  assert.deepEqual(seen, ['one', 'two', 'later'])
})

test('skippable: a hold asked for while advancing takes effect, and an exception does not leave it stopped', async () => {
  const real = createVirtualClock(T), clock = createSkippableClock(real)
  clock.setTimer(() => clock.hold(true), 10)
  await clock.advance(20)
  await real.advance(100)
  assert.equal(clock.now(), T + 20)
  clock.hold(false)
  clock.setTimer(() => { throw new Error('broken') }, 5)
  const both = clock.advance(10)
  await assert.rejects(clock.advance(1), /before the last one ended/)
  await assert.rejects(both, /broken/)
  assert.equal(clock.now(), T + 25)
  await real.advance(7)
  assert.equal(clock.now(), T + 32)
})

test('skippable: a timer the computer was too busy to run does not take time back', async () => {
  let now = T
  const clock = createSkippableClock({ now: () => now, setTimer: () => () => {} }), seen: number[] = []
  clock.setTimer(() => seen.push(clock.now() - T), 10)
  now = T + 50
  await clock.advance(0)
  assert.deepEqual(seen, [50])
})
