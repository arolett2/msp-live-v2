// RES-4 on the page: an old, missing or switched-off listing. Old js/flight.js:62-66 and js/ui/status.js:53.
import assert from 'node:assert/strict'
import type { Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import { advance, circling, detailsOf, fields, on, skySources, serve, startBrowser, text, until } from '../fixtures/page.ts'
import { LISTING, MIN, SEC, START, listed } from '../fixtures/resolving.ts'

const DAL = 'icao:a00300', NOTE = ' · flight schedule unavailable, routes are estimates'
const traffic = (now: Ms): PositionReport[] => [circling(now, { aircraftId: DAL, nm: 15, bearing: 60, altBaroFt: 9000, callsign: 'DAL300', typeCode: 'A320' })]
const row = listed({ direction: 'arrival', flightNumber: 300, scheduledAt: START + 10 * MIN, gate: 'T1C3' })
// The listing decides that it arrives; its own flight path does not. So all of it changes together.
const lines = async (page: Page) => {
  const it = await fields(page), status = (await text(page, '#statusText')) ?? ''
  return {
    gate: it['gate'] === 'T1C3', arriving: /^Arriving at MSP/.test(it['role'] ?? ''), route: ((await text(page, '#pRoute')) ?? '').startsWith('SEA → MSP'),
    counts: [await text(page, '#n-arr'), await text(page, '#n-air')], note: status.endsWith(NOTE), live: status.startsWith('Live · updated '),
  }
}
const used = { gate: true, arriving: true, route: true, counts: ['1', '0'], note: false, live: true }
const unused = { gate: false, arriving: false, route: false, counts: ['0', '1'], note: true, live: true }

acceptance('RES-4', 'the page: a listing 14 min old is used, one 16 min old is not, and both the details and the status line say so', { samples: 10, step: 5, browser: true, timeoutMs: 170_000 }, async (check) => {
  let readAt = START - 14 * MIN // so it is 15 minutes old a minute from now
  const { sources, listing } = skySources(traffic)
  listing.answer = () => ({ schedule: [row], readAt })
  const server = await serve(check, { sources }), open = await startBrowser(check)
  const { page } = await open(server)
  await check.row('P-B15', async () => {
    assert.match((await detailsOf(page, DAL))['schedule'] ?? '', /^On Time · gate T1C3 · read 14 min ago$/)
    assert.deepEqual(await lines(page), used)
    const sinceStart = () => on(page, (t) => t.clock.serverNow).then((now) => now - START)
    await advance(page, 57 * SEC - (await sinceStart()), { serverStepMs: 1000, frameMs: 100 })
    assert.deepEqual(await lines(page), used, 'three seconds before it is 15 minutes old')
    check.sample(3)
    // Then nothing of it is used any more, all at once.
    await until(page, 'over 15 minutes old', () => lines(page), unused, 7000)
    const it = await fields(page)
    assert.deepEqual([it['schedule'], it['gate']], ['Flight schedule copy is 15 min old: not used', 'the last copy is too old'])
    await advance(page, 60 * SEC, { serverStepMs: 1000, frameMs: 100 })
    assert.deepEqual([await lines(page), (await fields(page))['schedule']], [unused, 'Flight schedule copy is 16 min old: not used'])
    check.sample(2)
    readAt = START + 2 * MIN
    await until(page, 'a new copy', () => lines(page), used, 5000)
    check.sample()
  })
  await page.context().close()

  await check.row('P-A08', async () => {
    // Never answered: unavailable. Switched off, or no such source at all: nothing is missing, so neither the line nor the details complain (js/flight.js:86-91).
    const down = skySources(traffic, () => [row])
    down.listing.fail = new Error('the page is down')
    const failing = await open(await serve(check, { sources: down.sources }))
    await detailsOf(failing.page, DAL)
    await until(failing.page, 'down', () => lines(failing.page), unused, 5000)
    assert.equal((await fields(failing.page))['schedule'], 'Flight schedule unavailable')
    check.sample()
    down.listing.fail = undefined
    await until(failing.page, 'it answers', () => lines(failing.page), used, 7 * MIN)
    check.sample()
    await failing.page.context().close()
    for (const how of ['off', 'none'] as const) {
      const quiet = skySources(traffic, () => [row])
      const { page } = await open(await serve(check, how === 'off' ? { sources: quiet.sources, settings: { sources: { [LISTING]: { enabled: false } } } } : { sources: quiet.sources.filter(({ id }) => id !== LISTING) }))
      const it = await detailsOf(page, DAL)
      assert.deepEqual([it['schedule'], it['gate']], [undefined, undefined], how)
      assert.deepEqual(await lines(page), { ...unused, note: false }, how)
      check.sample()
      await page.context().close()
    }
  })
})
