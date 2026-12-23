// SPEC section 7, "Clocks". MRG-3 proves the same through the whole server.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createProviderClock } from '../src/provider-clock.ts'

const T = 1_000_000

test('the older of the two ages counts, and nothing is newer than its arrival', () => {
  // [provider's clock, report time, expected], all relative to the time received
  const cases: [about: string, now: number | undefined, report: number, expected: number][] = [
    ['a right clock', 0, -3_000, -3_000],
    ['30 s fast', 30_000, 27_000, -3_000],
    ['30 s slow', -30_000, -33_000, -33_000],
    ['an old copy from a right clock', -8_000, -9_000, -9_000],
    ['a report ahead of its own provider', 0, 3_000, 0],
    ['no provider time', undefined, -12_000, -12_000],
    ['no provider time, from the future', undefined, 5_000, 0],
  ]
  for (const [about, now, report, expected] of cases) {
    const clock = createProviderClock()
    clock.reply(T, now === undefined ? undefined : T + now)
    assert.equal(clock.observedAt(T + report) - T, expected, about)
  }
})

test('each reply is judged by its own time', () => {
  const clock = createProviderClock()
  clock.reply(T, T + 30_000)
  assert.equal(clock.observedAt(T + 29_000), T - 1_000)
  clock.reply(T + 2_000, T + 2_000)
  assert.equal(clock.observedAt(T + 1_000), T + 1_000)
})

// Gives the flag after each reply. Offsets are receivedAt - providerNow.
const flags = (offsets: number[]): boolean[] => {
  const clock = createProviderClock()
  return offsets.map((offset, i) => { clock.reply(T + i * 2_000, T + i * 2_000 - offset); return clock.suspect() })
}
const times = (n: number, offset: number): number[] => Array.from({ length: n }, () => offset)

test('one reply more than 2 s ahead raises the flag; exactly 2 s does not', () => {
  assert.deepEqual(flags([-2_000, -2_001, 0]), [false, true, true])
})

test('the flag clears with the 20th normal reply in a row', () => {
  const after = flags([-3_000, ...times(10, 0), -3_000, ...times(20, 0)])
  assert.deepEqual([after[20], after[30], after[31]], [true, true, false])
})

test('a slow clock is flagged by the median of 20 replies, not by a few late ones', () => {
  assert.equal(flags(times(40, 5_000)).some(Boolean), false)
  assert.deepEqual(flags(times(20, 5_001)).lastIndexOf(false), 18)
  assert.equal(flags([...times(20, 0), ...times(9, 60_000), ...times(20, 0)]).some(Boolean), false)
  assert.equal(flags([...times(20, 0), ...times(11, 6_000)]).at(-1), true)
  assert.equal(flags([...times(20, 6_000), ...times(19, 0)]).at(-1), true)
  assert.equal(flags([...times(20, 6_000), ...times(20, 0)]).at(-1), false)
})

test('without a provider time only a report from the future raises the flag, and 20 replies without one clear it', () => {
  const clock = createProviderClock()
  const reply = (i: number, ahead: number) => { clock.reply(T + i); clock.observedAt(T + i + ahead); return clock.suspect() }
  assert.equal(reply(0, 0), false)
  assert.equal(reply(1, 1), true)
  for (let i = 2; i < 21; i++) assert.equal(reply(i, -5), true)
  assert.equal(reply(21, -5), false)
})
