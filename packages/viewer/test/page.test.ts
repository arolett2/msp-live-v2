// The page in a real browser, on a server of its own: that it opens, keeps time with the server, and asks nobody else.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AirportReply } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import type { Browser } from 'playwright'
import { launchBrowser, openPage, startServer } from '../../../tests/harness/browser.ts'
import type { TestServer } from '../../../tests/harness/browser.ts'
import { controlledSource, report, weatherSource } from '../../../tests/harness/sources.ts'
import { gustyFront } from '../../../spec/contracts.examples.ts'

const LONG = { timeout: 120_000 }      // it draws in software, on a computer that may be busy
let browser: Browser | undefined
const servers: TestServer[] = []
after(async () => { await browser?.close(); await Promise.all(servers.map((server) => server.close())) })
const serve = async (options: Parameters<typeof startServer>[0]): Promise<string> => { const server = await startServer(options); servers.push(server); return server.url }

test('a page on a held server starts held, moves in step with it, and glides or jumps after a hidden tab', LONG, async () => {
  browser ??= await launchBrowser()
  const { page, consoleErrors, tiles, blocked } = await openPage(browser, await serve({ heldClock: true }), {
    width: 400, height: 300, deviceScaleFactor: 2,
    replies: {
      '/api/v1/airport': (body) => { const reply = body as AirportReply; return { ...reply, pack: { ...reply.pack, appName: 'Changed' } } },
      '/api/v1/stream': (body) => ({ ...body as object, scenario: 'changed' }),
    },
  })
  await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
  const seen = await page.evaluate(async () => {
    const t = window.viewerTest as TestSurface
    await t.ready
    const start = t.clock.now, held = t.clock.held
    t.frames.record([])
    await t.clock.advance(1000, { drawEvery: 1000 })
    const samples = t.frames.stop(), first = t.connection(), opened = t.counters().streamOpens
    await t.settled()
    t.setHidden(true)
    await t.clock.advance(6000, { frameMs: 100, drawEvery: 1000 })
    const hidden = t.connection().state
    t.setHidden(false)
    await t.settled()
    t.setCamera({ heightM: 900, pitchDeg: -90 })
    await t.clock.advance(50)
    const { lat, lon, pictureCentre } = t.camera(), { x, y, width, height } = t.freeArea(), below = t.groundAt(pictureCentre)!
    return {
      start, held, frames: samples.length, passed: t.clock.now - start, seq: first.seq, hidden, state: t.connection().state, opened, opens: t.counters().streamOpens,
      errors: t.counters().errors, ids: t.ids().length, off: Math.hypot(below[0] - lon, below[1] - lat), back: t.project(below), middle: pictureCentre, aside: Math.hypot(x + width / 2 - pictureCentre.x, y + height / 2 - pictureCentre.y), ratio: devicePixelRatio,
    }
  })
  assert.deepEqual([seen.start, seen.held, seen.frames, seen.passed], [Date.parse('2026-01-15T18:00:00Z'), true, 60, 7050])
  assert.equal(seen.ratio, 2)
  assert.ok(seen.seq! >= 1 && seen.ids > 5, `${seen.seq} messages, ${seen.ids} aircraft`)
  assert.deepEqual([seen.hidden, seen.state, seen.opened, seen.opens], ['paused', 'open', 1, 2])
  assert.ok(seen.off < 1e-6 && Math.hypot(seen.back!.x - seen.middle.x, seen.back!.y - seen.middle.y) < 0.1 && seen.aside < 1, `straight down is the middle of the free area: ${JSON.stringify(seen)}`)
  assert.deepEqual([seen.errors, consoleErrors, blocked], [[], [], []])
  assert.ok(tiles.length > 0, 'the map was asked for, and answered here')
  await page.evaluate(() => fetch('https://example.com/').catch(() => {}))
  assert.equal(blocked.length + consoleErrors.length > 0, true, 'an address outside is noticed')
  await page.context().close()
})

test('a selected aircraft shows where it was before the page was opened', LONG, async () => {
  browser ??= await launchBrowser()
  const url = await serve({ heldClock: true })
  const open = async () => {
    const { page } = await openPage(browser!, url, { width: 400, height: 300 })
    await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
    await page.evaluate(() => (window.viewerTest as TestSurface).ready)
    return page
  }
  const first = await open()
  await first.evaluate(() => (window.viewerTest as TestSurface).clock.advance(40_000, { drawEvery: 1e6 }))
  await first.context().close()
  const later = await open(), age = await later.evaluate(async () => {
    const t = window.viewerTest as TestSurface
    await t.clock.advance(2000)
    const row = document.querySelector<HTMLButtonElement>('#acList .row[data-role="departing"]')!, id = row.dataset['id'] as `icao:${string}`
    const before = t.aircraft(id)!.trail?.oldestMs ?? 0
    row.click()
    await t.clock.advance(3000)
    return { before, after: t.aircraft(id)!.trail?.oldestMs ?? 0 }
  })
  assert.ok(age.before < 5000 && age.after > 30_000, JSON.stringify(age))
  await later.context().close()
})

test('a normal server has no viewerTest, whatever the address says', LONG, async () => {
  browser ??= await launchBrowser()
  const { page, consoleErrors } = await openPage(browser, await serve({ devMode: false }), { width: 400, height: 300, path: '/?viewerTest=1#test' })
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(({ name }) => name.endsWith('/api/v1/visuals')), undefined, { polling: 100, timeout: 60_000 })
  await page.waitForTimeout(1500)      // the stream's first message comes at once
  assert.equal(await page.evaluate(() => typeof window.viewerTest), 'undefined')
  assert.deepEqual(consoleErrors, [])
  await page.context().close()
})

test('next to land in the list: only who is lined up, soonest first, with runway and minutes', LONG, async () => {
  browser ??= await launchBrowser()
  const { page, consoleErrors } = await openPage(browser, await serve({ heldClock: true }), { width: 900, height: 780 })
  const pass = (ms: number): Promise<void> => page.evaluate(async (ms) => {
    const t = window.viewerTest as TestSurface
    await t.ready
    await t.clock.advance(ms, { drawEvery: 10_000 })
    await t.settled()
  }, ms)
  const press = (selector: string): Promise<void> => page.evaluate((selector) => { document.querySelector<HTMLElement>(selector)!.click() }, selector)
  const seen = () => page.evaluate(() => ({
    rows: [...document.querySelectorAll<HTMLElement>('#acList .row')].map((row) => ({ id: row.dataset['id'], runway: row.querySelector('.t')!.textContent, minutes: row.querySelector('.h')!.textContent!, title: row.title })),
    cut: [...document.querySelectorAll('.list-sort button')].some((button) => button.scrollWidth > button.clientWidth), message: document.getElementById('listMsg')!.innerText,
  }))
  await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
  await pass(8000)
  await press('#helpOk')
  await press('[data-sort="landing"]')
  await pass(500)
  const first = await seen(), minutes = first.rows.map(({ minutes }) => minutes.startsWith('<') ? 0 : Number(minutes.slice(1, -4)))
  assert.ok(first.rows.length > 3 && first.rows.every(({ runway, minutes }) => /^30[LR]$/.test(runway!) && /^(<|~\d*)\d min$/.test(minutes)), JSON.stringify(first))
  assert.deepEqual([minutes, first.cut], [minutes.toSorted((a, b) => a - b), false])
  assert.match(first.rows[0]!.title, /, runway 30[LR], less than a minute, .* The time is an estimate from its distance and speed$/)

  await pass(65_000)
  assert.ok(!(await seen()).rows.some(({ id }) => id === first.rows[0]!.id), 'the first one has landed')
  await press('#f-arr')
  await pass(1100)
  const filtered = await seen()
  assert.deepEqual([filtered.rows, filtered.message], [[], 'No arrival that Show lets through is lined up with a runway – Show all'])
  assert.deepEqual(consoleErrors, [])
  await page.context().close()
})

test('an emergency code: first in the list, whatever the filters say, in words in the details, and said once', LONG, async () => {
  browser ??= await launchBrowser()
  const squawks = ['1200', '7700', '7600'], position = { lon: -93.3, altBaroFt: 5000, groundSpeedKt: 0 }
  const feed = controlledSource((now) => ({ positions: squawks.map((squawk, i) => report({ ...position, lat: 44.9 + i / 10, aircraftId: `icao:a0000${i}`, observedAt: now - 300, callsign: `DAL${i}`, squawk })) }), { id: 'sample-feed' })
  const { page, consoleErrors } = await openPage(browser, await serve({ heldClock: true, sources: [feed.source] }), { width: 900, height: 780 })
  const pass = (ms: number): Promise<void> => page.evaluate(async (ms) => {
    const t = window.viewerTest as TestSurface
    await t.ready
    await t.clock.advance(ms, { drawEvery: 10_000 })
    await t.settled()
  }, ms)
  const press = (selector: string): Promise<void> => page.evaluate((selector) => { document.querySelector<HTMLElement>(selector)!.click() }, selector)
  const seen = () => page.evaluate(() => ({
    rows: [...document.querySelectorAll<HTMLElement>('#acList .row')].map((row) => [...row.querySelectorAll('.n, .t')].map((part) => part.textContent!).join(' ').trim()),
    cut: [...document.querySelectorAll('#acList .t')].some((part) => part.scrollWidth > part.clientWidth), said: document.getElementById('announce')!.textContent, badge: document.getElementById('pBadge')!.innerText,
  }))
  await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
  await pass(6000)
  await press('#helpOk')
  assert.deepEqual((await seen()).rows, ['→ DAL0', '→ DAL1', '→ DAL2'], 'not yet: it may only have been dialled in passing')
  await press('#f-air')
  await pass(9000)
  assert.deepEqual(await seen(), { rows: ['⚠ DAL1 7700', '⚠ DAL2 7600'], cut: false, said: 'DAL1 sends squawk 7700, emergency. DAL2 sends squawk 7600, radio failure.', badge: '' })
  await press('#acList .row')
  await pass(4000)
  const { badge, said } = await seen()
  assert.equal(badge.toLowerCase(), 'squawk 7700, emergency')
  assert.match(said!, /^Selected DAL1, .*squawk 7700/, 'not said again')
  assert.deepEqual(consoleErrors, [])
  await page.context().close()
})

test('the wind in the top bar: its arrow turns with the map, and the whole report opens with the focus on it', LONG, async () => {
  browser ??= await launchBrowser()
  const observedAt = Date.parse('2026-01-15T17:50:00Z')
  let report = { ...gustyFront, observedAt }
  const { page, consoleErrors } = await openPage(browser, await serve({ heldClock: true, sources: [weatherSource(() => report).source] }), { width: 1280, height: 720 })
  const pass = (ms: number): Promise<void> => page.evaluate(async (ms) => {
    const t = window.viewerTest as TestSurface
    await t.ready
    await t.clock.advance(ms, { drawEvery: 1000 })
    await t.settled()
  }, ms)
  const seen = () => page.evaluate(() => {
    const t = window.viewerTest as TestSurface, at = (id: string) => document.getElementById(id)!, button = at('btnWeather'), pop = at('pop')
    const turned = Number(/rotate\((\S+)/.exec(at('windArrow').getAttribute('transform') ?? '')?.[1])
    return {
      isShown: button.checkVisibility(), text: button.innerText, name: button.ariaLabel, title: button.title, off: ((turned + t.camera().headingDeg) % 360 + 360) % 360,
      pop: pop.hidden ? undefined : { name: pop.ariaLabel, hasFocus: pop.contains(document.activeElement), left: pop.getBoundingClientRect().left - button.getBoundingClientRect().left, lines: [...pop.querySelectorAll<HTMLElement>('[data-weather]')].map((line) => line.dataset['weather']) },
    }
  })
  await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
  await pass(8000)
  await page.evaluate(() => { (window.viewerTest as TestSurface).setCamera({ headingDeg: 75 }) })
  await pass(100)
  const first = await seen()
  assert.deepEqual([first.isShown, first.text, first.name], [true, '18 kt, gusts 29 kt', 'Weather: 310° 18 kt, gusts 29 kt'])
  assert.match(first.title, /^Weather at MSP · reported · Sample weather · 10 min ago$/)
  assert.ok(Math.abs(first.off - 130) < 0.2, `it blows to 130°: ${first.off}`)

  await page.evaluate(() => { document.getElementById('helpOk')?.click() })
  await page.focus('#btnWeather')
  await page.keyboard.press('Enter')
  const { pop } = await seen()
  assert.ok(Math.abs(pop!.left) < 1, `below its button: ${pop!.left}`)
  assert.deepEqual([pop!.name, pop!.hasFocus, pop!.lines], ['Weather at MSP', true, ['wind', 'visibility', 'clouds', 'pressure']])

  report = { observedAt: observedAt + 60_000, qnhHpa: 1010, wind: { fromDeg: 'variable', speedKt: 4 } } as typeof report
  await pass(70_000)
  const later = await seen()
  assert.deepEqual([later.text, later.pop?.name, later.pop?.lines], ['Variable 4 kt', 'Weather at MSP', ['wind', 'pressure']])
  assert.deepEqual(consoleErrors, [])
  await page.context().close()
})
