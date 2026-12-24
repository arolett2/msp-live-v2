// API-5 on the page: simulated traffic says so, always. (Replays and cameras have badges of their own, at steps 6 and 7.)
import assert from 'node:assert/strict'
import type { TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource, testPack } from '../harness/index.ts'
import { START, advance, isReady, noErrors, openAt, openViewer, post, press, readings } from '../fixtures/frame-page.ts'

/** Really to be seen: in the window, not transparent, and with nothing in front of it. */
const chip = (page: Page) => page.evaluate(() => {
  const el = document.getElementById('simChip')
  if (!el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return undefined
  const { left, top, right, bottom } = el.getBoundingClientRect(), x = (left + right) / 2, y = (top + bottom) / 2
  let opacity = 1
  for (let at: Element | null = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)
  const events = el.style.pointerEvents
  el.style.pointerEvents = 'auto'      // a chip that lets clicks through is still on top
  const top_ = document.elementFromPoint(x, y)
  el.style.pointerEvents = events
  return {
    text: el.innerText.replace(/\s+/g, ' ').trim(), seen: opacity > 0.9 && right - left > 60 && bottom - top > 10,
    inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight, onTop: top_ !== null && (el.contains(top_) || top_ === el),
    controls: el.querySelectorAll('button, a, input, [role=button], [tabindex]').length + (el.matches('button, a, [role=button]') ? 1 : 0),
  }
})
const SHOWN = { text: 'SIMULATED TRAFFIC', seen: true, inside: true, onTop: true, controls: 0 }

acceptance('API-5', 'simulated traffic has a badge that cannot be dismissed', { browser: true, step: 5, samples: 11 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'rush', settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page, server, browser } = opened
  const still = async (what: string): Promise<void> => { await advance(page, 700); assert.deepEqual(await chip(page), SHOWN, what); check.sample() }
  await check.row('P-E18', async () => {
    await advance(page, 6_000, { frameMs: 100 })
    await still('to begin with')
    for (const { status, level } of await readings(page, 5_000, 500)) {
      assert.equal(level, 'live')
      assert.match(status, /^Simulated · updated \d+\.\ds ago( · .+)?$/); check.sample()
    }
    const box = (await page.locator('#simChip').boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.click(box.x + box.width - 5, box.y + box.height / 2) // where a cross would be
    await still('after a click')
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    await still('after Escape')
    await press(page, '#hideHud')
    assert.ok(await page.evaluate(() => document.body.classList.contains('hud-hidden')), 'the controls are hidden')
    await still('with the controls hidden')
    await press(page, '#hudToggle')
    await still('with the controls back')
    const row = page.locator('#acList .row').first()
    await row.click()
    await still('with an aircraft selected')
    await page.reload()
    await isReady(page)
    await advance(page, 3_000, { frameMs: 100 })
    await still('after a reload')
    await post(page, '/api/v1/dev/scenario', { scenario: 'empty' })
    await advance(page, 3_000, { frameMs: 100 })
    await still('without any aircraft')
  })
  await noErrors(opened)
  for (const [width, height] of [[900, 650], [640, 400]] as const) {
    const small = await openAt(browser, server, { width, height })
    await advance(small.page, 3_000, { frameMs: 100 })
    assert.deepEqual(await chip(small.page), SHOWN, `in a window of ${width} by ${height}`); check.sample()
    await noErrors(small)
    await small.page.close()
  }
})

acceptance('API-5', 'live traffic has no such badge', { browser: true, step: 5, samples: 3 }, async (check) => {
  const scenario = createScenario('rush', 7, testPack('kmsp'), { startMs: START }) // the same traffic, from a source that does not say it is simulated
  const opened = await openViewer(check, { sources: [scenarioSource(scenario)], settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page } = opened
  await check.row('P-E18', async () => {
    assert.equal(await chip(page), undefined, 'before the first traffic'); check.sample()
    const [last] = await readings(page, 6_000, 6_000, { frameMs: 100 })
    assert.match(last!.status, /^Live · updated /); check.sample()
    assert.ok(await page.evaluate(() => (viewerTest as TestSurface).ids().length) > 50)
    assert.equal(await chip(page), undefined, 'with traffic'); check.sample()
  })
  await noErrors(opened)
})
