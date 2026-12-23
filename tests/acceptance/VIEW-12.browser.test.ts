// VIEW-12: the page by keyboard and by screen reader. From the old scripts/qa-ux.cjs (keyboard), js/ui/roving.js,
// js/main.js:120-134, js/ui/{help,toolbar,typepicker}.js and js/ui/panel.js:19-35.
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import {
  A1, A2, D1, G1, G2, LIST, P1, advance, attribute, click, doing, eventually, fill, focus, focused, holds, on, openGroup, openViewer, press, recording, row, rowIds, select, shown, sky, skySources, tabStops, text, until,
} from '../fixtures/page.ts'
import { MIN, SEC, START } from '../fixtures/resolving.ts'

const unfocus = (page: Page): Promise<void> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
interface Stop { name: string; row: boolean; marked: boolean; inView: boolean }
// Presses Tab from the top of the page until the page is left or a control comes a second time.
const walk = async (page: Page, most = 80): Promise<Stop[]> => {
  const stops: Stop[] = []
  await page.evaluate(() => { for (const el of document.querySelectorAll('[data-walked]')) el.removeAttribute('data-walked'); document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex') })
  for (let i = 0; i < most; i++) {
    await doing('press Tab', page.keyboard.press('Tab'))
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body || el === document.documentElement || el.dataset['walked'] !== undefined) return null
      el.dataset['walked'] = ''
      const style = getComputedStyle(el), r = el.getBoundingClientRect()
      return {
        name: el.id || el.dataset['view'] || el.dataset['open'] || el.dataset['id'] || `${el.tagName} ${(el.textContent ?? '').trim().slice(0, 20)}`, row: el.getAttribute('role') === 'option',
        // The mark of the focus: an outline, or a shadow drawn as one.
        marked: (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 1) || style.boxShadow !== 'none', inView: r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth,
      }
    })
    if (!stop) break
    stops.push(stop)
  }
  return stops
}
// Enabled controls in sight that Tab did not reach and that are in no group with a stop, where the arrow keys lead on.
const unreached = (page: Page): Promise<string[]> => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [role="option"], [role="slider"], [tabindex]')].filter((el) => {
    if ((el as HTMLButtonElement).disabled || el.closest('[hidden]') || el.id === 'skipLink' || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || el.dataset['walked'] !== undefined) return false
    if (!el.matches('button, input, select, textarea, a[href]') && el.tabIndex < 0 && el.getAttribute('role') !== 'option') return false // may be given the focus by the page only
    const group = el.tabIndex < 0 ? el.closest('#viewButtons, #blk-demos, #acList, [role="listbox"], [role="toolbar"], [role="group"], [role="radiogroup"]') : null
    return !group?.querySelector('[data-walked]') && !(group?.id === 'tfList')
  }).map((el) => el.id || `${el.tagName} ${(el.textContent ?? '').trim().slice(0, 20)}`))
const reachable = async (page: Page, what: string): Promise<Stop[]> => {
  const stops = await walk(page)
  assert.deepEqual(await unreached(page), [], `${what}: cannot be reached by keyboard. Reached: ${stops.map(({ name }) => name).join(' > ')}`)
  for (const { name, marked, inView } of stops) assert.ok(marked && inView, `${what}: ${name} does not show that it has the focus`)
  return stops
}
// What a screen reader is told: every control that takes part has a name of its own.
const ROLES = new Set(['button', 'link', 'checkbox', 'textbox', 'searchbox', 'combobox', 'listbox', 'option', 'slider', 'dialog', 'radio', 'switch', 'menuitem', 'tab', 'image', 'img', 'canvas'])
const spoken = async (page: Page, what: string): Promise<{ role: string; name: string }[]> => {
  const client = await page.context().newCDPSession(page)
  try {
    const { nodes } = await doing('read the accessibility tree', client.send('Accessibility.getFullAXTree'))
    const all = nodes.filter((node) => !node.ignored && ROLES.has(String(node.role?.value))).map((node) => ({ role: String(node.role?.value), name: String(node.name?.value ?? '').trim() }))
    assert.deepEqual(all.filter(({ role, name }) => !/\p{L}/u.test(name) && role !== 'canvas'), [], `${what}: controls without a name in words`)
    return all
  } finally { await client.detach().catch(() => {}) }
}

acceptance('VIEW-12', 'by keyboard everything is reached, in both layouts, with one stop for each group', { samples: 30, browser: true, timeoutMs: 170_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources().sources }, { width: 1440, height: 900 })
  for (const [width, height] of [[1440, 900], [900, 650]] as const) {
    const size = `${width}x${height}`
    await page.setViewportSize({ width, height })
    await advance(page, 500)
    const stops = await reachable(page, size), names = stops.map(({ name }) => name)
    assert.equal(names[0], 'skipLink', `${size}: the skip link comes first`)
    const firstRow = stops.findIndex((stop) => stop.row)
    assert.ok(firstRow >= 0 && firstRow < 25, `${size}: the list is reached after ${firstRow + 1} presses: ${names.join(' > ')}`)
    assert.equal(stops.filter((stop) => stop.row).length, 1, `${size}: one stop for the whole list`)
    for (const id of ['search', 'btnHelp', 'hideHud', 'btnCompass', 'btnZoomIn', 'btnZoomOut']) assert.ok(names.includes(id), `${size}: ${id}`)
    check.sample(4)
    // With details.
    await select(page, A1)
    await advance(page, 250)
    const more = (await reachable(page, `${size} with details`)).map(({ name }) => name)
    for (const id of ['btnFollow', 'panelClose']) assert.ok(more.includes(id), `${size}: ${id}`)
    await unfocus(page)
    await press(page, 'Escape')
    check.sample(2)
    if (width >= 1100) {
      for (const name of ['filters', 'layers'] as const) await openGroup(page, name)
      const open = (await reachable(page, 'groups open')).map(({ name }) => name)
      for (const id of ['f-arr', 'f-veh', 'tfBtn', 'btnNight', 'lyLabels', 'lyTaxi']) assert.ok(open.includes(id), id)
      check.sample()
    }
    // Inside each pop-up: from its button, by keyboard alone.
    for (const name of width >= 1100 ? ['links'] : ['views', 'demos', 'filters', 'layers', 'links']) {
      await focus(page, `#rail .grp-h[data-open="${name}"]`)
      await press(page, 'Enter')
      await until(page, name, () => shown(page, '#pop'), true)
      await reachable(page, `${size}: ${name}`)
      await press(page, 'Escape')
      await until(page, `${name} closed`, () => shown(page, '#pop'), false)
      check.sample()
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await advance(page, 500)

  await check.row('P-E20', async () => {
    // The skip link shows when it has the focus, and goes to the list; to the search when the list is empty.
    await unfocus(page)
    const skip = async () => { await focus(page, '#skipLink'); await press(page, 'Enter'); return focused(page) }
    assert.equal(await text(page, '#skipLink'), 'Skip to aircraft list')
    assert.equal(await skip(), A1)
    await select(page, D1)
    assert.equal(await skip(), D1, 'the selected row is the stop')
    await fill(page, '#search', 'zzzz')
    await click(page, '#panelClose')
    await until(page, 'an empty list', () => rowIds(page), [])
    assert.equal(await skip(), '#search')
    await fill(page, '#search', '')
    await unfocus(page)
    await until(page, 'the whole list', () => rowIds(page), [...LIST])
    check.sample(3)
    for (const group of ['#viewButtons button', '#blk-demos button', '#acList .row']) {
      assert.equal((await tabStops(page, group)).length, 1, `${group}: one Tab stop`)
      check.sample()
    }
    // Spoken: who, what it is, what it does, how high and how far.
    assert.deepEqual([await attribute(page, '#announce', 'aria-live'), await page.evaluate(() => getComputedStyle(document.querySelector('#announce')!).display === 'none')], ['polite', false])
    await click(page, row(A1))
    await until(page, 'an aircraft', () => text(page, '#announce'), 'Selected DAL101, A321, Arriving, 9,400 feet, 12.0 nautical miles from MSP.')
    await click(page, row(G2))
    await until(page, 'on the ground', () => text(page, '#announce'), 'Selected DAL606, A320, On ground, on the ground, 0.9 nautical miles from MSP.')
    // Said once: the same words again would be read again every two seconds.
    await page.evaluate(() => { const count = { n: 0 }; (window as unknown as { spoken: typeof count }).spoken = count; new MutationObserver(() => { count.n++ }).observe(document.querySelector('#announce')!, { childList: true, characterData: true, subtree: true }) })
    await advance(page, 5000)
    assert.equal(await page.evaluate(() => (window as unknown as { spoken: { n: number } }).spoken.n), 0, 'nothing is said while nothing changes')
    await press(page, 'Escape')
    await until(page, 'none', () => text(page, '#announce'), 'Selection cleared.')
    check.sample(4)
  })
  // Changes of mode are said too.
  await select(page, A2)
  await press(page, 'f')
  await eventually(page, 'Follow', () => text(page, '#announce'), (words) => /^Following SWA202\b/.test(words ?? ''))
  await press(page, 'n')
  await eventually(page, 'lighting', () => text(page, '#announce'), (words) => /lighting/i.test(words ?? '') && /day/i.test(words ?? ''))
  check.sample(2)
})

acceptance('VIEW-12', 'every control has a name, says its state, and gives the focus back', { samples: 23, browser: true, timeoutMs: 170_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources().sources }, { width: 1440, height: 900 })
  await openGroup(page, 'filters')
  await openGroup(page, 'layers')
  await select(page, A1)
  const all = await spoken(page, 'the page'), names = (role: string) => all.filter((it) => it.role === role).map(({ name }) => name)
  assert.ok(names('button').length > 20, `${names('button').length} buttons`)
  assert.equal(names('option').length, 8)
  assert.equal(names('listbox').length, 1)
  assert.ok(names('option').some((name) => /DAL101/.test(name) && /arriving/i.test(name)), names('option').join(' | '))
  assert.ok((await attribute(page, '#scene', 'aria-label')) !== undefined, 'the map says what it is')
  check.sample(4)
  // States are said, not only coloured.
  await unfocus(page)
  await press(page, '2')
  assert.equal(await attribute(page, '#viewButtons button[data-view="Top-down"]', 'aria-pressed'), 'true')
  assert.equal(await attribute(page, '#viewButtons button[data-view="Airport"]', 'aria-pressed'), 'false')
  assert.equal(await attribute(page, row(A1), 'aria-selected'), 'true')
  assert.equal(await attribute(page, row(A2), 'aria-selected'), 'false')
  assert.equal(await attribute(page, '#btnFollow', 'aria-pressed'), 'false')
  check.sample(2)

  // Help, from wherever it is opened, gives the focus back. It says that it is a dialog, and which.
  const opened: [string, () => Promise<void>, string][] = [
    ['its button', async () => { await focus(page, '#btnHelp'); await press(page, 'Enter') }, '#btnHelp'], ['a row', async () => { await focus(page, row(G1)); await press(page, '?') }, G1],
    ['a view', async () => { await focus(page, '#viewButtons [data-view="Airport"]'); await press(page, '?') }, 'Airport'],
  ]
  for (const [from, open, back] of opened) for (const close of ['Escape', '?', 'Enter']) {
    await open()
    await until(page, `help from ${from}`, async () => [await shown(page, '#help'), await focused(page)], [true, '#helpOk'])
    if (close === 'Escape' && from === 'its button') {
      await spoken(page, 'help')
      assert.match((await page.evaluate(() => { const h = document.querySelector('#help')!; return h.getAttribute('role') ?? h.tagName })).toLowerCase(), /dialog|region/)
    }
    await press(page, close)
    await until(page, `closed with ${close}`, async () => [await shown(page, '#help'), await focused(page)], [false, back])
    check.sample()
  }
  // The type picker is a list that the search box controls.
  await focus(page, '#tfBtn')
  await press(page, 'Enter')
  await until(page, 'the picker', () => focused(page), '#tfSearch')
  await spoken(page, 'the type picker')
  const active = await attribute(page, '#tfSearch', 'aria-activedescendant')
  assert.ok(active && await page.evaluate((id) => document.getElementById(id)?.closest('#tfList') !== null && document.getElementById(id)?.classList.contains('act'), active), 'the active option is said')
  await press(page, 'ArrowDown')
  assert.notEqual(await attribute(page, '#tfSearch', 'aria-activedescendant'), active)
  await press(page, 'Escape')
  await until(page, 'back', () => focused(page), '#tfBtn')
  check.sample(3)
  // Closing the details with its button does not lose the focus to nowhere.
  await focus(page, '#panelClose')
  await press(page, 'Enter')
  await until(page, 'closed', () => shown(page, '#panel'), false)
  await eventually(page, 'the focus is on nothing hidden', () => focused(page), (where) => where !== '#panelClose')
  await unfocus(page)
  // Reading order and language.
  assert.match((await page.evaluate(() => document.documentElement.lang)), /^en/)
  check.sample()
  // The narrow layout: small buttons with pictures have names in words too.
  await page.setViewportSize({ width: 900, height: 650 })
  await advance(page, 500)
  for (const name of ['views', 'demos', 'filters', 'layers', 'links']) {
    await click(page, `#rail .grp-h[data-open="${name}"]`)
    await until(page, name, () => shown(page, '#pop'), true)
    await spoken(page, `narrow, ${name}`)
    check.sample()
  }
})

acceptance('VIEW-12', 'timeline, clip and flight search by keyboard and by voice', { samples: 9, browser: true, step: 6, timeoutMs: 170_000 }, async (check) => {
  const history = recording(START - 90 * MIN, START - MIN, [{ aircraftId: 'icao:c00101', direction: 'arrival', t: START - 60 * MIN, callsign: 'DAL511' }], 5 * SEC)
  const { page } = await openViewer(check, { sources: skySources().sources, history }, { width: 1440, height: 900 })
  await press(page, 'r')
  await until(page, 'a replay', () => shown(page, '#timeline'), true, 8000)
  await eventually(page, 'it is said', () => text(page, '#announce'), (words) => /replay/i.test(words ?? ''))
  const bar = (await reachable(page, 'the timeline')).map(({ name }) => name)
  for (const id of ['tlPlay', 'tlHist', 'tlLive']) assert.ok(bar.includes(id), id)
  await spoken(page, 'the timeline')
  assert.ok((await attribute(page, '#tlPlay', 'aria-label')) === 'Pause')
  check.sample(3)
  await focus(page, '#tlLive')
  await press(page, 'Enter')
  await eventually(page, 'live is said', () => text(page, '#announce'), (words) => /live/i.test(words ?? ''))
  check.sample()
  // The search keeps the focus inside, and gives it back.
  await focus(page, '#btnFlights')
  await press(page, 'Enter')
  await until(page, 'the search', () => focused(page), '#bookQuery', 5000)
  await eventually(page, 'the flight', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), (n) => n === 1, 6000)
  await spoken(page, 'the flight search')
  for (let i = 0; i < 12; i++) {
    await press(page, 'Tab')
    assert.ok(await page.evaluate(() => document.activeElement === document.body || document.querySelector('#flights')!.contains(document.activeElement)), 'Tab stays in the window')
  }
  await press(page, 'Escape')
  await until(page, 'closed', async () => [await page.evaluate(() => (document.querySelector('#flights') as HTMLDialogElement).open), await focused(page)], [false, '#btnFlights'])
  check.sample(3)
  await press(page, 'h')
  await eventually(page, 'the flight', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), (n) => n === 1, 6000)
  await press(page, 'Enter')
  await until(page, 'a clip', () => shown(page, '#clip'), true, 8000)
  const clip = (await reachable(page, 'the clip')).map(({ name }) => name)
  for (const id of ['clipBack', 'clipCam', 'clipLink', 'clipRadio']) assert.ok(clip.includes(id), id)
  await spoken(page, 'the clip')
  check.sample(2)
})

acceptance('VIEW-12', 'an offer takes the focus and gives it back; a camera is said', { samples: 5, browser: true, step: 7, timeoutMs: 170_000 }, async (check) => {
  const quiet = await openViewer(check, { sources: skySources((now) => sky(now).filter(({ aircraftId }) => ([G1, G2, P1] as string[]).includes(aircraftId)), () => []).sources }, { width: 1440, height: 900 })
  await focus(quiet.page, '#btnChase')
  await press(quiet.page, 'Enter')
  await until(quiet.page, 'the offer', () => shown(quiet.page, '#blk-offer'), true, 5000)
  assert.ok(await quiet.page.evaluate(() => { const first = document.querySelector('#blk-offer button:not([disabled])'); return first !== null && document.activeElement === first }), 'the focus is on its first button')
  await spoken(quiet.page, 'the offer')
  await press(quiet.page, 'Escape')
  await until(quiet.page, 'closed', async () => [await shown(quiet.page, '#blk-offer'), await focused(quiet.page)], [false, '#btnChase'])
  check.sample(3)
  await quiet.page.context().close()

  const { page } = await openViewer(check, { simulate: 'rush', seed: 7 }, { width: 1440, height: 900 })
  await advance(page, 5000)
  await focus(page, '#btnChase')
  await press(page, 'Enter')
  await until(page, 'the camera', () => attribute(page, '#demo', 'data-camera'), 'arrival', 8000)
  await eventually(page, 'it is said', () => text(page, '#announce'), (words) => /arrival cam/i.test(words ?? ''))
  check.sample()
  await press(page, 'Escape')
  await until<string | undefined>(page, 'over', () => attribute(page, '#demo', 'data-camera'), undefined, 5000)
  await advance(page, 2500)
  await holds(page, 'the focus is back on its button', () => focused(page), '#btnChase')
  await on(page, (t) => t.settled())
  check.sample()
})
