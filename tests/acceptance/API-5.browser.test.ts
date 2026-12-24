// API-5 on the page: simulated traffic says so, always. (Replays and cameras have badges of their own, at steps 6 and 7.)
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Movement } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { START, advance, isReady, noErrors, openAt, openViewer, post, press as clickOn, readings } from '../fixtures/frame-page.ts'
import { attribute, click, doing, eventually, on, openGroup, press, serve, shown, startBrowser, text, until } from '../fixtures/page.ts'
import { bar, live, replaying } from '../fixtures/replaying.ts'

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
    await clickOn(page, '#hideHud')
    assert.ok(await page.evaluate(() => document.body.classList.contains('hud-hidden')), 'the controls are hidden')
    await still('with the controls hidden')
    await clickOn(page, '#hudToggle')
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

// Arrival and departure are opened by the cameras (step 7, CAM-1 and CAM-4); here the page asks for them as those do.
acceptance('API-5', 'a simulated replay over live traffic: always marked, live and disk untouched', { browser: true, samples: 22, step: 6, timeoutMs: 200_000 }, async (check) => {
  const { page, url, errors, blocked, historyDir } = await openOverLive(check)
  const badge = async (): Promise<[string | undefined, boolean, boolean]> => [await text(page, '#replayBadge'), !['false', undefined].includes(await attribute(page, '#replayBadge', 'data-simulated')), await shown(page, '#replayBadge')]
  const marked = async (what: string, ending: string): Promise<void> => {
    await eventually(page, what, badge, ([words, simulated, seen]) => simulated && seen && /^SIMULATED REPLAY · \d\d:\d\d/.test(words ?? '') && (words ?? '').endsWith(ending)); check.sample()
  }
  const disk = (): Record<string, string> => Object.fromEntries(readdirSync(historyDir).sort().filter((name) => name !== 'engine-state.json').map((name) => [name, readFileSync(join(historyDir, name)).toString('base64')]))
  const before = disk(), traffic = await on(page, (t) => [...t.ids()].sort())
  await check.row('P-G18', async () => {
    for (const [name, lengthMs, everyMs, arrivals, departures] of [['arrival', 330_000, 1000, 1, 0], ['departure', 150_000, 1000, 0, 1], ['rush', 3_600_000, 5000, undefined, undefined]] as const) {
      const got = await page.evaluate(async (name) => {
        const read = async (path: string) => (await fetch(path)).json()
        const index = await read(`/api/v1/history/index?simulation=${name}`), { flights } = await read(`/api/v1/history/flights?simulation=${name}`)
        const end = Math.min(index.to, index.from + 1_800_000), part = await read(`/api/v1/history?from=${index.from}&to=${end}&simulation=${name}`)
        return { mode: [index.mode, part.mode], length: index.to - index.from, frames: index.frames, made: index.simulatedFrames, marks: part.frames.map((f: { simulated: boolean }) => f.simulated) as boolean[], times: part.frames.map((f: { t: number }) => f.t) as number[], flights: flights.map((m: Movement) => [m.direction, m.simulated]) as [string, boolean][] }
      }, name)
      assert.deepEqual([got.mode, got.length], [['simulated', 'simulated'], lengthMs], name)
      assert.ok(got.marks.length > 100 && got.marks.every((mark) => mark) && got.made === got.frames, `${name}: every picture is marked`)
      assert.ok(got.times.every((t, i) => i === 0 || t - got.times[i - 1]! === everyMs), `${name}: one each ${everyMs} ms`)
      assert.ok(got.flights.length > 0 && got.flights.every(([, simulated]) => simulated), `${name}: every flight is marked`)
      if (arrivals !== undefined) assert.deepEqual([got.flights.filter(([d]) => d === 'arrival').length, got.flights.filter(([d]) => d === 'departure').length], [arrivals, departures], name)
      check.sample(2)
    }
    await openGroup(page, 'demos')
    await click(page, '#btnReplay')
    await until(page, 'nothing is recorded', () => shown(page, '#blk-offer button[data-offer="simulated-rush"]'), true, 5000)
    assert.equal(await shown(page, '#simChip'), false, 'live traffic is not simulated')
    await click(page, '#blk-offer button[data-offer="simulated-rush"]')
    const it = await replaying(page, 'the rush')
    assert.deepEqual([it.to - it.from, it.rate], [3_600_000, 10]); check.sample()
    await marked('at once', ' · 10x')
    assert.equal(await shown(page, '#simChip'), false, 'one badge, not two'); check.sample()
    await click(page, '#tlRates button[data-rate="60"]'); await marked('faster', ' · 60x')
    await click(page, '#tlPlay'); await marked('paused', ' · paused')
    await doing('focus the timeline', page.focus('#tlHist'))
    await press(page, 'PageUp'); await replaying(page, 'after a seek'); await marked('after a seek', ' · paused')
    await click(page, '#hideHud')
    await until(page, 'hidden', () => page.evaluate(() => document.body.classList.contains('hud-hidden')), true); await marked('without the controls', ' · paused')
    await click(page, '#hudToggle')
    await doing('click the badge', page.locator('#replayBadge').click({ force: true })); await marked('a click does not take it away', ' · paused')
    assert.ok((await flights(page)).every((id) => !traffic.some((it) => it === id)), 'no live aircraft among them'); check.sample()
    await doing('focus the timeline', page.focus('#tlHist'))
    for (let i = 0; i < 7; i++) { await press(page, 'PageDown'); await replaying(page, 'later') }
    await click(page, '#tlPlay')
    await eventually(page, 'to its end', () => bar(page), (now) => now?.at === it.to && !now.playing, 40_000); await marked('at the end', ' · end of recording')
  })
  await click(page, '#tlLive')
  await until(page, 'live, as it was', async () => [await shown(page, '#replayBadge'), await shown(page, '#simChip'), (await flights(page)).sort()], [false, false, traffic])
  assert.match((await text(page, '#statusText')) ?? '', /^Live · /); check.sample(2)
  assert.deepEqual(disk(), before, 'nothing made up is on the disk'); assert.equal(await on(page, (t) => t.counters().streamOpens), 1); check.sample(2)
  const saved = await page.evaluate(async () => (await (await fetch('/api/v1/history/index')).json()) as { frames: number })
  assert.equal(saved.frames, 0); assert.deepEqual([errors, blocked, url.startsWith('http://')], [[], [], true]); check.sample(2)
})
const flights = (page: Page): Promise<string[]> => on(page, (t) => [...t.ids()])
const openOverLive = async (check: Check) => {
  const server = await serve(check, { sources: [live().source] })
  return { ...await (await startBrowser(check))(server), historyDir: server.historyDir }
}
