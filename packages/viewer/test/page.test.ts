// The page in a real browser, on a server of its own: that it opens, keeps time with the server, and asks nobody else.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AirportReply, ExternalLink } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import type { Browser } from 'playwright'
import { launchBrowser, openPage, startServer } from '../../../tests/harness/browser.ts'
import type { TestServer } from '../../../tests/harness/browser.ts'
import { controlledSource, weatherSource } from '../../../tests/harness/sources.ts'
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

test('a normal server has no viewerTest, whatever the address says', LONG, async () => {
  browser ??= await launchBrowser()
  const { page, consoleErrors } = await openPage(browser, await serve({ devMode: false }), { width: 400, height: 300, path: '/?viewerTest=1#test' })
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(({ name }) => name.endsWith('/api/v1/visuals')), undefined, { polling: 100, timeout: 60_000 })
  await page.waitForTimeout(1500)      // the stream's first message comes at once
  assert.equal(await page.evaluate(() => typeof window.viewerTest), 'undefined')
  assert.deepEqual(consoleErrors, [])
  await page.context().close()
})

test('next to land: the heading says how soon, the list has one Tab stop and keeps the focus, and the filters count', LONG, async () => {
  browser ??= await launchBrowser()
  const { page, consoleErrors } = await openPage(browser, await serve({ heldClock: true }), { width: 1280, height: 720 })
  const pass = (ms: number): Promise<void> => page.evaluate(async (ms) => {
    const t = window.viewerTest as TestSurface
    await t.ready
    await t.clock.advance(ms, { drawEvery: 10_000 })
    await t.settled()
  }, ms)
  const seen = () => page.evaluate(() => {
    const at = (id: string) => document.getElementById(id)!, rows = [...at('landingRows').querySelectorAll('button')]
    return {
      soonest: at('landingSoonest').innerText, isOpen: at('blk-landing').checkVisibility(), ids: rows.map((row) => row.dataset['id']), times: rows.map((row) => row.innerText.split('\n').at(-1)),
      stops: rows.filter((row) => row.tabIndex === 0).length, focused: rows.indexOf(document.activeElement as HTMLButtonElement), note: at('landingNote').hidden ? '' : at('landingNote').innerText,
    }
  })
  await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
  await pass(8000)
  await page.evaluate(() => { document.getElementById('helpOk')?.click() })
  const closed = await seen()
  assert.deepEqual([closed.isOpen, closed.soonest], [false, '<1 min'])
  await page.focus('#rail [data-open="landing"]')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  const open = await seen()
  assert.ok(open.ids.length > 2 && open.times.every((time) => /^(<|~\d*)\d min$/.test(time!)), `rows with times: ${JSON.stringify(open)}`)
  assert.deepEqual([open.isOpen, open.stops, open.focused, open.note], [true, 1, 0, ''])

  await pass(65_000)
  const later = await seen()
  assert.ok(!later.ids.includes(open.ids[0]), 'the first one has landed')
  assert.deepEqual([later.stops, later.focused], [1, 0], 'and the row in its place has the focus')

  await page.evaluate(() => { document.getElementById('f-arr')!.click() })
  await pass(1100)
  const filtered = await seen()
  assert.deepEqual([filtered.ids, filtered.soonest, filtered.note], [[], '', 'Filtered out in Show.'])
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

test('a radio link: both pages say what to do about silence, and a browser that allows no small window gets a tab', LONG, async () => {
  browser ??= await launchBrowser()
  const links: ExternalLink[] = [
    { id: 'tower', label: 'Tower', kind: 'audio', url: 'https://audio.example/tower', opensIn: 'popup' },
    { id: 'all', label: 'Every channel', kind: 'page', url: 'https://audio.example/all', opensIn: 'tab' },
  ]
  const url = await serve({ heldClock: true, sources: [controlledSource(() => ({ links }), { id: 'sample-links', provides: ['links'], intervalMs: 60_000 }).source] })
  const wanted = /Press Play there, and check that it shows KMSP\. Still silent\? .*"Every channel" has the current ones\.$/
  for (const [path, id] of [['/ground.html', 'radioNote'], ['/', 'linkPopupNote']] as const) {
    const { page, consoleErrors } = await openPage(browser, url, { width: 1280, height: 720, path })
    await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { polling: 50, timeout: 60_000 })
    await page.evaluate(async () => {
      const t = window.viewerTest as TestSurface
      await t.ready
      await t.clock.advance(6000, { drawEvery: 1000 })
    })
    if (path === '/') await page.click('#rail [data-open="links"]')
    assert.match(await page.locator(`#${id}`).innerText(), wanted, path)
    if (path === '/') {
      const opened = await page.evaluate(() => [true, false].map((allowed) => {
        let followed = false
        window.open = () => allowed ? window : null
        window.addEventListener('click', (event) => { followed = !event.defaultPrevented; event.preventDefault() }, { once: true })
        document.querySelector<HTMLElement>('#linkRows [data-link="tower"]')!.click()
        return followed
      }))
      assert.deepEqual(opened, [false, true], 'the link itself is followed only without a window')
    }
    assert.deepEqual(consoleErrors, [])
    await page.context().close()
  }
})

test('a wheel that ends the Tour and turns on before the next frame does not zoom the view of the followed aircraft', LONG, async () => {
  browser ??= await launchBrowser()
  const { page } = await openPage(browser, await serve({ heldClock: true }), { width: 1000, height: 600 })
  await page.waitForFunction(() => window.viewerTest?.ready.then(() => true), undefined, { polling: 50, timeout: 60_000 })
  const pass = (ms: number): Promise<void> => page.evaluate((ms) => (window.viewerTest as TestSurface).clock.advance(ms, { drawEvery: 1000 }), ms)
  const away = (): Promise<number | undefined> => page.evaluate(() => {
    const t = window.viewerTest as TestSurface, { following } = t.camera()
    return following && t.aircraft(following)?.distanceM
  })
  await pass(8000)
  await page.evaluate(() => { document.getElementById('helpOk')?.click(); document.querySelector<HTMLElement>('#acList .row')!.click() })
  await page.evaluate(() => { document.getElementById('btnFollow')!.click() })
  await pass(3000)
  const before = await away()
  await page.keyboard.press('t')
  await page.waitForFunction(() => document.body.classList.contains('film'), undefined, { polling: 50, timeout: 10_000 })
  await pass(1000)
  await page.mouse.move(500, 300)
  await page.mouse.wheel(0, 240)
  await page.waitForTimeout(300)       // long enough for another turn, and no frame is drawn yet, as on a busy computer
  await page.mouse.wheel(0, 240)
  await pass(2000)
  const after = await away()
  assert.ok(Math.abs(after! - before!) < 1, `${after} m from the aircraft, and ${before} m before the Tour`)
  await page.context().close()
})

test('a picture that could not start, or has stopped, is said in plain words over everything', LONG, async () => {
  browser ??= await launchBrowser()
  const { page } = await openPage(browser, await serve({ heldClock: true }), { width: 400, height: 300 }), notice = page.locator('#drawing')
  const ready = (): Promise<unknown> => page.waitForFunction(() => window.viewerTest?.ready.then(() => true), undefined, { polling: 50, timeout: 60_000 })
  const errors = (): Promise<string[]> => page.evaluate(() => (window.viewerTest as TestSurface).counters().errors)
  await ready()
  assert.equal(await notice.isVisible(), false)

  // The graphics processor was reset. The time is held, so nothing is drawn that would fail.
  const loseIt = (): Promise<void> => page.evaluate(() => document.querySelector<HTMLCanvasElement>('#scene canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext())
  await page.keyboard.press('t')       // any click ends the Tour and does nothing else, but not one on the notice
  await page.waitForFunction(() => document.body.classList.contains('film'), undefined, { polling: 50, timeout: 10_000 })
  await loseIt()
  await notice.waitFor({ timeout: 5000 })
  assert.match(await notice.innerText(), /^The 3D picture has stopped/)
  assert.equal((await errors()).length, 1)
  await page.evaluate(() => { document.body.classList.add('hud-hidden'); Object.assign(window, { before: true }) })
  await page.click('#drawingReload', { timeout: 5000 })
  await page.waitForFunction(() => !('before' in window), undefined, { polling: 50, timeout: 10_000 })

  // A fault in the middle of drawing.
  await ready()
  assert.equal(await notice.isVisible(), false)
  await page.evaluate(async () => {
    WebGL2RenderingContext.prototype.drawElements = () => { throw new Error('made for this test') }
    await (window.viewerTest as TestSurface).clock.advance(100).catch(() => {})
  })
  await notice.waitFor({ timeout: 5000 })
  assert.match(await notice.innerText(), /^The 3D picture has stopped/)
  assert.deepEqual(await errors(), ['drawing: Error: made for this test'])

  // The same fault in the first frame, as when the graphics card's own compiler refuses Cesium's programs. The list still works.
  await page.addInitScript(() => { WebGL2RenderingContext.prototype.drawElements = () => { throw new Error('made for this test') } })
  await page.reload()
  await notice.waitFor({ timeout: 30_000 })
  assert.match(await notice.innerText(), /^The 3D picture could not start/)
  assert.equal(await page.isVisible('#chrome'), true)

  // No WebGL at all: only the notice is left, with a way to the map that does not need it.
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null })
  await page.reload()
  await notice.waitFor({ timeout: 30_000 })
  assert.match(await notice.innerText(), /^The 3D picture could not start/)
  assert.deepEqual([await page.isVisible('#chrome'), await page.locator('.cesium-widget-errorPanel').count()], [false, 0])
  await page.click('#drawing a')
  await page.waitForURL('**/ground.html')
  await page.context().close()
})
