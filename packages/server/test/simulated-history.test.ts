import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSimulatedHistories, createVirtualClock, isPlayable } from '@msp-live/server'
import type { CreateScenario } from '@msp-live/source-kit'
import { createScenario } from '../../../sources/simulator/index.ts'
import { testPack } from '../../../tests/harness/index.ts'

const SEC = 1000, MIN = 60_000, NOW = Date.UTC(2026, 0, 15, 18), pack = testPack('testfield')
const histories = (now: number) => {
  const clock = createVirtualClock(now), made: string[] = []
  const counted: CreateScenario = (...given) => { made.push(given[0]); return createScenario(...given) }
  return { clock, made, histories: createSimulatedHistories({ pack, clock, createScenario: counted }) }
}

test('one arrival and one departure, a frame a second, up to the whole second before the request', async () => {
  const { histories: h } = histories(NOW + 700)
  for (const [name, seconds] of [['arrival', 330], ['departure', 150]] as const) {
    const store = await h.get(name), { from, to, frames, simulatedFrames } = store.index()
    assert.deepEqual([from, to, frames, simulatedFrames], [NOW - seconds * SEC, NOW, seconds + 1, seconds + 1])
    assert.deepEqual(store.movements().map((m) => [m.direction, m.simulated, m.runway, isPlayable(m)]), [[name, true, pack.simulator.defaultRunway, true]])
  }
})

test('the rush is busy from its first frame, and has no flight from the minutes that were thrown away', async () => {
  const { histories: h } = histories(NOW), store = await h.get('rush'), { from, to, frames } = store.index()
  assert.deepEqual([from, to, frames], [NOW - 60 * MIN, NOW, 721])
  const first = store.range(from!, from!)[0]!, movements = store.movements()
  assert.ok(first.aircraft.length > 60 && first.runwaysInUse.length > 0)
  assert.ok(movements.length > 100 && movements.every((m) => m.notBefore >= from! && m.since >= from! && m.end <= to!))
})

test('kept for 30 minutes, each name for itself', async () => {
  const { clock, made, histories: h } = histories(NOW), arrival = await h.get('arrival')
  await clock.advance(10 * MIN)
  const departure = await h.get('departure')
  await clock.advance(20 * MIN - 1)
  assert.equal(await h.get('arrival'), arrival)
  await clock.advance(1)
  assert.equal(await h.get('departure'), departure)
  assert.equal((await h.get('arrival')).index().to, NOW + 30 * MIN)
  assert.deepEqual(made, ['arrival', 'departure', 'arrival'])
})

test('while a rush is made everything else has its turn after each step, and two who ask share one', async () => {
  const { made, histories: h } = histories(NOW)
  let turns = 0, done = false
  const count = (): void => { turns++; if (!done) setImmediate(count) }
  setImmediate(count)
  const both = await Promise.all([h.get('rush'), h.get('rush')])
  done = true
  assert.equal(both[0], both[1])
  assert.deepEqual(made, ['rush'])
  assert.ok(turns >= 840, `${turns} turns in 840 steps`) // 70 minutes, one step every 5 s
})

test('one that could not be made is made again for whoever asks next', async () => {
  let fails = true
  const h = createSimulatedHistories({ pack, clock: createVirtualClock(NOW), createScenario: (...given) => { if (fails) throw new Error('no'); return createScenario(...given) } })
  await assert.rejects(h.get('departure'), /no/)
  fails = false
  assert.equal((await h.get('departure')).index().frames, 151)
})
