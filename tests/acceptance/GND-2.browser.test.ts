// GND-2 on /ground.html: made-up, late, future-dated and failing data. Nothing old or invented stays on the page, and it
// says why. The exact limits are in GND-2.test.ts.
import assert from 'node:assert/strict'
import type { FlightsReply, Ms, PollSource, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, controlledSource } from '../harness/index.ts'
import type { ControlledSource } from '../harness/index.ts'
import { GROUND, SPOTS, groundSeen, onSurface } from '../fixtures/ground.ts'
import type { GroundSeen } from '../fixtures/ground.ts'
import { advance, openViewer, serve, startBrowser, until } from '../fixtures/page.ts'
import type { Viewer } from '../fixtures/page.ts'
import { FEED, MIN, SEC, START } from '../fixtures/resolving.ts'

const surface = (now: Ms): PositionReport[] => [
  onSurface(now, 'icao:a10001', [SPOTS.gate.xM, SPOTS.gate.yM], { callsign: 'DAL11', typeCode: 'B739', groundSpeedKt: 0 }), onSurface(now, 'icao:a10002', [SPOTS.runway.xM, SPOTS.runway.yM], { callsign: 'UAL22', groundSpeedKt: 9, trackDeg: 119 }),
]
const source = (everyMs: Ms): ControlledSource<PollSource> => controlledSource((now) => ({ positions: surface(now) }), { id: FEED, provides: ['positions'], intervalMs: everyMs, idleIntervalMs: everyMs })
const skip = (page: Page, ms: Ms, server = true): Promise<void> => advance(page, ms, { frameMs: 250, serverStepMs: 1000, server })
const clockOf = (page: Page): Promise<Ms> => page.evaluate(() => globalThis.viewerTest!.clock.serverNow)

const LIVE = ['live', undefined, '● Live · 2 on ground', 2]
const headline = async (viewer: Viewer): Promise<unknown[]> => { const { state, reason, status, list } = await groundSeen(viewer); return [state, reason, status, list.length] }
// Refused: no marker, trail, list, details or way to follow, and no name of an aircraft anywhere.
const isEmpty = async (viewer: Viewer, seen: GroundSeen, what: string): Promise<void> => {
  assert.deepEqual([seen.markers, seen.list, seen.trails, seen.follow, seen.detail], [[], [], {}, undefined, {}], `${what}: nothing is left`)
  assert.equal(seen.clock, 'Retrying automatically', what)
  const words = await viewer.page.evaluate(() => `${document.body.innerText} ${document.querySelector('#chart')?.textContent ?? ''}`)
  assert.ok(!/DAL11|UAL22/.test(words), `${what}: a name is left on the page`)
  assert.ok(await viewer.page.evaluate(() => document.querySelectorAll('#base [data-feature]').length) > 0, `${what}: the airport itself stays`)
}

acceptance('GND-2', 'the ground map refuses or clears what it cannot trust, and says why', { browser: true, samples: 24, timeoutMs: 200_000 }, async (check) => {
  const open = await startBrowser(check)
  await check.row('P-I03', async () => {
    // Made up.
    const rush = await openViewer(check, { simulate: 'rush' }, GROUND)
    await skip(rush.page, 3000)
    assert.deepEqual(await headline(rush), ['refused', 'simulated', 'Live feed required · Simulation excluded', 0]); check.sample()
    await isEmpty(rush, await groundSeen(rush), 'simulated'); check.sample()
    await rush.page.context().close()

    // The source fails, while the server goes on.
    const feed = source(1000), failing = await open(await serve(check, { sources: [feed.source] }), GROUND)
    await until(failing.page, 'live', () => headline(failing), LIVE); check.sample()
    await skip(failing.page, 5000)
    feed.fail = new Error('no answer')
    const failedAt = await clockOf(failing.page)
    await skip(failing.page, 17 * SEC)
    const [state, reason] = await headline(failing)
    assert.deepEqual([state, reason], ['live', undefined], '17 s without an answer: what is known still counts'); check.sample()
    await until(failing.page, 'refused after 20 s', () => headline(failing), ['refused', 'failing', 'Position feed unavailable', 0], 5000)
    assert.ok(await clockOf(failing.page) - failedAt <= 23 * SEC); check.sample()
    await isEmpty(failing, await groundSeen(failing), 'failing'); check.sample()
    feed.fail = undefined
    await until(failing.page, 'it comes back by itself', () => headline(failing), LIVE, 5 * MIN); check.sample()
    assert.ok(Object.values((await groundSeen(failing)).trails).every((points) => points <= 3), 'no line across the gap'); check.sample()
    await failing.page.context().close()

    // Late: its next answer takes a minute, and nothing has failed.
    const slow = await open(await serve(check, { sources: [source(MIN).source] }), GROUND)
    await until(slow.page, 'live', () => headline(slow), LIVE)
    await skip(slow.page, START + 19 * SEC - await clockOf(slow.page))
    assert.deepEqual(await headline(slow), LIVE, '19 s old'); check.sample()
    await until(slow.page, 'refused after 20 s', () => headline(slow), ['refused', 'delayed', 'Position feed delayed', 0], 5000); check.sample()
    await isEmpty(slow, await groundSeen(slow), 'late'); check.sample()
    await skip(slow.page, START + 61 * SEC - await clockOf(slow.page))
    await until(slow.page, 'live again with the next answer', () => headline(slow), LIVE, 5000); check.sample()
    await slow.page.context().close()

    // The server is gone: the page finds out by its own clock.
    const server = await serve(check, { sources: [source(1000).source] }), lost = await open(server, GROUND)
    await until(lost.page, 'live', () => headline(lost), LIVE)
    await skip(lost.page, 3000)
    await server.close()
    await skip(lost.page, 15 * SEC, false)
    assert.deepEqual((await headline(lost)).slice(0, 2), ['live', undefined], '15 s without the server'); check.sample()
    await skip(lost.page, 8 * SEC, false)
    const gone = await groundSeen(lost)
    assert.deepEqual([gone.state, gone.reason], ['refused', 'server-lost']); check.sample()
    assert.match(gone.status, /^Position feed (delayed|unavailable)$/); check.sample()
    await isEmpty(lost, gone, 'server lost'); check.sample()
    await lost.page.context().close()

    // From the future: 5 s is refused, 1 s is a clock that differs a little. The next answer is a minute away.
    const calm = await serve(check, { sources: [source(MIN).source] })
    const ahead = (ms: Ms) => ({ ...GROUND, replies: { '/api/v1/stream': (body: unknown) => { const first = body as FlightsReply; return { ...first, positions: { ...first.positions, lastOkAt: first.serverNow + ms } } } } })
    const [little, far] = [await open(calm, ahead(1000)), await open(calm, ahead(5000))]
    assert.deepEqual(await headline(far), ['refused', 'future', 'Position time is in the future', 0]); check.sample()
    await isEmpty(far, await groundSeen(far), 'future'); check.sample()
    assert.deepEqual(await headline(little), LIVE); check.sample()
    // A flight with a time of its own from the future is never shown.
    const dated = await open(calm, { ...GROUND, replies: { '/api/v1/stream': (body) => {
      const first = body as FlightsReply
      return { ...first, flights: first.flights.map((f) => f.callsign?.value === 'DAL11' ? { ...f, position: { ...f.position, observedAt: first.serverNow + MIN } } : f) }
    } } })
    assert.ok(!(await groundSeen(dated)).list.some(({ text }) => text.includes('DAL11')), 'a report from the future'); check.sample()
    for (const viewer of [rush, failing, slow, far, little, dated]) assert.deepEqual([viewer.errors, viewer.blocked], [[], []])
    check.sample(4)
  })
})
