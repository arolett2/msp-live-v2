// VIEW-9: links, the remembered view, the first-run card and blocked storage. Old js/ui/deeplink.js, js/ui/help.js and
// js/night.js; C-10 for a link that finds nothing.
import assert from 'node:assert/strict'
import type { Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import {
  A1, A2, D2, G1, LIST, P2, advance, at, attribute, circling, click, dismissWelcome, eventually, focused, following, holds, kmsp, litViews, metresBetween, moved, near, nearAngle, on, openGroup, openViewer, panelId,
  press, ready, rowIds, select, serve, shown, sky, skySources, startBrowser, text, until,
} from '../fixtures/page.ts'
import { move } from '../fixtures/resolving.ts'

// The address a person would copy now, without the leading '#'.
const address = (page: Page): Promise<Record<string, string>> => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.hash.slice(1))))
// Opens an address in the same browser, as from a bookmark: always a full load.
const visit = async (page: Page, url: string): Promise<void> => {
  await page.goto('about:blank')
  await page.goto(url)
  await ready(page)
}
const camera = (page: Page) => on(page, (t) => { const { lon, lat, heightM, headingDeg, pitchDeg } = t.camera(); return { lon, lat, heightM, headingDeg, pitchDeg } })
// js/camera.js initialView: 0.075 degrees south of the centre, 7,500 m up, north up, 42 degrees down.
const atStart = async (page: Page, what: string): Promise<void> => {
  const { lon, lat, heightM, headingDeg, pitchDeg } = await camera(page)
  assert.ok(metresBetween({ lon, lat }, { lon: -93.2223, lat: 44.8098 }) < 20, `${what}: over ${lon}, ${lat}`)
  near(heightM, 7500, 10, `${what}: height`)
  nearAngle(headingDeg, 0, 0.1, `${what}: heading`)
  near(pitchDeg, -42, 0.1, `${what}: pitch`)
}

acceptance('VIEW-9', 'links open a view or an aircraft, wait for it, and the address follows what is shown', { samples: 22, browser: true, timeoutMs: 230_000 }, async (check) => {
  // DAL999 comes into range only when the test says so.
  let late: (now: Ms) => PositionReport[] = () => []
  const server = await serve(check, { sources: skySources((now) => [...sky(now), ...late(now)]).sources })
  const open = await startBrowser(check)
  const { page, errors } = await open(server, { path: '/#view=rwy30L' })
  const link = (hash: string) => visit(page, `${server.url}/#${hash}`)

  await check.row('P-D09', async () => {
    // A runway view: 950 m before the threshold, 150 m up, looking along it, 9 degrees down.
    const end = kmsp().runwayEnds.find(({ name }) => name === '30L')!
    const onFinal = async (what: string) => {
      await until(page, `${what}: lit`, () => litViews(page), ['Rwy 30L'])
      await moved(page, what)
      const it = await camera(page)
      assert.ok(metresBetween(it, move(at(end.threshold), end.trueBearingDeg + 180, 950)) < 25, `${what}: over ${it.lon}, ${it.lat}`)
      near(it.heightM, 150, 5, `${what}: height`)
      nearAngle(it.headingDeg, end.trueBearingDeg, 0.3, `${what}: heading`)
      near(it.pitchDeg, -9, 0.3, `${what}: pitch`)
      check.sample()
    }
    await onFinal('#view=rwy30L')
    assert.equal(await panelId(page), undefined)
    await link('view=RWY_30-l')
    await onFinal('capitals, dashes and underscores')
    // Close-up is not opened by a link, nor is a view that does not exist.
    for (const name of ['close-up', 'rwy99']) {
      await link(`view=${name}`)
      await holds(page, `#view=${name}`, async () => [await litViews(page), await panelId(page)], [[], undefined])
      await atStart(page, `#view=${name}`)
      check.sample()
    }

    // By callsign, registration or id. Without follow=1 it flies there and does not hold on.
    const cases: [string, string, boolean][] = [['sel=dal%20101&follow=1', A1, true], ['sel=n202-wn', A2, false], [`sel=${encodeURIComponent(P2)}`, P2, false], ['sel=A0000A', G1, false]]
    for (const [hash, id, follows] of cases) {
      await link(hash)
      await until(page, `#${hash}`, async () => [await panelId(page), await following(page)], [id, follows], 5000)
      await moved(page, `#${hash}`)
      const distance = await on(page, (t, id) => t.aircraft(id as `icao:${string}`)?.distanceM ?? 0, id)
      if (follows) assert.equal(await on(page, (t) => t.camera().following), id)
      else near(distance, id === G1 ? 240 : 2000, id === G1 ? 40 : 400, `#${hash}: how near it flies`)
      check.sample()
    }

    // A view and an aircraft together: the aircraft wins the camera.
    await link('view=topdown&sel=DAL101')
    await until(page, 'both', () => panelId(page), A1, 5000)
    check.sample()

    // Not here yet: it waits, up to 60 s.
    await link('sel=DAL999&follow=1')
    await advance(page, 50_000)
    assert.deepEqual([await panelId(page), await shown(page, '#linkNotice')], [undefined, false], 'after 50 s it still waits, and says nothing')
    late = (now) => [circling(now, { aircraftId: 'icao:a00999', nm: 10, bearing: 100, altBaroFt: 8000, callsign: 'DAL999' })]
    await until(page, 'it comes after 50 s', async () => [await panelId(page), await following(page), await shown(page, '#linkNotice')], ['icao:a00999', true, false], 5000)
    late = () => []
    check.sample(2)
    // Never: a short message, which goes by itself. The link is then forgotten.
    await link('sel=TST%20404')
    await advance(page, 56_000)
    assert.equal(await shown(page, '#linkNotice'), false, 'not before the 60 s are over')
    await eventually(page, 'the message', () => text(page, '#linkNotice'), (words) => /^TST ?404 is not in range\.$/.test(words ?? ''), 6000)
    assert.equal(await attribute(page, '#linkNotice', 'role'), 'status')
    await advance(page, 6000)
    assert.ok(await shown(page, '#linkNotice'), 'it stays 8 s')
    await until(page, 'and then goes', () => shown(page, '#linkNotice'), false, 4000)
    late = (now) => [circling(now, { aircraftId: 'icao:a00404', nm: 10, bearing: 100, altBaroFt: 8000, callsign: 'TST404' })]
    await until(page, 'it comes too late', async () => (await rowIds(page)).includes('icao:a00404'), true, 6000)
    await holds(page, 'and is not selected', () => panelId(page), undefined, 1500)
    late = () => []
    check.sample(4)
  })

  // The address follows: without a new entry in the browser's history, within a second or so.
  await page.evaluate(() => localStorage.removeItem('viewer.view'))
  await link('')
  assert.deepEqual(await address(page), {})
  const entries = await page.evaluate(() => history.length)
  const says = (what: string, want: Record<string, string>) => until(page, what, () => address(page), want, 2000)
  await press(page, '2')
  await says('a view', { view: 'topdown' })
  await select(page, D2)
  await until(page, 'an aircraft', async () => (await address(page))['sel'], 'DAL404', 2000)
  await press(page, 'f')
  await until(page, 'following', async () => (await address(page))['follow'], '1', 2000)
  await press(page, 'f')
  await until<string | undefined>(page, 'not following', async () => (await address(page))['follow'], undefined, 2000)
  await select(page, G1) // it has no callsign
  await until(page, 'by id', async () => (await address(page))['sel'], G1, 2000)
  const copied = await page.evaluate(() => location.hash)
  await press(page, 'Escape')
  await until<string | undefined>(page, 'nothing selected', async () => (await address(page))['sel'], undefined, 2000)
  assert.equal(await page.evaluate(() => history.length), entries, 'no new entries in the history')
  check.sample(6)
  // What it wrote, it can read.
  await visit(page, `${server.url}/${copied}`)
  await until(page, 'a copied address', () => panelId(page), G1, 5000)
  assert.deepEqual(errors, [])
  check.sample()
})

const stored = (page: Page): Promise<string[]> => page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage), ...(document.cookie ? ['a cookie'] : [])].sort())

acceptance('VIEW-9', 'the last view and the lighting are remembered, and nothing else', { samples: 13, browser: true, timeoutMs: 170_000 }, async (check) => {
  const server = await serve(check, { sources: skySources().sources })
  const { page } = await (await startBrowser(check))(server)
  const again = () => visit(page, `${server.url}/`)
  await check.row('P-D10', async () => {
    await atStart(page, 'nothing remembered')
    assert.deepEqual(await litViews(page), [])
    await press(page, '2')
    await until(page, 'Top-down', () => litViews(page), ['Top-down'])
    await openGroup(page, 'layers')
    assert.equal(await attribute(page, '#btnNight', 'data-mode'), 'auto')
    await press(page, 'n', 'n')
    await until(page, 'night', () => attribute(page, '#btnNight', 'data-mode'), 'night')
    // Close-up selects and follows, but is never the view to come back to.
    await press(page, '5')
    await until(page, 'Close-up', async () => [await following(page), await litViews(page)], [true, []])
    assert.deepEqual(await stored(page), ['viewer.lighting', 'viewer.view', 'viewer.welcomed'])
    check.sample(4)

    await again()
    await until(page, 'the view is back', () => litViews(page), ['Top-down'])
    await moved(page, 'the view is back')
    const it = await camera(page)
    near(it.heightM, 9000, 90, 'its height')
    near(it.pitchDeg, -90, 0.5, 'its pitch')
    assert.equal(await on(page, (t) => t.snapshot().ui.lighting), 'night')
    assert.equal(await panelId(page), undefined, 'a selection is not remembered')
    assert.equal(await shown(page, '#help'), false)
    check.sample(3)
    // An address says more than the memory does.
    await visit(page, `${server.url}/#view=airport`)
    await until(page, 'the address wins', () => litViews(page), ['Airport'])
    check.sample()
    // Whatever stands there: Close-up from another version, a view of another airport, rubbish.
    for (const [view, lighting] of [['Close-up', 'auto'], ['Rwy 99', 'dusk'], ['{"a":1}', '']] as const) {
      await page.evaluate(([view, lighting]) => { localStorage.setItem('viewer.view', view); localStorage.setItem('viewer.lighting', lighting) }, [view, lighting] as const)
      await again()
      assert.deepEqual([await litViews(page), await panelId(page), await on(page, (t) => t.snapshot().ui.lighting)], [[], undefined, 'auto'], view)
      await atStart(page, `remembered: ${view}`)
      check.sample()
    }
    // Filters, sort and search are as at a first visit after a reload.
    await press(page, '1')
    await openGroup(page, 'filters')
    await click(page, '#f-arr')
    await click(page, '.list-sort button[data-sort="largest"]')
    await page.fill('#search', 'dal')
    await advance(page, 1000)
    assert.deepEqual(await stored(page), ['viewer.lighting', 'viewer.view', 'viewer.welcomed'])
    await again()
    await until(page, 'the whole list', () => rowIds(page), [...LIST])
    check.sample(2)
  })
})

acceptance('VIEW-9', 'the first-run card shows once, and Help lists every key', { samples: 12, browser: true, timeoutMs: 150_000 }, async (check) => {
  const { page, url } = await openViewer(check, { sources: skySources().sources }, { keepWelcome: true })
  await check.row('P-E16', async () => {
    await until(page, 'the card', async () => [await shown(page, '#help'), await attribute(page, '#help', 'data-mode'), await text(page, '#helpOk')], [true, 'welcome', 'Got it'])
    assert.ok(((await text(page, '#help')) ?? '').includes('Not for navigation'))
    assert.equal(await focused(page), 'BODY', 'it does not take the focus')
    check.sample(2)
    // Someone who never closed it sees it again.
    await visit(page, `${url}/`)
    await until(page, 'again', () => attribute(page, '#help', 'data-mode'), 'welcome')
    await dismissWelcome(page)
    assert.equal(await shown(page, '#help'), false)
    await visit(page, `${url}/`)
    await holds(page, 'once only', () => shown(page, '#help'), false)
    check.sample(3)

    await click(page, '#btnHelp')
    await until(page, 'Help', async () => [await shown(page, '#help'), await attribute(page, '#help', 'data-mode'), await text(page, '#helpOk'), await focused(page)], [true, 'help', 'Close', '#helpOk'])
    const help = (await text(page, '#help')) ?? '', keys = await page.evaluate(() => [...document.querySelectorAll('#help kbd')].map((k) => (k.textContent ?? '').trim()))
    for (const key of ['/', 'F', '[', ']', 'R', 'T', 'C', 'D', 'N', 'U', 'H', '?', 'Esc']) assert.ok(keys.includes(key), `Help lists ${key}: ${keys.join(' ')}`)
    assert.ok(keys.some((key) => /^1/.test(key)) && keys.some((key) => /9$/.test(key)), `Help lists 1 to 9: ${keys.join(' ')}`)
    // The mouse, and what the colours mean.
    for (const word of [/drag/i, /scroll|wheel/i, /right/i, /ctrl/i, /arriving/i, /departing/i, /on ground/i, /passing/i, /vehicles/i]) assert.match(help, word)
    check.sample(4)
    await click(page, '#helpOk')
    await until(page, 'closed', async () => [await shown(page, '#help'), await focused(page), await attribute(page, '#btnHelp', 'aria-expanded')], [false, '#btnHelp', 'false'])
    // From the card to the help, and back to nothing: the same card.
    await page.evaluate(() => localStorage.clear())
    await visit(page, `${url}/`)
    await until(page, 'a new browser', () => attribute(page, '#help', 'data-mode'), 'welcome')
    await press(page, 'Escape')
    await until(page, 'Esc closes it too', () => shown(page, '#help'), false)
    await visit(page, `${url}/`)
    await holds(page, 'and that counts as seen', () => shown(page, '#help'), false)
    check.sample(3)
  })
})

acceptance('VIEW-9', 'with storage blocked, or full, everything else works', { samples: 8, browser: true, timeoutMs: 150_000 }, async (check) => {
  const server = await serve(check, { sources: skySources().sources })
  const open = await startBrowser(check)
  for (const how of ['blocked', 'full'] as const) {
    const { page, errors, consoleErrors } = await open(server)
    await page.addInitScript((how) => {
      const refuse = (name: string) => () => { throw new DOMException(how, name) }
      if (how === 'full') Storage.prototype.setItem = refuse('QuotaExceededError')
      else for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get: refuse('SecurityError') })
    }, how)
    if (how === 'full') await page.evaluate(() => localStorage.clear())
    await visit(page, `${server.url}/`)
    await dismissWelcome(page)
    await until(page, `${how}: the card closes`, async () => [await shown(page, '#help'), await rowIds(page)], [false, [...LIST]])
    await press(page, '1', 'n')
    await until(page, `${how}: views and lighting`, async () => [await litViews(page), await on(page, (t) => t.snapshot().ui.lighting)], [['Airport'], 'day'])
    await select(page, A1)
    await until(page, `${how}: the address still follows`, async () => (await address(page))['sel'], 'DAL101')
    assert.deepEqual([errors, consoleErrors, await on(page, (t) => t.counters().errors)], [[], [], []], how)
    check.sample(4)
    await page.context().close()
  }
})
