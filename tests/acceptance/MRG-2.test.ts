// MRG-2: the order in which reports arrive does not decide where an aircraft is.
import assert from 'node:assert/strict'
import type { Ms, PositionReport } from '@msp-live/model'
import { acceptance, createTestApp, pushedSource } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { aircraft, mustHave, rowAt, seededRandom, START, trueTime } from '../fixtures/merge.ts'

const ORDERS = 20
const PLAIN = aircraft(1)  // both sources receive it directly: the priority list or the source id decides
const DIRECT = aircraft(2) // only the lower-ranked source receives it directly: that comes before the list and the id
const OFFSET: Record<string, number> = { main: 0, second: 0.001 } // degrees; says which source a position came from

interface Delivery { source: string; row: PositionReport }
interface Settled { source: string; lat: number; lon: number; observedAt: Ms }

const runOrder = async (check: Check, seed: number, best: string, other: string, priority: string[] | undefined, direct: 'adsb' | 'adsr'): Promise<{ order: string; plain: Settled; direct: Settled }> => {
  const options = { idleIntervalMs: 2000 }
  const pushed = { main: pushedSource({ id: 'main', ...options }), second: pushedSource({ id: 'second', ...options }) }
  const app = await createTestApp({
    pack: 'testfield', startMs: START, sources: [pushed.main.source, pushed.second.source],
    ...(priority ? { settings: { priority: { positions: priority } } } : {}),
  })
  check.after(() => app.close())
  const rows = (source: string, at: Ms): Delivery[] => [
    { source, row: rowAt(1, at, {}, OFFSET[source]) },
    { source, row: rowAt(2, at, { method: source === other ? direct : 'mlat' }, OFFSET[source]) },
  ]
  const push = ({ source, row }: Delivery) => pushed[source as 'main' | 'second'].push({ providerNow: app.clock.now(), positions: [row] })

  // 30 s of reports from both, then all of them within 20 s in a shuffled order. None gets as old as 60 s.
  const deliveries: Delivery[] = []
  for (let k = 0; k < 30; k++) deliveries.push(...rows(best, START + k * 1000), ...rows(other, START + k * 1000 + 300))
  const random = seededRandom(seed)
  for (let i = deliveries.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1)); const kept = deliveries[i]!
    deliveries[i] = deliveries[j]!; deliveries[j] = kept
  }
  const order = deliveries.map(({ source, row }) => `${source} ${row.aircraftId} ${row.observedAt}`).join()
  await app.advance(30_000)

  const shown = new Map<string, Ms>(); const delivered = new Map<string, Ms>()
  const look = () => {
    for (const id of [PLAIN, DIRECT]) {
      if (!delivered.has(id)) continue
      const { position } = mustHave(app, id, `in order ${seed}`)
      const where = `order ${seed}, ${id}`
      assert.ok(position.observedAt >= (shown.get(id) ?? 0), `${where}: went back by ${(shown.get(id) ?? 0) - position.observedAt} ms`)
      shown.set(id, position.observedAt)
      assert.ok(Math.abs(trueTime(position.lat) - position.observedAt) < 5, `${where}: the place and the time are from different reports`)
      assert.ok(Math.abs(position.lon - rowAt(id === PLAIN ? 1 : 2, START, {}, OFFSET[position.source]).lon) < 1e-9, `${where}: the place is not from ${position.source}`)
      // A report 4 s newer than the last accepted one always wins, whoever sent it.
      assert.ok(delivered.get(id)! - position.observedAt < 4000, `${where}: ${delivered.get(id)! - position.observedAt} ms behind the newest report`)
      check.sample()
    }
  }
  const arrive = (delivery: Delivery) => {
    push(delivery)
    delivered.set(delivery.row.aircraftId, Math.max(delivered.get(delivery.row.aircraftId) ?? 0, delivery.row.observedAt))
  }
  for (let i = 0; i < deliveries.length; i += 3) {
    for (const delivery of deliveries.slice(i, i + 3)) { arrive(delivery); await app.advance(0); look() }
    await app.advance(500); look()
  }

  // Settled: from here everything comes in order, the better source a little later than the other. After 15 s it must be known.
  for (let k = 0; k < 15; k++) {
    for (const delivery of rows(best, app.clock.now() - 500)) arrive(delivery)
    await app.advance(500); look()
    for (const delivery of rows(other, app.clock.now() - 200)) arrive(delivery)
    await app.advance(500); look()
  }
  const settled = (id: typeof PLAIN): Settled => {
    const { source, lat, lon, observedAt } = mustHave(app, id, 'at the end').position
    return { source, lat, lon, observedAt }
  }
  const result = { order, plain: settled(PLAIN), direct: settled(DIRECT) }
  await app.close()
  return result
}

const runAll = async (check: Check, best: string, other: string, priority?: string[], method: 'adsb' | 'adsr' = 'adsb'): Promise<void> => {
  const results = []
  for (let seed = 1; seed <= ORDERS; seed++) results.push(await runOrder(check, seed, best, other, priority, method))
  assert.equal(new Set(results.map((result) => result.order)).size, ORDERS, 'the orders must differ')
  // 30 s, 40 half seconds, then the last of 15 rounds starts 14 s later: 64 s after the start.
  const lastRound = START + 64_000
  const plain = rowAt(1, lastRound - 500, {}, OFFSET[best]); const direct = rowAt(2, lastRound + 300, {}, OFFSET[other])
  for (const [i, result] of results.entries()) {
    assert.deepEqual(result.plain, { source: best, lat: plain.lat, lon: plain.lon, observedAt: plain.observedAt }, `order ${i + 1}: the ranking decides`)
    assert.deepEqual(result.direct, { source: other, lat: direct.lat, lon: direct.lon, observedAt: direct.observedAt }, `order ${i + 1}: direct reception comes first`)
    check.sample()
  }
}

// The list says the opposite of the ids, so that neither can stand in for the other.
acceptance('MRG-2', '20 shuffled orders end alike, by the priority list', { samples: 20 * 100, timeoutMs: 90_000 },
  (check) => runAll(check, 'second', 'main', ['second', 'main']))
acceptance('MRG-2', '20 shuffled orders end alike, by source id without a list', { samples: 20 * 100, timeoutMs: 90_000 },
  (check) => runAll(check, 'main', 'second'))
// ADS-R is direct reception too. A source that the list does not name comes after those it names.
acceptance('MRG-2', '20 shuffled orders end alike, by a list that names one source, and with ADS-R', { samples: 20 * 100, timeoutMs: 90_000 },
  (check) => runAll(check, 'second', 'main', ['second'], 'adsr'))
