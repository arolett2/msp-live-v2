// ENG-2 on the page: the badge for a go-around. The scenario knows the truth; the page has 15 s to follow it.
import assert from 'node:assert/strict'
import type { FlightDetail, FlightsReply, Ms } from '@msp-live/model'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource, testPack } from '../harness/index.ts'
import { SECOND, START, act, advance, get, noErrors, openViewer, readings, skip } from '../fixtures/frame-page.ts'

acceptance('ENG-2', 'the details panel says "Go-around" while, and only while, there is one', { browser: true, step: 5, samples: 100, timeoutMs: 170_000 }, async (check) => {
  const pack = testPack('kmsp'), truth = createScenario('go-around', 7, pack, { startMs: START })
  const opened = await openViewer(check, { sources: [scenarioSource(createScenario('go-around', 7, pack, { startMs: START }), { idleIntervalMs: 2000 })], settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page } = opened
  await advance(page, 8_000, { frameMs: 100 })
  const [only] = truth.truths(START)
  assert.ok(only, 'the scenario has an aircraft')
  await act('choose the aircraft in the list', page.locator(`#acList .row[data-id="${only.aircraftId}"]`).click())
  await advance(page, 300)
  assert.equal(await page.locator('#panel').getAttribute('data-id'), only.aircraftId)
  // As written: the style may show it in capitals.
  const badge = async (): Promise<string | undefined> => {
    const el = page.locator('#pBadge')
    return await el.count() && await el.isVisible() ? (await el.textContent())?.trim() : undefined
  }
  await check.row('P-B03', async () => {
    let shown = 0, not = 0
    // It ends 791 s after the start; the last look is before that, after the landing at 704 s.
    for (let s = 10; s < 760; s += 5) {
      const now = START + s * SECOND, { serverNow } = await get<FlightsReply>(opened.server, '/api/v1/flights')
      await skip(page, now - serverNow)
      const fact = truth.truths(now).find(({ aircraftId }) => aircraftId === only.aircraftId)?.goAround
      assert.ok(fact, 'the scenario still has its aircraft')
      if (now - fact.since <= 15_000 && fact.was !== undefined && fact.was !== fact.value) continue
      const is = fact.value
      assert.equal(await badge(), is ? 'Go-around' : undefined, `${s} s after the start; it ${is ? 'is going' : 'is not going'} around`)
      if (is) shown++; else not++
      check.sample()
    }
    assert.ok(shown >= 60 && not >= 25, `the badge was looked for ${shown} times, and its absence ${not} times`)
  })
  const { flight } = await get<FlightDetail>(opened.server, `/api/v1/flights/${encodeURIComponent(only.aircraftId)}`)
  assert.equal(flight.goAround, false, 'it has landed after all')
  assert.ok((await readings(page, 500, 500))[0]!.ids.includes(only.aircraftId))
  await noErrors(opened)
})
