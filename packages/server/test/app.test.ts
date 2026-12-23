import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PollSource } from '@msp-live/model'
import type { StreamSink } from '@msp-live/server'
import { createFakeFetch } from '../../../tests/harness/fake-fetch.ts'
import { controlledSource } from '../../../tests/harness/sources.ts'
import { createTestApp } from '../../../tests/harness/test-app.ts'

const sink = (): StreamSink & { closed: number } => ({ closed: 0, send() {}, behindBytes: () => 0, close() { this.closed++ } })
const feed = () => controlledSource(() => ({ positions: [] }), { intervalMs: 1000, idleIntervalMs: 20_000 })

test('an open stream keeps the sources at their full rate; each counts once, also one ended twice', async () => {
  const { source, polls } = feed(), app = await createTestApp({ sources: [source] }), one = sink()
  assert.equal(polls.length, 1, 'asked before createApp returned')
  const first = app.openStream(one), second = app.openStream(one)
  await app.advance(10_000)
  assert.ok(polls.length >= 10)
  first(); first()
  await app.advance(120_000)
  assert.ok(polls.length >= 125, `${polls.length} polls: the second stream is still open`)
  second()
  await app.advance(61_000)
  const before = polls.length
  await app.advance(100_000)
  assert.ok(polls.length - before <= 6, `${polls.length - before} polls while idle`)
  await app.close()
})

test('close ends the streams once and stops asking', async () => {
  const { source, polls } = feed(), app = await createTestApp({ sources: [source] }), one = sink()
  const end = app.openStream(one)
  await Promise.all([app.close(), app.close()])
  end()
  const before = polls.length
  await app.advance(60_000)
  assert.deepEqual([one.closed, polls.length, app.clock.pendingTimers()], [1, before, 0])
  assert.throws(() => app.openStream(sink()), /after close/)
})

test('state tells how each source is, and whether positions arrive', async () => {
  const control = feed(), weather = controlledSource(() => ({}), { id: 'weather', provides: ['weather'], intervalMs: 1000 })
  control.fail = new Error('down')
  const app = await createTestApp({ sources: [control.source, weather.source] })
  assert.deepEqual(app.state().sources.map((s) => [s.id, s.state, s.clockSuspect]), [['controlled', 'failing', false], ['weather', 'ok', false]])
  assert.equal(app.state().positions.ok, false)
  control.fail = undefined
  app.openStream(sink())
  await app.advance(6000)
  assert.equal(app.state().positions.ok, true)
  await app.close()
})

test('requests are counted on disk, but not beside made-up positions', async () => {
  const counted: PollSource = {
    ...controlledSource(() => ({})).source, id: 'counted', provides: ['weather'], limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 1000, perDay: 9 },
    poll: async ({ fetch }) => { await fetch('https://counted.example/'); return {} },
  }
  const madeUp = controlledSource(() => ({ positions: [] }), { id: 'madeup', simulated: true }).source
  for (const [sources, files] of [[[counted], 1], [[counted, madeUp], 0]] as const) {
    const app = await createTestApp({ sources: [...sources], settings: sources.length > 1 ? { sources: { madeup: { enabled: true } } } : {}, fetch: (clock) => { const web = createFakeFetch(clock); web.on(/./, {}); return web } })
    assert.equal(app.web.requests().length, 1)
    assert.equal(app.storage.list().length, files)
    await app.close()
  }
})

test('settings are checked without sources too', async () => {
  await assert.rejects(createTestApp({ settings: { priority: { positions: ['ghost'] } } }), /ghost/)
})
