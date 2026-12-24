// VIEW-11: nothing covers anything, the selected aircraft is in the middle of the free part and can be clicked, at the
// three sizes and at the limits of the layouts. From the old scripts/qa-ux.cjs (layout, listFill, framing) and
// js/ui/{layout,toolbar,panel,compass}.js.
import assert from 'node:assert/strict'
import type { AircraftId, Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import {
  A1, A2, D1, D2, G1, G2, P1, advance, attribute, checked, click, crowd, eventually, fill, focus, focused, following, metresBetween, moved, near, nearAngle, on, openGroup, openViewer, panelId, press, recording, row, rowIds, select, setBox, shown, sky,
  skySources, text, until,
} from '../fixtures/page.ts'
import { MIN, SEC, START } from '../fixtures/resolving.ts'

const SIZES = [[1440, 900], [1024, 768], [900, 650]] as const
const crowded = (now: Ms): PositionReport[] => [...sky(now), ...crowd(now, 50)]

interface Probe { boxes: { name: string; x: number; y: number; w: number; h: number }[]; overlaps: string[]; blocked: string[]; covered: number }
// Boxes of all parts of the controls, which of them overlap, and which controls the mouse cannot reach.
const probe = (page: Page): Promise<Probe> => page.evaluate(() => {
  const visible = (el: Element): boolean => { const r = el.getBoundingClientRect(); return !el.closest('[hidden]') && r.width >= 1 && r.height >= 1 && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) }
  const boxes = [...document.querySelectorAll<HTMLElement>('[data-chrome], #chips > *')].filter(visible).map((el) => { const r = el.getBoundingClientRect(); return { el, name: el.id || el.className || el.tagName, x: r.left, y: r.top, w: r.width, h: r.height } })
  const overlaps: string[] = []
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    // A part inside another part is not on top of it. Pop-ups and dialogs may cover.
    if (a.el.contains(b.el) || b.el.contains(a.el) || [a, b].some(({ el }) => el.closest('dialog, #pop, #help'))) continue
    if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) overlaps.push(`${a.name} and ${b.name}`)
  }
  const outside = boxes.filter((b) => b.x < -0.5 || b.y < -0.5 || b.x + b.w > innerWidth + 0.5 || b.y + b.h > innerHeight + 0.5).map((b) => `${b.name} is partly off the page`)
  const cover = [...document.querySelectorAll('#pop, #help, dialog[open]')].filter(visible)
  const blocked: string[] = []
  for (const el of document.querySelectorAll<HTMLElement>('button, input, select, a[href], [role="option"]')) {
    if ((el as HTMLButtonElement).disabled || el.id === 'skipLink' || !visible(el)) continue
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
    if (r.width < 2 || r.height < 2 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
    let clipped = false
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const style = getComputedStyle(p), box = p.getBoundingClientRect()
      if (/auto|scroll|hidden/.test(style.overflowX + style.overflowY) && (y < box.top || y > box.bottom || x < box.left || x > box.right)) { clipped = true; break }
    }
    if (clipped) continue
    const top = document.elementFromPoint(x, y)
    if (top && (el.contains(top) || [...((el as HTMLInputElement).labels ?? [])].some((label) => label.contains(top)) || cover.some((c) => c.contains(top) && !c.contains(el)))) continue
    blocked.push(`${el.id || el.className || el.tagName} "${(el.textContent ?? '').trim().slice(0, 14)}" under ${top?.id || top?.className || top?.tagName}`)
  }
  const area = boxes.filter((b) => b.name !== 'list' && !b.el.closest('#list, dialog, #pop, #help') && !boxes.some((other) => other !== b && other.el !== b.el && other.el.contains(b.el) && other.name !== 'side'))
    .filter((b) => b.name !== 'side').reduce((sum, b) => sum + b.w * b.h, 0)
  return { boxes: boxes.map(({ el: _, ...box }) => box), overlaps: [...overlaps, ...outside], blocked, covered: area / (innerWidth * innerHeight) }
})
const tidy = async (page: Page, what: string): Promise<Probe> => {
  const got = await probe(page)
  assert.ok(got.boxes.length >= 4, `${what}: only ${got.boxes.map(({ name }) => name).join(', ')} say data-chrome`)
  assert.deepEqual([got.overlaps, got.blocked.slice(0, 5)], [[], []], `${what}: nothing overlaps and every control can be reached`)
  return got
}
// Where an aircraft is drawn, against the middle of the free part, in parts of its size.
const offCentre = (page: Page, id: string) => on(page, (t, id) => {
  const area = t.freeArea(), at = t.aircraft(id as AircraftId)?.screen
  return at && { x: Math.abs(at.x - area.x - area.width / 2) / area.width, y: Math.abs(at.y - area.y - area.height / 2) / area.height, at }
}, id)
const centred = async (page: Page, id: string, what: string): Promise<void> => {
  const got = await offCentre(page, id)
  assert.ok(got, `${what}: ${id} is not on the screen`)
  assert.ok(got.x <= 0.05 && got.y <= 0.05, `${what}: ${(got.x * 100).toFixed(1)}% and ${(got.y * 100).toFixed(1)}% from the middle of the free part`)
}
const rect = (page: Page, selector: string) => page.evaluate((selector) => { const r = document.querySelector(selector)!.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height } }, selector)

for (const [width, height] of SIZES) {
  const size = `${width}x${height}`
  acceptance('VIEW-11', `${size}: no panels overlap, and the selected aircraft is in the middle and can be clicked`, { samples: width >= 1100 ? 15 : 19, browser: true, timeoutMs: 230_000 }, async (check) => {
    const { page } = await openViewer(check, { sources: skySources(crowded).sources }, { width, height, keepWelcome: true })
    const wide = width >= 1100
    await tidy(page, 'with the first-run card')
    await click(page, '#helpOk')
    await tidy(page, 'as it opens')
    check.sample(2)

    for (const id of [A1, D2, G2, P1]) {
      await press(page, 'Escape') // beside open details a low window has no room for rows
      await select(page, id)
      // As the camera arrives. In the air it flew on by 200 m meanwhile, 8% of the width: the camera must allow for that.
      await moved(page, id)
      await centred(page, id, 'chosen in the list')
      const got = await tidy(page, `${id} selected`)
      assert.ok(got.covered <= (wide ? 0.18 : 0.25), `the controls without the list cover ${(got.covered * 100).toFixed(1)}%`)
      // A real click where it is drawn, first with nothing selected.
      await press(page, 'Escape')
      await until(page, 'nothing selected', () => shown(page, '#panel'), false)
      await advance(page, 750)
      const at = (await offCentre(page, id))?.at
      assert.ok(at, `${id} is still on the screen`)
      const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('#scene') !== null, at)
      assert.ok(top, `${id} is not under a panel`)
      await page.mouse.click(at.x, at.y)
      await until(page, 'a click selects it', () => panelId(page), id)
      check.sample(2)
    }

    // P-D08 is a rule for every size; its row is counted once, at the first.
    const inFreePart = async () => {
      const [area, centre] = await on(page, (t) => [t.freeArea(), t.camera().pictureCentre] as const)
      near(centre.x, area.x + area.width / 2, 1.5, 'the picture’s middle, across')
      near(centre.y, area.y + area.height / 2, area.height * 0.05, 'the picture’s middle, down')
      const rail = await rect(page, '#rail'), side = await rect(page, '#side')
      assert.ok(area.x >= rail.right - 1 && area.x + area.width <= side.left + 1, `the free part, ${area.x} to ${area.x + area.width}, is between ${rail.right} and ${side.left}`)
      assert.ok(Math.abs(centre.x - width / 2) > 5, 'which is not the middle of the window')
      // Picking and projecting agree with what is drawn there.
      const there = await on(page, (t) => { const c = t.camera().pictureCentre, ground = t.groundAt(c); return ground && { c, p: t.project(ground) } })
      assert.ok(there?.p)
      near(there.p.x, there.c.x, 1.5, 'there and back, across')
      near(there.p.y, there.c.y, 1.5, 'there and back, down')
      await press(page, 'f')
      await until(page, 'following', () => following(page), true)
      await moved(page, 'following')
      await advance(page, 3000)
      await centred(page, (await panelId(page))!, 'while following')
      await press(page, 'f')
    }
    if (width === 1440) await check.row('P-D08', inFreePart)
    else await inFreePart()
    check.sample()

    // Everything that can be open.
    if (wide) { await openGroup(page, 'filters'); await openGroup(page, 'layers') }
    await tidy(page, 'groups open')
    for (const name of wide ? ['links'] as const : ['views', 'demos', 'filters', 'layers', 'links'] as const) {
      await click(page, `#rail .grp-h[data-open="${name}"]`)
      await until(page, name, async () => [await shown(page, '#pop'), await attribute(page, '#pop', 'data-for')], [true, name])
      await tidy(page, `${name} as a pop-up`)
      const box = await rect(page, '#pop')
      assert.ok(box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height, `${name} fits on the page`)
      await press(page, 'Escape')
      check.sample()
    }
    await press(page, '?')
    await tidy(page, 'help')
    await press(page, '?')
    // Chips, all that can be there at once: type filter, back, no aircraft in the list.
    await openGroup(page, 'filters')
    await click(page, '#tfBtn')
    await fill(page, '#tfSearch', 'A321')
    await press(page, 'Enter', 'Escape')
    if (!wide) await press(page, 'Escape')
    await press(page, 'Escape', 'Escape', '3')
    await moved(page, 'Airspace')
    await on(page, (t) => t.setCamera({ heightM: 60_000 }))
    await until(page, 'two chips', async () => [await shown(page, '#typeChip'), await shown(page, '#backChip')], [true, true])
    await tidy(page, 'with chips')
    await press(page, 'u')
    await tidyHidden(page)
    check.sample(3)
  })
}
const tidyHidden = async (page: Page): Promise<void> => {
  await until(page, 'hidden', () => shown(page, '#hudToggle'), true)
  const { x, y, width, height } = await on(page, (t) => t.freeArea()), window = page.viewportSize()!
  assert.deepEqual([x, y, width, height], [0, 0, window.width, window.height])
  assert.ok(await page.evaluate(() => { const b = document.querySelector('#hudToggle')!, r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }), 'Show HUD can be pressed')
}

acceptance('VIEW-11', 'compass and zoom, the small panel, the limits of the layouts, and pop-ups', { samples: 27, browser: true, timeoutMs: 230_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources(crowded).sources }, { width: 1440, height: 900 })
  const resize = async (width: number, height: number): Promise<void> => { await page.setViewportSize({ width, height }); await advance(page, 750) }

  await check.row('P-D06', async () => {
    // What is in the middle of the free part stays there.
    const middle = () => on(page, (t) => {
      const r = t.freeArea(), at = t.groundAt({ x: r.x + r.width / 2, y: r.y + r.height / 2 }), { headingDeg, pitchDeg, heightM } = t.camera()
      return { lon: at?.[0] ?? 0, lat: at?.[1] ?? 0, headingDeg, pitchDeg, heightM }
    })
    await select(page, A1)
    await press(page, 'f')
    await until(page, 'following', () => following(page), true)
    await on(page, (t) => t.setCamera({ lon: -93.25, lat: 44.84, heightM: 6000, headingDeg: 130, pitchDeg: -50 }))
    await advance(page, 500)
    const needle = async () => Number(/rotate\((-?[\d.]+)/.exec((await attribute(page, '#needle', 'transform')) ?? '')?.[1])
    nearAngle(await needle(), -130, 0.5, 'the needle')
    for (const [button, heading, height] of [['#btnCompass', 0, 1], ['#btnZoomIn', 130, 0.55], ['#btnZoomOut', 130, 1 / 0.55]] as const) {
      await on(page, (t) => t.setCamera({ lon: -93.25, lat: 44.84, heightM: 6000, headingDeg: 130, pitchDeg: -50 }))
      await advance(page, 500)
      const before = await middle()
      await click(page, button)
      await moved(page, button)
      const after = await middle()
      assert.ok(metresBetween(before, after) < 150, `${button}: the middle moved ${metresBetween(before, after).toFixed(0)} m`)
      nearAngle(after.headingDeg, heading, 0.5, `${button}: heading`)
      near(after.pitchDeg, before.pitchDeg, 1, `${button}: pitch`)
      near(after.heightM, before.heightM * height, before.heightM * height * 0.04, `${button}: height`)
      check.sample()
    }
    nearAngle(await needle(), -130, 0.5, 'the needle after')
    // It lets go of an aircraft that is followed.
    await press(page, 'f')
    await until(page, 'following', () => following(page), true)
    await click(page, '#btnCompass')
    await until(page, 'the compass ends Follow', async () => [await following(page), await panelId(page)], [false, A1])
    await moved(page, 'north up')
    check.sample()
  })

  await check.row('P-E03', async () => {
    const small = () => page.evaluate(() => document.querySelector('#panel')!.classList.contains('chip-mode'))
    await select(page, A2)
    assert.deepEqual([await small(), await shown(page, '#btnExpand')], [false, false])
    assert.ok((await rect(page, '#panel')).height > 150)
    for (const key of ['1', '3']) {
      await press(page, key)
      await until(page, `view ${key}`, async () => [await small(), await shown(page, '#btnExpand'), await panelId(page), await shown(page, '#pFields')], [true, true, A2, false])
      assert.ok((await rect(page, '#panel')).height < 60)
      assert.equal(await text(page, '#pCallsign'), 'SWA202')
      await tidy(page, 'the small panel')
      await click(page, '#btnExpand')
      await until(page, 'expanded', async () => [await small(), await shown(page, '#btnExpand'), await shown(page, '#pFields')], [false, false, true])
      check.sample()
    }
    // Another aircraft opens it in full.
    await press(page, '1')
    await until(page, 'small', small, true)
    await click(page, row(D1))
    await until(page, 'another', async () => [await panelId(page), await small()], [D1, false])
    // Follow from the small panel works.
    await press(page, '1')
    await until(page, 'small', small, true)
    await click(page, '#btnFollow')
    await until(page, 'follow from there', () => following(page), true)
    await press(page, 'Escape', 'Escape')
    check.sample(2)
  })

  await check.row('P-E15', async () => {
    const layout = () => page.evaluate(() => [document.body.classList.contains('narrow'), document.body.classList.contains('short')])
    for (const [width, height, want] of [[1100, 760, [false, false]], [1099, 760, [true, false]], [1100, 759, [false, true]], [1099, 759, [true, true]]] as const) {
      await resize(width, height)
      assert.deepEqual(await layout(), want, `${width}x${height}`)
      await tidy(page, `${width}x${height}`)
      check.sample()
    }
    // The list beside the details: it fills the column from 760 px of height, and is only its search box below that.
    const list = () => page.evaluate(() => {
      const box = document.querySelector('#acList')!, r = box.getBoundingClientRect()
      const rows = [...box.querySelectorAll('.row')].filter((row) => { const b = row.getBoundingClientRect(); return b.height > 0 && b.top >= r.top - 1 && b.bottom <= r.bottom + 1 }).length
      const outer = document.querySelector('#list')!.getBoundingClientRect(), side = document.querySelector('#side')!.getBoundingClientRect()
      return { rows: box.checkVisibility() ? rows : 0, height: outer.height, gap: side.bottom - outer.bottom, search: document.querySelector('#search')!.getBoundingClientRect().height }
    })
    await resize(1440, 900)
    await select(page, A1)
    for (const width of [1440, 900]) {
      await resize(width, 760)
      const tall = await list()
      assert.ok(tall.rows > 4 && tall.rows < 58 && tall.gap <= 3, `${width}x760: ${JSON.stringify(tall)}`)
      await resize(width, 759)
      const short = await list()
      assert.ok(short.rows === 0 && short.height <= short.search + 20, `${width}x759: ${JSON.stringify(short)}`)
      assert.ok(await shown(page, '#search'))
      await tidy(page, `${width}x759 with details`)
      check.sample(2)
    }
    // Sorted by size it keeps some rows; with nothing selected it is whole again.
    await press(page, 'Escape')
    await until(page, 'the whole list', async () => (await list()).rows > 4, true)
    await click(page, '.list-sort button[data-sort="largest"]')
    await setBox(page, '#groundOnly', false)
    await click(page, row((await rowIds(page))[0]!))
    await until(page, 'selected', () => shown(page, '#panel'), true)
    assert.ok((await list()).rows >= 1, 'sorted by size')
    await tidy(page, '900x759 sorted by size')
    await press(page, 'Escape')
    await click(page, '.list-sort button[data-sort="group"]')
    check.sample(2)

    // Pop-ups, in the narrow layout. By key: the focus goes in, and Esc brings it back.
    const button = (name: string) => `#rail .grp-h[data-open="${name}"]`, state = async () => [await attribute(page, '#pop', 'data-for'), await shown(page, '#pop')]
    for (const name of ['views', 'filters', 'layers', 'links']) {
      await focus(page, button(name))
      await press(page, 'Enter')
      await until(page, name, async () => [...await state(), await attribute(page, button(name), 'aria-expanded')], [name, true, 'true'])
      assert.ok(await page.evaluate(() => { const pop = document.querySelector('#pop')!; return pop.contains(document.activeElement) && document.activeElement === [...pop.querySelectorAll<HTMLElement>('button, input, a[href], [tabindex="0"]')].find((el) => el.tabIndex >= 0 && !el.closest('[hidden]')) }), `${name}: the focus is on its first control`)
      await press(page, 'Escape')
      await until(page, `${name} closed`, async () => [await shown(page, '#pop'), await focused(page), await attribute(page, button(name), 'aria-expanded')], [false, name, 'false'])
      check.sample()
    }
    // Its button closes it too, and another button changes it.
    await click(page, button('filters'))
    await until(page, 'filters', state, ['filters', true])
    await click(page, button('layers'))
    await until(page, 'layers instead', state, ['layers', true])
    await click(page, button('layers'))
    await until(page, 'closed by its button', () => shown(page, '#pop'), false)
    // What was set in it stays, and it is the same control.
    await click(page, button('filters'))
    await setBox(page, '#f-arr', false)
    // A press outside closes it and leaves the focus where that press put it.
    await click(page, '#search')
    await until(page, 'a press outside', async () => [await shown(page, '#pop'), await focused(page)], [false, '#search'])
    const map = await on(page, (t) => { const r = t.freeArea(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.8 } })
    await click(page, button('filters'))
    assert.equal(await checked(page, '#f-arr'), false)
    await setBox(page, '#f-arr', true)
    await page.mouse.click(map.x, map.y)
    await until(page, 'a press on the map', () => shown(page, '#pop'), false)
    assert.notEqual(await focused(page), 'filters')
    check.sample(4)
    // Changing the layout closes it, and the group is in the rail again.
    await click(page, button('views'))
    await until(page, 'views', state, ['views', true])
    await resize(1100, 800)
    await until(page, 'wide again', async () => [await shown(page, '#pop'), await shown(page, '#viewButtons'), await page.evaluate(() => document.querySelector('#rail')!.contains(document.querySelector('#viewButtons')))], [false, true, true])
    check.sample()
  })
})

const recorded = () => recording(START - 90 * MIN, START - MIN, [{ aircraftId: 'icao:c00101', direction: 'arrival', t: START - 60 * MIN, callsign: 'DAL511' }, { aircraftId: 'icao:c00102', direction: 'departure', t: START - 25 * MIN, callsign: 'SWA612', typeCode: 'B738' }], 5 * SEC)

acceptance('VIEW-11', 'with the timeline, a clip and the flight search open, at all three sizes', { samples: 12, browser: true, step: 6, timeoutMs: 230_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources(crowded).sources, history: recorded() })
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await press(page, 'r')
    await until(page, 'a replay', () => shown(page, '#timeline'), true, 8000)
    await advance(page, 1000)
    await tidy(page, `${width}x${height}: the timeline`)
    const bar = await rect(page, '#timeline'), area = await on(page, (t) => t.freeArea())
    assert.ok(area.y + area.height <= bar.top + 1, 'the free part ends above the timeline')
    await press(page, 'Escape', 'h')
    await eventually(page, 'the flights', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), (n) => n === 2, 6000)
    await tidy(page, `${width}x${height}: the flight search`)
    const dialog = await rect(page, '#flights')
    assert.ok(dialog.left >= 0 && dialog.right <= width && dialog.top >= 0 && dialog.bottom <= height, 'it fits on the page')
    await click(page, '#bookRows .flight-row[data-direction="arrival"]')
    await until(page, 'a clip', () => shown(page, '#clip'), true, 8000)
    await moved(page, 'the clip')
    await tidy(page, `${width}x${height}: a clip`)
    const clip = await rect(page, '#clip'), free = await on(page, (t) => t.freeArea())
    assert.ok(free.y + free.height <= clip.top + 1, 'the free part ends above the clip bar')
    // Its aircraft is followed, in the middle of what is free now.
    await eventually(page, 'its aircraft is followed', () => following(page), (yes) => yes, 5000)
    await advance(page, 3000)
    await centred(page, 'icao:c00101', 'a clip')
    await click(page, '#clipRadio')
    await until(page, 'messages', () => shown(page, '#radioBox'), true)
    await tidy(page, `${width}x${height}: messages`)
    await click(page, '#clipRadio')
    await press(page, 'Escape')
    await until(page, 'live again', () => shown(page, '#timeline'), false, 5000)
    await press(page, 'Escape', 'Escape')
    check.sample(4)
  }
})

// The page hears of its new size with the browser's next frame, and a new layout closes the pop-ups. A person is not that fast.
const resized = async (page: Page, width: number, height: number): Promise<void> => {
  await page.setViewportSize({ width, height })
  await page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())) }))
}
acceptance('VIEW-11', 'a camera takes the whole window, and an offer fits beside everything', { samples: 9, browser: true, step: 7, timeoutMs: 230_000 }, async (check) => {
  const quiet = await openViewer(check, { sources: skySources((now) => sky(now).filter(({ aircraftId }) => [G1, G2, P1].includes(aircraftId as typeof G1)), () => []).sources })
  for (const [width, height] of SIZES) {
    await resized(quiet.page, width, height)
    await press(quiet.page, 'c')
    await until(quiet.page, 'the offer', () => shown(quiet.page, '#blk-offer'), true, 5000)
    await tidy(quiet.page, `${width}x${height}: the offer`)
    await press(quiet.page, 'Escape')
    await until(quiet.page, 'closed', () => shown(quiet.page, '#blk-offer'), false)
    check.sample()
  }
  await quiet.page.context().close()
  const { page } = await openViewer(check, { simulate: 'rush', seed: 7 })
  await advance(page, 5000)
  for (const [width, height] of SIZES) {
    await resized(page, width, height)
    await press(page, 'c')
    await until(page, 'the camera', () => attribute(page, '#demo', 'data-camera'), 'arrival', 8000)
    await advance(page, 1500)
    assert.deepEqual(await on(page, (t) => { const { x, y, width, height } = t.freeArea(); return [x, y, width, height] }), [0, 0, width, height])
    const over = await page.evaluate(() => ['#lowerThird', '#shotInset', '#exitHint', '#demoBadge', '#caption'].map((selector) => ({ selector, el: document.querySelector(selector) })).filter(({ el }) => el?.checkVisibility({ opacityProperty: true })).map(({ selector, el }) => { const r = el!.getBoundingClientRect(); return { selector, x: r.left, y: r.top, r: r.right, b: r.bottom } }))
    assert.ok(over.some(({ selector }) => selector === '#lowerThird'), 'its caption is there')
    for (const [i, a] of over.entries()) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.r <= width && a.b <= height, `${a.selector} fits on the page`)
      for (const b of over.slice(i + 1)) assert.ok(a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5, `${a.selector} and ${b.selector} overlap`)
    }
    await press(page, 'Escape')
    await until<string | undefined>(page, 'over', () => attribute(page, '#demo', 'data-camera'), undefined, 5000)
    await advance(page, 2500)
    await tidy(page, `${width}x${height}: afterwards`)
    check.sample(2)
  }
})
