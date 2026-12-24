// VIEW-14: reading back from the graphics card stalls drawing, so it happens for a pick and for nothing else; and picks
// are few. The mouse is a real one; the clock is held and moved on between its moves.
import assert from 'node:assert/strict'
import type { AircraftId, PositionReport } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, controlledSource, scenarioSource, testPack } from '../harness/index.ts'
import {
  START, act, advance, advanceUntil, batchOf, drawn, flightsOf, hex, movers, noErrors, openViewer, settled, skip, soon,
} from '../fixtures/frame-page.ts'
import type { Mover } from '../fixtures/frame-page.ts'

interface Reads { surface: number; own: number; picks: number }
type Counting = typeof globalThis & { ownReads?: number }
// The test counts too, at the browser's own functions, so that a counter that misses some cannot hide them.
const countReads = (page: Page): Promise<void> => page.evaluate(() => {
  const g = globalThis as Counting
  g.ownReads = 0
  for (const name of ['readPixels', 'getBufferSubData'] as const) {
    const real = WebGL2RenderingContext.prototype[name] as (...args: unknown[]) => void
    Object.assign(WebGL2RenderingContext.prototype, { [name](this: WebGL2RenderingContext, ...args: unknown[]) { g.ownReads!++; return real.apply(this, args) } })
  }
})
const reads = (page: Page): Promise<Reads> => page.evaluate(() => {
  const { readBacks, picks } = (viewerTest as TestSurface).counters()
  return { surface: readBacks, own: (globalThis as Counting).ownReads!, picks }
})
/** A point of the map with nothing in front of it, as near as possible to where it is wanted. */
const freePoint = async (page: Page, x: number, y: number): Promise<{ x: number; y: number }> => {
  const found = await page.evaluate(([wantX, wantY]) => {
    const points: { x: number; y: number }[] = []
    for (let px = 6; px < innerWidth; px += 8) for (let py = 6; py < innerHeight; py += 8) if (document.elementFromPoint(px, py)?.closest('#scene')) points.push({ x: px, y: py })
    return points.sort((a, b) => Math.hypot(a.x - wantX, a.y - wantY) - Math.hypot(b.x - wantX, b.y - wantY))[0]
  }, [x, y] as const)
  assert.ok(found, 'some of the map is free')
  return found
}

acceptance('VIEW-14', 'zooming and pointing on a rush hardly ever reads back from the graphics card', { browser: true, samples: 53, timeoutMs: 280_000 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'rush' }), { page } = opened
  await advance(page, 6_000, { frameMs: 100 })
  await settled(page)
  await countReads(page)
  const height = () => page.evaluate(() => (viewerTest as TestSurface).camera().heightM)
  const middle = await freePoint(page, 320, 200)
  await page.mouse.move(middle.x, middle.y)
  await advance(page, 600)             // the pick for the pointer that has come to rest
  // Every frame of the zoom: did a pick come while the camera moved?
  await page.evaluate(() => {
    const t = viewerTest as TestSurface, seen: { now: number; at: string; picks: number }[] = []
    const stop = t.frames.each((sample) => { seen.push({ now: sample.now, at: JSON.stringify([sample.camera.worldPosition, sample.camera.headingDeg, sample.camera.pitchDeg]), picks: t.counters().picks }) }, [])
    Object.assign(globalThis, { zoomFrames: { seen, stop } })
  })
  const before = await reads(page), from = await height()
  let turned = from
  for (let step = 0; step < 50; step++) {
    await page.mouse.wheel(0, step < 25 ? -100 : 100)
    await page.mouse.move(middle.x + step % 2, middle.y) // a hand on a wheel is never quite still
    await advance(page, 34, { drawEvery: 1 })
    if (step === 24) turned = await height()
    check.sample()
  }
  await advance(page, 1_000)           // it glides to rest, and one pick may follow
  const after = await reads(page), to = await height()
  assert.ok(turned < 0.8 * from && to > 1.2 * turned, `the wheel zooms in and out again: from ${from.toFixed(0)} m to ${turned.toFixed(0)} and ${to.toFixed(0)}`)
  assert.ok(after.surface - before.surface <= 2, `${after.surface - before.surface} read-backs in 50 zoom steps, at most 2`); check.sample()
  assert.ok(after.own - before.own <= 2, `${after.own - before.own} reads at the graphics card in 50 zoom steps, at most 2`); check.sample()
  const frames = await page.evaluate(() => {
    const { seen, stop } = (globalThis as unknown as { zoomFrames: { seen: { now: number; at: string; picks: number }[]; stop(): void } }).zoomFrames
    stop()
    return seen
  })
  assert.ok(frames.length >= 150, `${frames.length} frames`)
  frames.forEach((frame, i) => {
    if (i === 0 || frame.picks === frames[i - 1]!.picks) return
    let still = i
    while (still > 0 && frames[still - 1]!.at === frame.at) still--
    if (still === 0) return            // it had not moved since the test began to look
    assert.ok(frame.now - frames[still]!.now >= 60, `a pick ${(frame.now - frames[still]!.now).toFixed(0)} ms after the camera last moved, should be 80`)
  })

  // Five seconds of a pointer that never rests: a move every 33 ms.
  const STEP = 100 / 3, moves: { at: number; count: number }[] = [], began = await reads(page)
  for (let i = 0; i < 150; i++) {
    const { x, y } = { x: middle.x + 40 * Math.sin(i / 15), y: middle.y + 25 * Math.sin(i / 9) }
    await page.mouse.move(x, y)
    await advance(page, STEP, { drawEvery: 2 })
    const now = await reads(page)
    moves.push({ at: i * STEP, count: Math.max(now.surface - began.surface, now.own - began.own) })
  }
  const total = moves.at(-1)!.count
  assert.ok(total <= Math.ceil(5000 / 150) + 1, `${total} read-backs in 5 s of movement, at most one in 150 ms`); check.sample()
  await check.row('P-E01', () => {
    assert.ok(total >= 10, `the page keeps looking what is under the pointer: ${total} picks in 5 s`)
    const times = moves.filter((move, i) => move.count > (moves[i - 1]?.count ?? 0)).map(({ at }) => at)
    times.forEach((at, i) => { if (i) assert.ok(at - times[i - 1]! >= 150 - STEP - 1, `two picks ${(at - times[i - 1]!).toFixed(0)} ms apart`) })
  })
  const rest = await reads(page)
  await advance(page, 5_000, { frameMs: 50 }) // the pointer lies still and so does the camera
  const idle = (await reads(page)).own - rest.own
  assert.ok(idle <= Math.ceil(5000 / 150) + 1, `${idle} read-backs in 5 s of rest`)

  await check.row('P-C02', async () => {
    const look = async (heightM: number) => {
      await page.evaluate((h) => (viewerTest as TestSurface).setCamera({ heightM: h, pitchDeg: -90 }), heightM)
      await advance(page, 100)
      return page.evaluate(() => (viewerTest as TestSurface).scene())
    }
    // js/scene.js:40-48 of the old app: 1.3 up to 15 km, rising to 4 at 40 km.
    for (const [heightM, detail] of [[2_000, 1.3], [15_000, 1.3], [27_500, 2.65], [40_000, 4], [200_000, 4]] as const) {
      const scene = await look(heightM)
      assert.ok(Math.abs(scene.imageDetail - detail) <= 0.05, `image detail ${scene.imageDetail} from ${heightM / 1000} km, should be ${detail}`)
      assert.deepEqual([scene.smoothing, scene.depthPicking, scene.renderScale], ['fxaa', false, 1])
    }
    // On a screen with two pixels to each CSS pixel it must draw them all, and no more.
    const cdp = await page.context().newCDPSession(page)
    for (const ratio of [1, 2]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 400, deviceScaleFactor: ratio, mobile: false })
      await advance(page, 200, { drawEvery: 1, frameMs: 50 })
      const { css, px, scale } = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('#scene canvas')!
        return { css: [canvas.clientWidth, canvas.clientHeight], px: [canvas.width, canvas.height], scale: (viewerTest as TestSurface).scene().renderScale }
      })
      assert.deepEqual([px, scale], [css.map((size) => size * ratio), 1], `${ratio} pixels to each CSS pixel`)
    }
  })
  await noErrors(opened)
})

acceptance('VIEW-14', 'pointing and clicking find the aircraft that is there', { browser: true, samples: 12, timeoutMs: 170_000 }, async (check) => {
  const world = movers(), pack = testPack('kmsp'), scenario = createScenario('go-around', 7, pack, { startMs: START })
  const PARKED: Mover = { id: hex(1), callsign: 'PARKED1', typeCode: 'A320', category: 'A3', eastM: -3000, northM: 3000, track: 90, kt: 0 }
  const TAXI: Mover = { id: hex(2), callsign: 'TAXI2', typeCode: 'CRJ9', category: 'A3', eastM: -3000, northM: 5000, track: 90, kt: 8 }
  const AIR: Mover = { id: hex(3), callsign: 'HELI3', typeCode: 'EC35', category: 'A7', eastM: 12_000, northM: 9000, track: 90, kt: 40, heightFt: 5159 } // 6,000 ft above the sea
  const rows = (now: number): PositionReport[] => [PARKED, TAXI, AIR].map((m) => world.report(m, now - 500))
  const opened = await openViewer(check, { sources: [controlledSource((now) => batchOf(now, rows(now))).source, scenarioSource(scenario)], settings: { map: 'plain' } }), { page, server } = opened
  await advance(page, 6_000, { frameMs: 100 })

  const tip = () => page.evaluate(() => {
    const el = document.getElementById('tip')!
    const { left, top, right, bottom } = el.getBoundingClientRect()
    return el.checkVisibility() ? { id: el.getAttribute('data-id'), text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(), left, top, right, bottom } : undefined
  })
  /** Moves the camera so that the aircraft is at this place of the window, and gives back where it is. */
  const bring = async (id: AircraftId, to: { x: number; y: number }): Promise<{ x: number; y: number }> => {
    await page.evaluate((which) => (viewerTest as TestSurface).lookAt(which, { headingDeg: 0, pitchDeg: -89.9, rangeM: 1500 }), id)
    await advance(page, 100)
    await page.evaluate(([which, point]) => {
      const t = viewerTest as TestSurface, a = t.aircraft(which)!, under = t.groundAt(point), at = a.screen && t.groundAt(a.screen), { lon, lat, heightM } = t.camera()
      const nearer = a.distanceM / heightM // what is nearer than the ground moves further across the window
      if (under && at) t.setCamera({ lon: lon + (at[0] - under[0]) * nearer, lat: lat + (at[1] - under[1]) * nearer })
    }, [id, to] as const)
    await advance(page, 100)
    const there = (await drawn(page, id))?.screen
    assert.ok(there && Math.hypot(there.x - to.x, there.y - to.y) < 25, `${id} is at ${JSON.stringify(there)}, wanted ${JSON.stringify(to)}`)
    return there
  }
  const hover = async (point: { x: number; y: number }) => {
    await page.mouse.move(point.x, point.y)
    await advance(page, 300)
    return tip()
  }
  const middle = await freePoint(page, 320, 200)

  await check.row('P-E01', async () => {
    // The tip: symbol, name and type; then the group, the height when it flies, and the speed.
    const at = await bring(PARKED.id, middle), parked = await hover(at)
    assert.equal(parked?.id, PARKED.id, 'the tip names the parked one'); check.sample()
    assert.match(parked.text, /^• PARKED1 A320.*On ground · 0 kt$/); check.sample()
    assert.ok(Math.abs(parked.left - at.x - 16) <= 1.5 && Math.abs(parked.top - at.y - 16) <= 1.5, `16 px from the pointer: ${JSON.stringify([parked, at])}`); check.sample()
    assert.match((await hover(await bring(TAXI.id, middle)))?.text ?? '', /^• TAXI2 CRJ9.*On ground · 8 kt$/); check.sample()
    const flying = await hover(await bring(AIR.id, middle)), role = (await flightsOf(server)).flights.find((flight) => flight.aircraftId === AIR.id)!.role.value
    const group = { arriving: '↓ | Arriving', departing: '↑ | Departing', passing: '→ | Passing/local', ground: '', vehicle: '' }[role].split(' | ')
    assert.ok(flying?.text.startsWith(`${group[0]} HELI3 EC35`) && flying.text.endsWith(`${group[1]} · 6,000 ft · 40 kt`), `"${flying?.text}", ${role}`); check.sample()

    // Kept inside the window, at the bottom and at the right.
    let pushedBack = 0
    for (const [x, y, side] of [[320, 398, 'bottom'], [638, 200, 'right']] as const) {
      const point = await freePoint(page, x, y), edge = await hover(await bring(PARKED.id, point))
      assert.equal(edge?.id, PARKED.id, `a tip near the ${side}`)
      assert.ok(edge.left >= 0 && edge.top >= 0 && edge.right <= 640 && edge.bottom <= 400, `inside the window near the ${side}: ${JSON.stringify(edge)}`); check.sample()
      if (point.x + 16 + edge.right - edge.left > 640 || point.y + 16 + edge.bottom - edge.top > 400) pushedBack++
    }
    assert.ok(pushedBack > 0, 'at one side at least there was no room for the tip in its usual place')

    // Gone at once when the camera moves, and when the pointer leaves the map.
    const place = await bring(PARKED.id, middle)
    assert.ok(await hover(place))
    await page.mouse.wheel(0, 300)
    await advance(page, 60, { drawEvery: 1 })
    assert.equal(await tip(), undefined, 'the camera moves, so the tip goes'); check.sample()
    // The wheel goes on pushing for a while in real time, which held time does not wait for. It has ended when a camera that
    // was put low stays there. Far out it would seem to have ended: it goes no farther than 2,500 km.
    const height = () => page.evaluate(() => (viewerTest as TestSurface).camera().heightM)
    let drift = Infinity
    for (let i = 0; i < 60 && drift > 0.01; i++) {
      await page.evaluate((id) => (viewerTest as TestSurface).lookAt(id, { headingDeg: 0, pitchDeg: -89.9, rangeM: 1500 }), PARKED.id)
      const before = await height()
      await advance(page, 500, { drawEvery: 1 })
      drift = Math.abs(await height() - before)
    }
    assert.ok(drift <= 0.01, `the camera comes to rest after the wheel, and still moves ${drift} m`)
    const again = await bring(PARKED.id, middle)
    await page.mouse.move(again.x + 60, again.y)
    assert.ok(await hover(again))
    await act('leave the map', page.locator('#credits').hover())
    await advance(page, 100)
    assert.equal(await tip(), undefined, 'the pointer has left the map'); check.sample()

    // A click selects, one on the empty map clears.
    const selected = () => page.evaluate(() => { const panel = document.getElementById('panel')!; return panel.checkVisibility() ? panel.getAttribute('data-id') : undefined })
    const target = await bring(TAXI.id, middle), picks = (await page.evaluate(() => (viewerTest as TestSurface).counters())).picks
    await page.mouse.click(target.x, target.y)
    await advance(page, 300)
    assert.equal(await selected(), TAXI.id, 'a click selects'); check.sample()
    assert.ok((await page.evaluate(() => (viewerTest as TestSurface).counters())).picks > picks, 'and is counted as a pick')
    const empty = await freePoint(page, middle.x + 120, middle.y + 60)
    assert.equal(await page.evaluate((point) => (viewerTest as TestSurface).pick(point), empty), undefined, 'nobody is there')
    await page.mouse.click(empty.x, empty.y)
    await advance(page, 300)
    assert.equal(await selected(), undefined, 'a click on the empty map clears'); check.sample()

    // The one that goes around says so. It does after 168 s.
    const [around] = scenario.truths(START).map((truth) => truth.aircraftId)
    await page.evaluate((id) => { Object.assign(globalThis, { aroundId: id }) }, around)
    assert.doesNotMatch((await hover(await bring(around!, middle)))?.text ?? 'go-around', /go-around/, 'not yet')
    await skip(page, START + 195_000 - await page.evaluate(() => (viewerTest as TestSurface).clock.serverNow))
    await advanceUntil(page, 'the go-around is on the page', () => (viewerTest as TestSurface).aircraft((globalThis as unknown as { aroundId: AircraftId }).aroundId) !== undefined, 1000)
    const going = await hover(await bring(around!, middle))
    assert.match(going?.text ?? '', /^↓ \S+ \S+ · go-around.*Arriving · /, 'now it says so'); check.sample()
  })
  await soon('no errors', noErrors(opened))
})
