// VIEW-10: every key, the views and the mouse. Expected behaviour: old js/main.js:95-204, js/camera.js:30-110,
// js/ui/{keyboard,list,roving,typepicker,compass,flightbook}.js and js/replay.js:366-377; C-11 for Esc in a search.
import assert from 'node:assert/strict'
import type { AircraftId, Ms } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import {
  A1, A2, D1, G2, LIST, P2, V1, advance, at, attribute, checked, circling, click, crowd, crowdId, eventually, fill, focus, focused, following, holds, kmsp, litViews, metresBetween, moved, near, nearAngle, on,
  openGroup, openViewer, panelId, press, recording, rolling, row, rowIds, select, serve, setBox, shown, sky, skySources, standing, startBrowser, tabStops, text, until, value,
} from '../fixtures/page.ts'
import { MIN, SEC, START, move } from '../fixtures/resolving.ts'

const VIEWS = ['Airport', 'Top-down', 'Airspace', 'Terminal 1', 'Close-up', 'Rwy 04', 'Rwy 12L', 'Rwy 12R', 'Rwy 17', 'Rwy 22', 'Rwy 30L', 'Rwy 30R', 'Rwy 35']
const CENTRE = { lon: -93.2223, lat: 44.8848 }, TERMINAL = { lon: -93.2065, lat: 44.883 }
const rad = Math.PI / 180
const camera = (page: Page) => on(page, (t) => { const { lon, lat, heightM, headingDeg, pitchDeg } = t.camera(); return { lon, lat, heightM, headingDeg, pitchDeg } })
const unfocus = (page: Page): Promise<void> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
// Looks at `target` from `rangeM` away.
const looksAt = async (page: Page, what: string, target: { lon: number; lat: number }, headingDeg: number, pitchDeg: number, rangeM: number): Promise<void> => {
  const it = await camera(page), over = move(target, headingDeg + 180, rangeM * Math.cos(pitchDeg * rad))
  assert.ok(metresBetween(it, over) < 0.015 * rangeM, `${what}: over ${it.lat}, ${it.lon}, should be ${over.lat}, ${over.lon}`)
  near(it.heightM, rangeM * Math.sin(-pitchDeg * rad), 0.015 * rangeM, `${what}: height`)
  if (pitchDeg > -89) nearAngle(it.headingDeg, headingDeg, 0.5, `${what}: heading`)
  near(it.pitchDeg, pitchDeg, 0.5, `${what}: pitch`)
}
const middle = (page: Page) => on(page, (t) => { const r = t.freeArea(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })
// Drags on the map with real mouse events, and lets what is left of the movement run out.
const drag = async (page: Page, by: { x: number; y: number }, button: 'left' | 'right' | 'middle' = 'left'): Promise<void> => {
  const from = await middle(page)
  await page.mouse.move(from.x, from.y)
  await advance(page, 100, { drawEvery: 1 })
  await page.mouse.down({ button })
  for (let i = 1; i <= 4; i++) {
    await page.mouse.move(from.x + (by.x * i) / 4, from.y + (by.y * i) / 4)
    await advance(page, 50, { drawEvery: 1 })
  }
  await advance(page, 200, { drawEvery: 4 }) // a rest before letting go, so that it does not glide on
  await page.mouse.up({ button })
  await advance(page, 300, { drawEvery: 4 })
}
// A turn of the wheel goes on pushing for a while.
const atRest = async (page: Page): Promise<void> => {
  let before = await camera(page)
  for (let i = 0; i < 20; i++) {
    await advance(page, 500, { drawEvery: 4 })
    const now = await camera(page)
    if (metresBetween(before, now) < 0.01 && Math.abs(before.heightM - now.heightM) < 0.01) return
    before = now
  }
  assert.fail('the camera is still moving 10 s after the wheel')
}
const wheel = async (page: Page, deltaY: number): Promise<void> => {
  await page.mouse.wheel(0, deltaY)
  await advance(page, 50, { drawEvery: 1 })
}

acceptance('VIEW-10', 'the views, their keys, what keeps one lit, and the way back', { samples: 45, browser: true, timeoutMs: 170_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources().sources })
  await check.row('P-D13', async () => {
    const it = await camera(page)
    assert.ok(metresBetween(it, { lon: CENTRE.lon, lat: CENTRE.lat - 0.075 }) < 20, `over ${it.lon}, ${it.lat}`)
    near(it.heightM, 7500, 10, 'height')
    nearAngle(it.headingDeg, 0, 0.1, 'heading')
    near(it.pitchDeg, -42, 0.1, 'pitch')
    assert.deepEqual(await litViews(page), [])
    check.sample(3)
    // The buttons change the distance by 0.55 and stop at 60 m and at 2,000 km. Straight down, distance is height.
    const over = (rangeM: number) => on(page, (t, [lon, lat, rangeM]) => t.lookAt({ lon, lat }, { headingDeg: 0, pitchDeg: -90, rangeM }), [CENTRE.lon, CENTRE.lat, rangeM] as const)
    const steps: [number, '#btnZoomIn' | '#btnZoomOut', number][] = [
      [2000, '#btnZoomIn', 1100], [2000, '#btnZoomOut', 3636], [112, '#btnZoomIn', 61.6], [100, '#btnZoomIn', 60], [60, '#btnZoomIn', 60], [1_000_000, '#btnZoomOut', 1_818_000], [1_200_000, '#btnZoomOut', 2_000_000],
    ]
    for (const [from, button, to] of steps) {
      await over(from)
      await click(page, button)
      await moved(page, `${button} from ${from} m`)
      near((await camera(page)).heightM, to, Math.max(1.5, to * 0.012), `${button} from ${from} m`)
      check.sample()
    }
  })

  await check.row('P-D01', async () => {
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#viewButtons button')].map((b) => b.dataset['view'])), VIEWS)
    const poses: Record<string, [{ lon: number; lat: number }, number, number, number]> = {
      Airport: [CENTRE, 0, -48, 8500], 'Top-down': [CENTRE, 0, -90, 9000], Airspace: [CENTRE, 0, -35, 90_000], 'Terminal 1': [TERMINAL, 30, -52, 1150],
    }
    for (const [name, pose] of Object.entries(poses)) {
      await click(page, `#viewButtons button[data-view="${name}"]`)
      await until(page, name, () => litViews(page), [name])
      await moved(page, name)
      await looksAt(page, name, ...pose)
      check.sample()
    }
    // One for each runway end: 950 m before the threshold, 150 m up, along the runway, 9 degrees down.
    for (const end of kmsp().runwayEnds) {
      const name = `Rwy ${end.name}`
      await click(page, `#viewButtons button[data-view="${name}"]`)
      await until(page, name, () => litViews(page), [name])
      await moved(page, name)
      const it = await camera(page)
      assert.ok(metresBetween(it, move(at(end.threshold), end.trueBearingDeg + 180, 950)) < 25, `${name}: over ${it.lat}, ${it.lon}`)
      near(it.heightM, 150, 5, `${name}: height`)
      nearAngle(it.headingDeg, end.trueBearingDeg, 0.3, `${name}: heading`)
      near(it.pitchDeg, -9, 0.3, `${name}: pitch`)
      check.sample()
    }
  })

  await check.row('P-F01', async () => {
    await unfocus(page)
    for (const [i, name] of VIEWS.slice(0, 9).entries()) {
      await press(page, String(i + 1))
      // Close-up is a step to the next aircraft, not a place: it lights nothing.
      await until(page, `key ${i + 1}`, () => litViews(page), name === 'Close-up' ? [] : [name])
      if (name === 'Close-up') { assert.equal(await following(page), true); await press(page, 'Escape', 'Escape') }
      check.sample()
    }
    await press(page, '0')
    await holds(page, '0 is no view', () => litViews(page), ['Rwy 17'])
    // A view that frames a place lets go of the aircraft; the details stay, small.
    await select(page, A1)
    await press(page, 'f')
    await until(page, 'following', () => following(page), true)
    await press(page, '1')
    await until(page, 'a view ends Follow', async () => [await following(page), await panelId(page), await litViews(page)], [false, A1, ['Airport']])
    await press(page, 'Escape')
    check.sample(2)
  })

  await check.row('P-D03', async () => {
    await press(page, '1')
    await moved(page, 'Airport')
    await holds(page, 'lit until the camera is moved', () => litViews(page), ['Airport'], 5000)
    await drag(page, { x: 80, y: 0 })
    await until(page, 'a drag', () => litViews(page), [])
    await press(page, '2')
    await until(page, 'another', () => litViews(page), ['Top-down'])
    await moved(page, 'Top-down')
    const { x, y } = await middle(page)
    await page.mouse.move(x, y)
    await wheel(page, -100)
    await until(page, 'the wheel', () => litViews(page), [])
    await atRest(page)
    check.sample(3)
  })

  await check.row('P-D07', async () => {
    const chip = () => shown(page, '#backChip'), place = (km: number, heightM: number) =>
      on(page, (t, [lon, lat, heightM]) => t.setCamera({ lon, lat, heightM, headingDeg: 0, pitchDeg: -45 }), [CENTRE.lon + km / (111.32 * Math.cos(CENTRE.lat * rad)), CENTRE.lat, heightM] as const)
    for (const [km, heightM, far] of [[29.5, 2000, false], [30.5, 2000, true], [0, 14_800, false], [0, 15_200, true], [29.5, 14_800, false]] as const) {
      await place(km, heightM)
      await until(page, `${km} km away, ${heightM} m up`, chip, far)
      await holds(page, `${km} km away, ${heightM} m up`, chip, far)
      assert.ok(metresBetween(await camera(page), { lon: CENTRE.lon + km / (111.32 * Math.cos(CENTRE.lat * rad)), lat: CENTRE.lat }) < 10, 'and the camera is still there')
      check.sample()
    }
    // Airspace is meant to be far out. The chip comes when the user moves on from there.
    await press(page, '3')
    await moved(page, 'Airspace')
    await holds(page, 'in Airspace', chip, false)
    await drag(page, { x: 60, y: 0 })
    await until(page, 'after a drag', chip, true)
    // Nor while following something far away: P2 is 54 km out.
    await select(page, P2)
    await moved(page, 'flying to P2')
    await until(page, 'beside P2', chip, true)
    await press(page, 'f')
    await until(page, 'following P2', async () => [await following(page), await chip()], [true, false])
    await press(page, 'Escape')
    await until(page, 'let go', chip, true)
    assert.equal(await text(page, '#btnBack'), '← Back to MSP')
    await click(page, '#btnBack')
    await until(page, 'back', async () => [await litViews(page), await chip()], [['Airport'], false], 5000)
    await moved(page, 'back')
    await looksAt(page, 'back', CENTRE, 0, -48, 8500)
    check.sample(5)
  })

  await check.row('P-F13', async () => {
    const views = '#viewButtons button', where = () => focused(page)
    await press(page, 'Escape')
    await focus(page, `${views}[data-view="Airport"]`)
    assert.deepEqual(await tabStops(page, views), ['Airport'])
    const along: [string, string][] = [['ArrowRight', 'Top-down'], ['ArrowLeft', 'Airport'], ['ArrowLeft', 'Airport'], ['End', 'Rwy 35'], ['ArrowRight', 'Rwy 35'], ['Home', 'Airport']]
    for (const [key, name] of along) {
      await press(page, key)
      assert.equal(await where(), name, key)
      assert.deepEqual(await tabStops(page, views), [name], 'one Tab stop, the button with the focus')
      check.sample()
    }
    // Up and Down go to the nearest button of the next row, wherever the layout has put the rows.
    const boxes = await page.evaluate((s) => [...document.querySelectorAll<HTMLElement>(s)].map((b) => { const r = b.getBoundingClientRect(); return { name: b.dataset['view']!, top: r.top, x: r.left + r.width / 2 } }), views)
    const vertical = (name: string, dir: 1 | -1): string => {
      const me = boxes.find((b) => b.name === name)!, beyond = boxes.filter((b) => (b.top - me.top) * dir > 2)
      if (!beyond.length) return name
      const next = Math.min(...beyond.map((b) => (b.top - me.top) * dir))
      return beyond.filter((b) => (b.top - me.top) * dir - next < 2).sort((a, b) => Math.abs(a.x - me.x) - Math.abs(b.x - me.x))[0]!.name
    }
    let name = 'Airport'
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp'] as const) {
      name = vertical(name, key === 'ArrowDown' ? 1 : -1)
      await press(page, key)
      assert.equal(await where(), name, `${key} to ${name}`)
      check.sample()
    }
    assert.deepEqual(await litViews(page), ['Airport'], 'moving the focus opens nothing')
    await press(page, 'ArrowRight', 'Enter')
    await until(page, 'Enter opens it', () => litViews(page), ['Top-down'])
    // The cameras' group works the same way.
    const demos = '#blk-demos button'
    await openGroup(page, 'demos')
    assert.equal((await tabStops(page, demos)).length, 1)
    await focus(page, (await tabStops(page, demos)).map((id) => `#${id}`)[0]!)
    await press(page, 'Home')
    const first = await where()
    await press(page, 'End')
    assert.notEqual(await where(), first)
    assert.equal((await tabStops(page, demos)).length, 1)
    check.sample(2)
  })
})

acceptance('VIEW-10', 'the mouse moves the map, and the wheel stops at 12 m and 2,500 km', { samples: 9, browser: true, timeoutMs: 200_000 }, async (check) => {
  // A small window: every one of these frames is drawn.
  const { page } = await openViewer(check, { sources: skySources(() => [], () => []).sources }, { width: 640, height: 400 })
  // Drawn before it is taken hold of: where no ground is loaded yet, Cesium turns the head instead of moving the map.
  const start = async (heightM = 4000, pitchDeg = -60) => {
    await on(page, (t, [lon, lat, heightM, pitchDeg]) => t.setCamera({ lon, lat, heightM, headingDeg: 20, pitchDeg }), [CENTRE.lon, CENTRE.lat, heightM, pitchDeg] as const)
    await advance(page, 50, { drawEvery: 1 })
    await on(page, (t) => t.settled())
    await advance(page, 50, { drawEvery: 1 })
  }
  const { x, y } = await middle(page), under = (dx = 0, dy = 0) => on(page, (t, point) => { const at = t.groundAt(point); return at && { lon: at[0], lat: at[1] } }, { x: x + dx, y: y + dy })
  await check.row('P-D05', async () => {
    // Left: the ground under the pointer goes with it. Height and direction stay.
    await start()
    const before = await camera(page), grabbed = await under()
    await drag(page, { x: 60, y: 40 })
    const after = await camera(page), moved = await under(60, 40)
    assert.ok(grabbed && moved)
    assert.ok(metresBetween(grabbed, moved) < 120, `the ground under the pointer slipped ${metresBetween(grabbed, moved)} m`)
    assert.ok(metresBetween(before, after) > 250, 'the camera has moved')
    near(after.heightM, before.heightM, 60, 'height')
    nearAngle(after.headingDeg, before.headingDeg, 1, 'heading')
    near(after.pitchDeg, before.pitchDeg, 1, 'pitch')
    check.sample(2)
    // The wheel: up is nearer, down is farther.
    await page.mouse.move(x, y)
    await start()
    for (let i = 0; i < 3; i++) await wheel(page, -120)
    await advance(page, 500, { drawEvery: 4 })
    const nearer = await camera(page)
    assert.ok(nearer.heightM < 3600, `the wheel up: ${nearer.heightM} m`)
    for (let i = 0; i < 6; i++) await wheel(page, 120)
    await advance(page, 500, { drawEvery: 4 })
    assert.ok((await camera(page)).heightM > nearer.heightM + 400, 'the wheel down')
    check.sample(2)
    // Right: nearer one way and farther the other, without turning.
    const heights: number[] = []
    for (const dy of [70, -70]) {
      await start()
      await drag(page, { x: 0, y: dy }, 'right')
      const it = await camera(page)
      heights.push(it.heightM)
      nearAngle(it.headingDeg, 20, 1, 'a right drag does not turn')
      near(it.pitchDeg, -60, 1.5, 'nor tilt')
    }
    assert.ok(Math.min(...heights) < 3700 && Math.max(...heights) > 4300, `right drag: ${heights.join(' and ')} m`)
    check.sample()
    // Middle, or Ctrl and left: tilts with up and down, turns with left and right.
    for (const how of ['middle', 'Control'] as const) {
      await start()
      if (how === 'Control') await page.keyboard.down('Control')
      await drag(page, { x: 0, y: -60 }, how === 'middle' ? 'middle' : 'left')
      const tilted = await camera(page)
      assert.ok(Math.abs(tilted.pitchDeg + 60) > 4, `${how}: pitch ${tilted.pitchDeg}`)
      await start()
      await drag(page, { x: 80, y: 0 }, how === 'middle' ? 'middle' : 'left')
      if (how === 'Control') await page.keyboard.up('Control')
      const turned = await camera(page)
      assert.ok(Math.abs(((turned.headingDeg - 20 + 540) % 360) - 180) > 4, `${how}: heading ${turned.headingDeg}`)
      check.sample()
    }
  })
  await check.row('P-D13', async () => {
    // As far as the wheel goes: turned until ten more turns change nothing.
    const toEnd = async (deltaY: number): Promise<number> => {
      let height = (await camera(page)).heightM
      for (let round = 0; round < 25; round++) {
        for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, deltaY); await advance(page, 34, { drawEvery: 1 }) }
        await advance(page, 300, { drawEvery: 6 })
        const next = (await camera(page)).heightM
        if (Math.abs(next - height) < 0.002 * height) return next
        height = next
      }
      return height
    }
    await page.mouse.move(x, y)
    await start(300, -90)
    const low = await toEnd(-600)
    assert.ok(low >= 10 && low <= 16, `nearest: ${low} m, should be 12`)
    await start(1_200_000, -90)
    const high = await toEnd(600)
    assert.ok(high >= 2_350_000 && high <= 2_600_000, `farthest: ${high / 1000} km, should be 2,500`)
    check.sample(2)
  })
})

acceptance('VIEW-10', 'Close-up steps through what is on the surface: the moving first, the vehicle last', { samples: 9, browser: true }, async (check) => {
  const FAST = 'icao:a00031', SLOW = 'icao:a00032', PARKED = 'icao:a00033', AWAY = 'icao:a00034', TUG = 'icao:a00035'
  let empty = false
  const { page } = await openViewer(check, { sources: skySources((now) => empty ? [circling(now, { aircraftId: P2, nm: 29, bearing: 325, altBaroFt: 16_000 })] : [
    standing(now, { aircraftId: PARKED, nm: 0.4, bearing: 110, callsign: 'DAL33', typeCode: 'A320' }), rolling(now, { aircraftId: TUG, nm: 0.6, bearing: 200, heading: 0, groundSpeedKt: 22, callsign: 'OPS35', category: 'C1' }),
    rolling(now, { aircraftId: SLOW, nm: 0.5, bearing: 60, heading: 180, groundSpeedKt: 6, callsign: 'DAL32', typeCode: 'A320' }),
    rolling(now, { aircraftId: FAST, nm: 0.8, bearing: 300, heading: 90, groundSpeedKt: 17, callsign: 'DAL31', typeCode: 'A320' }),
    rolling(now, { aircraftId: AWAY, nm: 3.4, bearing: 180, heading: 180, groundSpeedKt: 20, callsign: 'DAL34', typeCode: 'A320' }), // on the ground, at another field
  ], () => []).sources })
  await check.row('P-D02', async () => {
    for (const [i, id] of [FAST, SLOW, PARKED, TUG, FAST, SLOW].entries()) {
      await press(page, '5')
      await until(page, `Close-up ${i + 1}`, async () => [await panelId(page), await following(page), await litViews(page)], [id, true, []])
      assert.equal(await page.evaluate(() => document.querySelector('#panel')?.classList.contains('chip-mode')), false, 'the details stay open')
      check.sample()
    }
    // It goes on from the one that is selected, however it was selected.
    await press(page, 'Escape')
    await select(page, PARKED)
    await press(page, '5')
    await until(page, 'the next after the selected', () => panelId(page), TUG)
    check.sample()
    // Nothing on the surface: the terminal.
    empty = true
    await until(page, 'all gone', async () => (await rowIds(page)).filter((id) => id !== P2), [], 45_000)
    await press(page, '5')
    await moved(page, 'the terminal')
    assert.deepEqual([await panelId(page), await following(page)], [undefined, false])
    await looksAt(page, 'the terminal', TERMINAL, 30, -35, 700)
    check.sample(2)
  })
})

// All that a key could change, without what is typed. A move under way is part of it.
const everything = (page: Page) => on(page, (t) => {
  const { ui, ...rest } = t.snapshot(), { search: _, ...others } = ui
  return JSON.parse(JSON.stringify({ ...others, replay: rest.replay ?? null, moving: t.camera().moving, film: t.film()?.camera ?? null })) as Record<string, unknown>
})

acceptance('VIEW-10', 'keys for the selected aircraft, the list, the search and the type picker', { samples: 55, browser: true, timeoutMs: 170_000 }, async (check) => {
  let gone: string | undefined
  const { page } = await openViewer(check, { sources: skySources((now) => [...sky(now), ...crowd(now, 22)].filter(({ aircraftId }) => aircraftId !== gone)).sources })
  const all = [...LIST, ...Array.from({ length: 22 }, (_, i) => crowdId(i))] // 30 rows
  await until(page, 'the list', () => rowIds(page), all)
  const at = (index: number) => all[index]!
  const state = async () => [await panelId(page), await following(page)]

  await check.row('P-F12', async () => {
    await focus(page, '#search')
    await press(page, 'ArrowDown')
    assert.equal(await focused(page), at(0), 'Down from the search box')
    const steps: [string, number][] = [['ArrowDown', 1], ['ArrowDown', 2], ['ArrowUp', 1], ['PageDown', 9], ['PageDown', 17], ['PageUp', 9], ['End', 29], ['ArrowDown', 29], ['PageDown', 29], ['PageUp', 21], ['Home', 0], ['ArrowUp', 0], ['PageUp', 0], ['PageDown', 8]]
    for (const [key, index] of steps) {
      await press(page, key)
      assert.equal(await focused(page), at(index), `${key} to row ${index}`)
      assert.deepEqual(await tabStops(page, '#acList .row'), [at(index)])
      check.sample()
    }
    assert.ok(await page.evaluate(() => { const row = document.activeElement!.getBoundingClientRect(), box = document.querySelector('#acList')!.getBoundingClientRect(); return row.top >= box.top - 1 && row.bottom <= box.bottom + 1 }), 'the row is scrolled into view')
    assert.equal(await panelId(page), undefined, 'moving the focus selects nothing')
    await press(page, 'Enter')
    await until(page, 'Enter', state, [at(8), false])
    await press(page, 'ArrowUp', 'Space')
    await until(page, 'Space', state, [at(7), false])
    assert.equal(await focused(page), at(7), 'the focus stays in the list')
    check.sample(4)
  })

  await check.row('P-D12', async () => {
    // Chosen in the list: selected, and the camera flies there, keeping its direction. 2,000 m from one in the air, 240 m on the ground.
    await on(page, (t) => t.setCamera({ lon: -93.3, lat: 44.7, heightM: 9000, headingDeg: 60, pitchDeg: -40 }))
    for (const [id, rangeM] of [[A2, 2000], [G2, 240]] as const) {
      await select(page, id)
      await moved(page, id)
      near(await on(page, (t, id) => t.aircraft(id as AircraftId)!.distanceM, id), rangeM, 0.2 * rangeM, `${id}: how near`)
      const it = await camera(page)
      nearAngle(it.headingDeg, 60, 1, `${id}: heading`)
      near(it.pitchDeg, -32, 1, `${id}: pitch`)
      check.sample()
    }
    // On the map: selected, and the camera stays where it is.
    await press(page, 'Escape', '3')
    await moved(page, 'Airspace')
    const point = (id: string) => on(page, (t, id) => t.aircraft(id as AircraftId)?.screen, id)
    const clickOn = async (id: string) => {
      const p = await point(id)
      assert.ok(p, `${id} is on the screen`)
      await page.mouse.click(p.x, p.y)
    }
    const from = await camera(page)
    await clickOn(D1)
    await until(page, 'a click on the map', state, [D1, false])
    const to = await camera(page)
    assert.ok(metresBetween(from, to) < 1 && Math.abs(from.heightM - to.heightM) < 1, 'a click on the map does not move the camera')
    check.sample()
    // Another one selected, or none, ends Follow.
    await press(page, 'f')
    await until(page, 'following', state, [D1, true])
    await press(page, '3')
    await moved(page, 'Airspace again')
    await clickOn(D1)
    await press(page, 'f')
    await until(page, 'following D1', state, [D1, true])
    await click(page, row(A1))
    await until(page, 'another from the list', state, [A1, false])
    await press(page, 'f')
    await until(page, 'following A1', state, [A1, true])
    await advance(page, 2000)
    const empty = await on(page, (t) => {
      const r = t.freeArea()
      for (let y = r.y + 30; y < r.y + r.height - 30; y += 23) for (let x = r.x + 30; x < r.x + r.width - 30; x += 37) {
        if (t.groundAt({ x, y }) && [-8, 0, 8].every((d) => !t.pick({ x: x + d, y }) && !t.pick({ x, y: y + d }))) return { x, y }
      }
      return undefined
    })
    assert.ok(empty, 'there is empty map somewhere')
    await page.mouse.click(empty.x, empty.y)
    await until(page, 'a click on nothing', state, [undefined, false])
    check.sample(2)
    // Gone from the traffic: no longer selected.
    await click(page, row(crowdId(3)))
    await press(page, 'f')
    await until(page, 'following one that will go', state, [crowdId(3), true])
    gone = crowdId(3)
    await until(page, 'it has gone', state, [undefined, false], 45_000)
    gone = undefined
    await until(page, 'it is back', () => rowIds(page), all, 6000)
    await holds(page, 'and not selected again', state, [undefined, false])
    check.sample(2)
  })

  await check.row('P-F04', async () => {
    await fill(page, '#search', '')
    await focus(page, row(at(0)))
    await unfocus(page)
    for (const [key, index] of [[']', 0], [']', 1], ['[', 0], ['[', 29], [']', 0]] as const) {
      await press(page, key)
      await until(page, `${key} to row ${index}`, state, [at(index), false])
      check.sample()
    }
    await moved(page, 'it flies there')
    near(await on(page, (t, id) => t.aircraft(id as AircraftId)!.distanceM, at(0)), 2000, 400, 'how near')
    await press(page, 'f', ']')
    await until(page, 'Follow is kept', state, [at(1), true])
    await press(page, '[', '[')
    await until(page, 'also round the end', state, [at(29), true])
    // Only through what the list shows.
    await press(page, 'Escape', 'Escape')
    await fill(page, '#search', 'DAL')
    await until(page, 'a search', () => rowIds(page), [LIST[0], LIST[3], LIST[5]])
    await unfocus(page)
    await press(page, '[')
    await until(page, '[ with nothing selected takes the last', () => panelId(page), LIST[5])
    await press(page, ']')
    await until(page, 'and wraps in the search', () => panelId(page), LIST[0])
    await fill(page, '#search', '')
    await unfocus(page)
    await press(page, 'Escape')
    check.sample(5)
  })

  await check.row('P-F03', async () => {
    await press(page, 'f')
    await holds(page, 'F with nothing selected', state, [undefined, false])
    await select(page, A1)
    await unfocus(page)
    for (const [key, on] of [['f', true], ['F', false], ['f', true]] as const) {
      await press(page, key)
      await until(page, `${key}`, state, [A1, on])
      check.sample()
    }
    assert.equal(await on(page, (t) => t.camera().following), A1)
    await press(page, 'f')
  })

  await check.row('P-F02', async () => {
    await fill(page, '#search', 'abc')
    await unfocus(page)
    await press(page, '/')
    assert.deepEqual([await focused(page), await value(page, '#search'), await page.evaluate(() => { const s = document.querySelector<HTMLInputElement>('#search')!; return [s.selectionStart, s.selectionEnd] })], ['#search', 'abc', [0, 3]])
    await press(page, 'x')
    assert.equal(await value(page, '#search'), 'x', 'typing replaces it')
    await press(page, '/')
    assert.equal(await value(page, '#search'), 'x/', 'in the box it is a letter')
    await fill(page, '#search', '')
    check.sample(2)
  })

  // Never while typing, never with Ctrl, Alt or Cmd.
  await openGroup(page, 'filters')
  await click(page, '#tfBtn')
  await advance(page, 2000)
  for (const box of ['#search', '#tfSearch']) {
    await fill(page, box, '')
    await focus(page, box)
    const before = await everything(page)
    await page.keyboard.type('1f5[]n?/uhrtcdHFNU')
    assert.equal(await value(page, box), '1f5[]n?/uhrtcdHFNU', `${box} gets the letters`)
    await advance(page, 300)
    assert.deepEqual(await everything(page), before, `typing in ${box} does nothing else`)
    await fill(page, box, '')
    check.sample()
  }
  await press(page, 'Escape')
  await unfocus(page)
  const calm = await everything(page)
  for (const chord of ['Control+1', 'Alt+2', 'Meta+3', 'Control+u', 'Alt+n', 'Control+]', 'Meta+/']) {
    // Through the page's own listeners only: the browser has its own use for some of these.
    await page.evaluate((chord) => {
      const [modifier, key] = chord.split('+') as [string, string]
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ctrlKey: modifier === 'Control', altKey: modifier === 'Alt', metaKey: modifier === 'Meta' }))
    }, chord)
    await advance(page, 100)
    assert.deepEqual([await everything(page), await focused(page)], [calm, 'BODY'], chord)
    check.sample()
  }

  await check.row('P-F14', async () => {
    const active = () => page.evaluate(() => { const el = [...document.querySelectorAll<HTMLElement>('#tfList [role=option]')], i = el.findIndex((o) => o.classList.contains('act')); return [i, el.length] })
    await focus(page, '#tfBtn')
    await press(page, 'Enter')
    await until(page, 'open', async () => [await shown(page, '#tfPanel'), await focused(page), await attribute(page, '#tfBtn', 'aria-expanded')], [true, '#tfSearch', 'true'])
    const [first, count] = await active()
    assert.equal(first, 0)
    assert.ok(count! >= 12)
    for (const [key, index] of [['ArrowDown', 1], ['ArrowDown', 2], ['ArrowUp', 1], ['Home', 0], ['ArrowUp', count! - 1], ['ArrowDown', 0], ['End', count! - 1]] as const) {
      await press(page, key)
      assert.deepEqual(await active(), [index, count], key)
      check.sample()
    }
    // With something typed, Home and End belong to the text.
    await fill(page, '#tfSearch', 'CRJ')
    await until(page, 'from the top', async () => (await active())[0], 0)
    await press(page, 'ArrowDown', 'Home')
    assert.equal((await active())[0], 1)
    await press(page, 'Enter')
    await until(page, 'Enter chooses the active one', async () => [await text(page, '#tfBtn'), await rowIds(page), await focused(page)], ['Type: CRJ9', [A1, D1], '#tfSearch'])
    await press(page, 'Enter')
    await until(page, 'and again takes it away', () => text(page, '#tfBtn'), 'Type: Any')
    await press(page, 'Escape')
    await until(page, 'Esc closes only the picker', async () => [await shown(page, '#tfPanel'), await focused(page), await panelId(page)], [false, '#tfBtn', A1])
    check.sample(4)
  })
})

acceptance('VIEW-10', 'help, lighting, and Esc: the first that applies', { samples: 18, browser: true }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources().sources })
  const state = async () => ({ hidden: await page.evaluate(() => document.body.classList.contains('hud-hidden')), help: await shown(page, '#help'), pop: await shown(page, '#pop'), search: await value(page, '#search'), follows: await following(page), selected: await panelId(page) })
  await check.row('P-F10', async () => {
    await press(page, '?')
    await until(page, 'opens', async () => [await shown(page, '#help'), await attribute(page, '#help', 'data-mode'), await focused(page)], [true, 'help', '#helpOk'])
    await press(page, '?')
    await until(page, 'and closes', () => shown(page, '#help'), false)
    // It takes the place of a pop-up.
    await openGroup(page, 'links')
    await until(page, 'a pop-up', () => attribute(page, '#pop', 'data-for'), 'links')
    await press(page, '?')
    await until(page, 'help instead', async () => [await shown(page, '#help'), await shown(page, '#pop')], [true, false])
    await press(page, '?')
    check.sample(4)
  })
  await check.row('P-F07', async () => {
    await openGroup(page, 'layers')
    const lighting = async () => [await attribute(page, '#btnNight', 'data-mode'), await text(page, '#btnNight'), await on(page, (t) => t.scene().lighting)]
    assert.deepEqual(await lighting(), ['auto', 'Lighting: Auto sky', 'auto'])
    for (const [key, mode, words] of [['n', 'day', 'Lighting: Day'], ['N', 'night', 'Lighting: Night'], ['n', 'auto', 'Lighting: Auto sky']] as const) {
      await press(page, key)
      await until(page, mode, lighting, [mode, words, mode])
      check.sample()
    }
  })
  await check.row('P-F11', async () => {
    const base = { hidden: false, help: false, pop: false, search: '', follows: true, selected: A1 as string | undefined }
    const following = async () => { await click(page, row(A1)); await unfocus(page); await press(page, 'f'); await until(page, 'following A1', state, base) }
    const esc = async (what: string, want: Partial<typeof base>) => { await press(page, 'Escape'); await until(page, `Esc: ${what}`, state, { ...base, ...want }); check.sample() }
    await following()
    // A hidden HUD: only that comes back.
    await press(page, 'u')
    await until(page, 'hidden', async () => (await state()).hidden, true)
    await esc('brings the HUD back', {})
    await press(page, '?')
    await until(page, 'help', async () => (await state()).help, true)
    await esc('closes the help', {})
    await click(page, '#rail .grp-h[data-open="links"]')
    await until(page, 'pop-up', async () => (await state()).pop, true)
    await esc('closes the pop-up', {})
    // Help over a search that is being typed: the help goes first.
    await fill(page, '#search', 'dal')
    await until(page, 'typing', state, { ...base, search: 'dal' })
    await esc('clears the search', {})
    assert.equal(await focused(page), '#search', 'and stays in the box')
    await esc('ends Follow, also from the empty box', { follows: false })
    await esc('clears the selection', { follows: false, selected: undefined })
    await esc('then leaves the box', { follows: false, selected: undefined })
    assert.equal(await focused(page), 'BODY')
    // A search that is not being typed is not cleared by it.
    await following()
    await fill(page, '#search', 'dal')
    await unfocus(page)
    await esc('leaves a search that is not being typed', { search: 'dal', follows: false })
    await fill(page, '#search', '')
    await unfocus(page)
    await press(page, 'Escape', 'Escape')
    await until(page, 'nothing left', state, { ...base, follows: false, selected: undefined })
    check.sample(3)
  })
})

const visibleChrome = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-chrome], .brand, #status, #clock, #side, #rail, #list, #search, #panel, #credits, #navctl')]
  .filter((el) => !el.contains(document.querySelector('#hudToggle')) && !el.contains(document.querySelector('#chips')) && el.id !== 'hudToggle')
  .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !el.closest('[hidden]') && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) }).map((el) => el.id || el.className))

acceptance('VIEW-10', 'hiding the HUD: what goes, what stays, and which keys bring it back', { samples: 26, browser: true, timeoutMs: 170_000 }, async (check) => {
  const { page } = await openViewer(check, { simulate: 'rush', seed: 7 })
  await advance(page, 8000)
  const hidden = () => page.evaluate(() => document.body.classList.contains('hud-hidden'))
  const back = async () => { if (await hidden()) await press(page, 'u'); await until(page, 'the HUD is back', hidden, false) }
  // An aircraft on the surface, near enough to be a model with a ring; and the camera low enough for taxi lines.
  const ground = await eventually(page, 'something is on the surface', () => on(page, (t) => t.drawn().find((id) => t.aircraft(id)?.onSurface)), (id) => id !== undefined, 60_000)
  const onMap = () => on(page, (t) => {
    const all = t.drawn().map((id) => t.aircraft(id)!)
    return {
      drawn: all.length > 0, labels: t.labels().some(({ opacity }) => opacity > 0), trails: all.some((a) => a.trail || a.streak), stems: all.some((a) => a.stem), rings: all.some((a) => a.ring), outlines: all.some((a) => a.model?.outline),
      lines: t.placed('taxi-line').some((p) => p.shown), signs: ['gate', 'sign-taxiway', 'sign-runway'].some((kind) => t.placed(kind).some((p) => p.shown)),
    }
  })
  const bare = { drawn: true, labels: false, trails: false, stems: false, rings: false, outlines: false, lines: false, signs: false }

  await check.row('P-E21', async () => {
    await on(page, (t, id) => t.lookAt(id, { headingDeg: 0, pitchDeg: -50, rangeM: 500 }), ground!)
    await on(page, (t) => t.settled())
    await until(page, 'all of it is there first', onMap, { drawn: true, labels: true, trails: true, stems: true, rings: true, outlines: true, lines: true, signs: true }, 6000)
    // With the help open, then with a pop-up open: both close, and do not come back.
    for (const [key, box] of [['?', '#help'], ['', '#pop']] as const) {
      if (key) await press(page, key)
      else { await page.setViewportSize({ width: 1000, height: 800 }); await click(page, '#rail .grp-h[data-open="layers"]') }
      await until(page, `${box} is open`, () => shown(page, box), true)
      await press(page, 'u')
      await until(page, `hidden, ${box} closed`, async () => [await hidden(), await shown(page, box), await focused(page), await text(page, '#hudToggle')], [true, false, '#hudToggle', 'Show HUD'])
      await until(page, 'nothing but the aircraft', onMap, bare)
      await press(page, 'u')
      await until(page, 'back', async () => [await hidden(), await shown(page, box), await focused(page)], [false, false, '#hideHud'])
      check.sample(4)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await until(page, 'all of it is back', onMap, { drawn: true, labels: true, trails: true, stems: true, rings: true, outlines: true, lines: true, signs: true }, 6000)
    check.sample()
    // While hidden these bring it back first, and then do their own work. Esc stops there.
    await click(page, `#acList .row[data-id="${ground}"]`)
    await unfocus(page)
    await press(page, 'u', 'Escape')
    await until(page, 'Esc', async () => [await hidden(), await panelId(page)], [false, ground])
    await press(page, 'u', '?')
    await until(page, '?', async () => [await hidden(), await shown(page, '#help')], [false, true])
    await press(page, '?', 'u', '/')
    await until(page, '/', async () => [await hidden(), await focused(page)], [false, '#search'])
    check.sample(3)
    // The others work and leave it hidden.
    await unfocus(page)
    await press(page, 'u', '2', 'n')
    await until(page, '2 and N', async () => [await hidden(), await on(page, (t) => { const { ui } = t.snapshot(); return [ui.activeView, ui.lighting] })], [true, ['Top-down', 'day']])
    await press(page, 'f')
    await until(page, 'F', async () => [await hidden(), await on(page, (t) => t.snapshot().ui.following !== false)], [true, true])
    await press(page, ']')
    await until(page, ']', async () => [await hidden(), await on(page, (t, id) => { const { ui } = t.snapshot(); return ui.selected !== undefined && ui.selected !== id }, ground!)], [true, true])
    await back()
    await press(page, 'n', 'n', 'Escape', 'Escape')
    check.sample(2)
  })

  await check.row('P-F08', async () => {
    await unfocus(page)
    await press(page, 'U')
    await until(page, 'U hides', hidden, true)
    await press(page, 'u')
    await until(page, 'u shows', hidden, false)
    // A key that is held down counts once.
    for (let i = 0; i < 4; i++) await page.keyboard.down('u')
    await page.keyboard.up('u')
    await until(page, 'held down: once', hidden, true)
    await holds(page, 'held down: once', hidden, true, 300)
    await back()
    // The buttons do the same.
    await click(page, '#hideHud')
    await until(page, 'Hide HUD', async () => [await hidden(), await focused(page)], [true, '#hudToggle'])
    await click(page, '#hudToggle')
    await until(page, 'Show HUD', async () => [await hidden(), await focused(page)], [false, '#hideHud'])
    check.sample(4)
  })

  await check.row('P-E14', async () => {
    await openGroup(page, 'filters')
    await setBox(page, '#f-gnd', false)
    await setBox(page, '#f-veh', true)
    await advance(page, 1000)
    assert.ok((await visibleChrome(page)).length >= 6)
    const before = await on(page, (t) => t.snapshot().ui.filters), badge = await text(page, '#simChip')
    assert.equal(badge, 'SIMULATED TRAFFIC')
    await press(page, 'u')
    await until(page, 'the controls go', async () => [await hidden(), await visibleChrome(page)], [true, []])
    assert.ok(await shown(page, '#hudToggle'))
    assert.deepEqual([await shown(page, '#simChip'), await text(page, '#simChip')], [true, badge], 'made-up traffic keeps its badge')
    assert.deepEqual(await on(page, (t) => t.snapshot().ui.filters), before)
    // What the filters hide stays hidden; the free area is the whole window.
    assert.deepEqual(await on(page, (t) => t.drawn().filter((id) => { const a = t.aircraft(id)!; return a.onSurface && a.icon?.glyph !== 'vehicle' })), [])
    assert.deepEqual(await on(page, (t) => { const { x, y, width, height } = t.freeArea(); return [x, y, width, height] }), [0, 0, 1280, 800])
    await back()
    assert.deepEqual([await checked(page, '#f-gnd'), await checked(page, '#f-veh')], [false, true])
    await until(page, 'the controls are back', async () => (await visibleChrome(page)).length >= 6, true)
    check.sample(8)
  })
})

// ---------------------------------------------------------------- step 6: replay and flight search

const LANDS = 'icao:c00101', LEAVES = 'icao:c00102'
const recorded = () => recording(START - 90 * MIN, START - MIN, [
  { aircraftId: LANDS, direction: 'arrival', t: START - 60 * MIN, callsign: 'DAL511', registration: 'N511DL' }, { aircraftId: LEAVES, direction: 'departure', t: START - 25 * MIN, callsign: 'SWA612', registration: 'N612WN', typeCode: 'B738' },
], 5 * SEC)
const replaying = (page: Page) => shown(page, '#timeline')
const playhead = async (page: Page): Promise<Ms> => Number(await attribute(page, '#timeline', 'data-at'))

acceptance('VIEW-10', 'keys for the replay, its timeline and the flight search', { samples: 33, browser: true, step: 6, timeoutMs: 170_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources().sources, history: recorded() })
  await check.row('P-F05', async () => {
    await press(page, 'r')
    await until(page, 'R opens a replay', () => replaying(page), true, 8000)
    assert.equal(await page.evaluate(() => document.body.classList.contains('replaying')), true)
    await press(page, 'R')
    await until(page, 'and R goes back to live', () => replaying(page), false)
    check.sample(2)
    // With the HUD hidden it brings that back first.
    await press(page, 'u', 'r')
    await until(page, 'R with the HUD hidden', async () => [await page.evaluate(() => document.body.classList.contains('hud-hidden')), await replaying(page)], [false, true], 8000)
    check.sample()
    // Esc: a search being typed first (C-11), then the replay, then Follow and the selection.
    await fill(page, '#search', 'dal')
    await press(page, 'Escape')
    await until(page, 'Esc clears the search', async () => [await value(page, '#search'), await replaying(page)], ['', true])
    await press(page, 'Escape')
    await until(page, 'then leaves the replay', () => replaying(page), false)
    check.sample(2)
    await press(page, 'Escape')
    await unfocus(page)
  })

  await check.row('P-F15', async () => {
    await press(page, 'r')
    await until(page, 'a replay', () => replaying(page), true, 8000)
    const playing = () => attribute(page, '#timeline', 'data-playing').then((value) => value === 'true')
    await focus(page, '#tlHist')
    assert.equal(await playing(), true)
    await press(page, 'Space')
    await until(page, 'Space pauses', playing, false)
    const from = Number(await attribute(page, '#timeline', 'data-from')), to = Number(await attribute(page, '#timeline', 'data-to'))
    await holds(page, 'paused', () => playhead(page), await playhead(page), 2000)
    // It stops at both ends.
    const toEnd = async (key: 'PageUp' | 'PageDown', end: Ms): Promise<void> => {
      for (let i = 0; i < 12; i++) await press(page, key)
      await eventually(page, `${key} to the end`, () => playhead(page), (at) => Math.abs(at - end) <= 1, 8000)
      check.sample()
    }
    await toEnd('PageDown', to)
    await toEnd('PageUp', from)
    let want = from
    for (const [key, by] of [['PageDown', 10 * MIN], ['PageDown', 10 * MIN], ['ArrowLeft', -MIN], ['ArrowRight', MIN], ['ArrowRight', MIN], ['PageUp', -10 * MIN]] as const) {
      want += by
      await press(page, key)
      await eventually(page, `${key} moves it by ${by / MIN} min`, () => playhead(page), (at) => Math.abs(at - want) <= 1, 6000)
      check.sample()
    }
    assert.equal(await playing(), false, 'moving it does not start it')
    await press(page, 'Space')
    await until(page, 'Space plays', playing, true, 6000)
    // The slider says where it is.
    assert.equal(await attribute(page, '#tlHist', 'role'), 'slider')
    assert.match((await attribute(page, '#tlHist', 'aria-valuetext')) ?? '', /\d\d:\d\d/)
    check.sample(3)
    // Keys that are the page's own still work with the focus here.
    await press(page, 'r')
    await until(page, 'R from the timeline', () => replaying(page), false)
  })

  const open = () => page.evaluate(() => (document.querySelector('#flights') as HTMLDialogElement | null)?.open === true)
  const found = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#bookRows .flight-row')].map((r) => r.dataset['movement']))
  const landing = `${LANDS}.${START - 60 * MIN}.arrival`, leaving = `${LEAVES}.${START - 25 * MIN}.departure`
  await check.row('P-F09', async () => {
    for (const key of ['h', 'H']) {
      await unfocus(page)
      await press(page, key)
      await until(page, `${key} opens the search`, async () => [await open(), await focused(page), await found()], [true, '#bookQuery', [leaving, landing]], 6000)
      await press(page, 'Escape')
      await until(page, 'Esc closes it', open, false)
      check.sample(2)
    }
    // From a hidden HUD, and with what was typed before selected.
    await press(page, 'u', 'h')
    await until(page, 'H with the HUD hidden', async () => [await page.evaluate(() => document.body.classList.contains('hud-hidden')), await open()], [false, true])
    await fill(page, '#bookQuery', 'swa')
    await press(page, 'Escape', 'h')
    await until(page, 'the text is selected', () => page.evaluate(() => { const q = document.querySelector<HTMLInputElement>('#bookQuery')!; return [q.value, q.selectionStart, q.selectionEnd] }), ['swa', 0, 3])
    check.sample(2)
  })

  await check.row('P-F16', async () => {
    await fill(page, '#bookQuery', '')
    await until(page, 'both flights', found, [leaving, landing])
    // Typing does what typing does, and nothing behind the window happens.
    const before = await everything(page)
    await page.keyboard.type('1f5[]n?/uhrtcdHFNU')
    assert.equal(await value(page, '#bookQuery'), '1f5[]n?/uhrtcdHFNU')
    await advance(page, 300)
    assert.deepEqual(await everything(page), before)
    assert.ok(await open())
    await until(page, 'finds nothing', async () => [await found(), await text(page, '#bookSummary')], [[], 'No matching flights. Try a number or clear the filters.'])
    await click(page, '#bookReset')
    await until(page, 'cleared', async () => [await found(), await focused(page)], [[leaving, landing], '#bookQuery'])
    check.sample(3)
    for (const [key, where] of [['ArrowDown', leaving], ['ArrowDown', landing], ['ArrowDown', landing], ['ArrowUp', leaving], ['ArrowUp', '#bookQuery']] as const) {
      await press(page, key)
      assert.equal(await focused(page), where, key)
      check.sample()
    }
    // Keys on a row belong to the window too.
    await press(page, 'ArrowDown', 'u', '2', 'n')
    await advance(page, 300)
    assert.deepEqual(await everything(page), before, 'no shortcut works behind the window')
    await press(page, 'ArrowUp')
    await fill(page, '#bookQuery', 'n511')
    await until(page, 'one match', found, [landing])
    await press(page, 'Enter')
    await until(page, 'Enter opens the first', async () => [await open(), await attribute(page, '#clip', 'data-movement'), await attribute(page, '#timeline', 'data-rate')], [false, landing, '1'], 8000)
    check.sample(3)
  })
})

// ---------------------------------------------------------------- step 7: the cameras

acceptance('VIEW-10', 'keys for the Tour and the two cameras, and keys while one runs', { samples: 19, browser: true, step: 7, timeoutMs: 230_000 }, async (check) => {
  const open = await startBrowser(check)
  // Nothing arrives and nothing leaves: both cameras offer to wait.
  const quiet = await open(await serve(check, { sources: skySources((now) => sky(now).filter(({ aircraftId }) => ([V1, G2, P2] as string[]).includes(aircraftId)), () => []).sources }))
  const { page } = quiet
  const film = (page: Page) => attribute(page, '#demo', 'data-camera')
  await check.row('P-F06', async () => {
    for (const [key, button] of [['c', '#btnChase'], ['D', '#btnTakeoff']] as const) {
      const waits = () => attribute(page, button, 'data-state')
      await unfocus(page)
      await openGroup(page, 'demos')
      assert.equal(await waits(), 'idle')
      await press(page, key)
      await until(page, `${key} offers`, () => shown(page, '#blk-offer button[data-offer="watch"]'), true, 5000)
      await click(page, '#blk-offer button[data-offer="watch"]')
      await until(page, 'watching', async () => [await waits(), (await text(page, button))?.includes('Watching…')], ['watching', true])
      await unfocus(page)
      await press(page, key)
      await until(page, `${key} again stops the watch`, async () => [await waits(), await shown(page, '#pop')], ['idle', false])
      check.sample(3)
    }
    // Typed in a box they are letters.
    await focus(page, '#search')
    await page.keyboard.type('tcdTCD')
    await advance(page, 500)
    assert.deepEqual([await value(page, '#search'), await film(page), await shown(page, '#pop')], ['tcdTCD', undefined, false])
    check.sample()
    await page.context().close()

    const { page: busy } = await open(await serve(check, { simulate: 'rush', seed: 7 }))
    await advance(busy, 5000)
    const uiBefore = () => on(busy, (t) => t.snapshot().ui.activeView)
    await press(busy, '1')
    await moved(busy, 'Airport')
    // T: any key ends it except U and those with Ctrl, Alt or Cmd. T itself does too.
    for (const [key, ends] of [['t', true], ['x', true], ['u', false], ['Control', false]] as const) {
      await press(busy, 't')
      await until(busy, 'the Tour runs', () => film(busy), 'tour', 5000)
      await press(busy, key)
      if (ends) await until<string | undefined>(busy, `${key} ends the Tour`, () => film(busy), undefined, 5000)
      else {
        await holds(busy, `${key} does not end the Tour`, () => film(busy), 'tour')
        if (key === 'u') await press(busy, 'u') // with the HUD hidden, Esc would only bring that back
        await press(busy, 'Escape')
        await until<string | undefined>(busy, 'Esc ends it', () => film(busy), undefined, 5000)
      }
      if (await busy.evaluate(() => document.body.classList.contains('hud-hidden'))) await press(busy, 'u')
      await advance(busy, 2500)
      check.sample()
    }
    // C again, or Esc, ends Arrival Cam. U and N work while it runs; it goes on.
    await setQuietly(busy)
    await press(busy, 'c')
    await until(busy, 'Arrival Cam runs', () => film(busy), 'arrival', 8000)
    const lighting = await on(busy, (t) => t.scene().lighting)
    await press(busy, 'u', 'n')
    await until(busy, 'U and N work', async () => [await busy.evaluate(() => document.body.classList.contains('hud-hidden')), await film(busy), await on(busy, (t, was) => t.snapshot().ui.lighting !== was, lighting)], [true, 'arrival', true])
    await press(busy, 'u', 'n', 'n')
    await until(busy, 'shown again', () => busy.evaluate(() => document.body.classList.contains('hud-hidden')), false)
    assert.equal(await film(busy), 'arrival')
    await press(busy, 'Escape')
    await until<string | undefined>(busy, 'Esc ends it', () => film(busy), undefined, 5000)
    await advance(busy, 2500)
    assert.equal(await uiBefore(), 'Airport', 'the view is as it was')
    check.sample(4)
    for (const [key, camera] of [['C', 'arrival'], ['d', 'takeoff']] as const) {
      await press(busy, key)
      // A departure may be a minute away: then it offers to wait for one, and does.
      const now = await eventually(busy, `${key} starts, or offers`, async () => [await film(busy), await shown(busy, '#blk-offer button[data-offer="watch"]')], ([running, offers]) => running !== undefined || offers === true, 8000)
      if (now[0] === undefined) {
        await click(busy, '#blk-offer button[data-offer="watch"]')
        for (let waited = 0; waited < 300 && (await film(busy)) === undefined; waited += 5) await advance(busy, 5000, { frameMs: 100, serverStepMs: 1000 })
      }
      await until(busy, `${camera} runs`, () => film(busy), camera)
      await unfocus(busy)
      await press(busy, key)
      await until<string | undefined>(busy, `${key} again stops it`, () => film(busy), undefined, 5000)
      await advance(busy, 2500)
      check.sample(2)
    }
  })
})
const setQuietly = (page: Page): Promise<void> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
