// CAM-7 on the page: every camera is left in every way, once from live and once from the middle of a paused replay, and
// the page must be what it was. Ports the exits of qa-demos.cjs and qa-takeoff.cjs. SPEC.md C-04.
import assert from 'node:assert/strict'
import type { AircraftId, Ms } from '@msp-live/model'
import type { PlainSnapshot } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import type { Actor, CameraName, Flown } from '../fixtures/camera-page.ts'
import { KEYS, cameraOn, cast, drag, film, flownRecording, follow, later, overlay, sameAsBefore, snapshot, start } from '../fixtures/camera-page.ts'
import { departure, landing } from '../fixtures/flying.ts'
import {
  A1, G2, P1, advance, attribute, click, eventually, fill, following, litViews, map, metresBetween, on, openGroup, openViewer, panelId, press, select, setBox, shown, sky, skySources, text, until,
} from '../fixtures/page.ts'
import { MIN, NM, SEC, START } from '../fixtures/resolving.ts'

const WAYS = ['Escape', 'button', 'looking', 'end'] as const // 'looking': by Esc, from a view of the viewer's own (C-143)
type Way = (typeof WAYS)[number] | 'click' | 'wheel'
const FINAL = landing(135, -0.95 * NM, 60), LEAVES = later(departure('regional', 50), 4)

// The parked DAL606 is selected and followed, so the camera stands still. Everything else that a camera may disturb is
// set to something other than its start value.
const setUp = async (page: Page, options: { follow: boolean; selected: AircraftId }): Promise<void> => {
  await openGroup(page, 'filters')
  await setBox(page, '#f-air', false)
  await setBox(page, '#f-veh', true)
  await openGroup(page, 'layers')
  await setBox(page, '#lyTrails', false)
  await click(page, '#btnNight')
  await select(page, options.selected)
  await click(page, '.list-sort button[data-sort="smallest"]')
  if (options.follow) { await click(page, '#btnFollow'); await until(page, 'it follows', () => following(page), true); await advance(page, 4000) }
  else { await on(page, (t) => t.setCamera({ lon: -93.25, lat: 44.86, heightM: 2345, headingDeg: 33, pitchDeg: -37, fovDeg: 47 })); await advance(page, 500) }
  await fill(page, '#search', 'dal')
  await advance(page, 1500)
}
interface Bench { page: Page; actors: Actor[]; now(): Promise<Ms> }
let made = 0
const newId = (): AircraftId => `icao:a7${(0x1000 + ++made).toString(16)}`
// A camera is started, runs for a moment and is left. Gives back what was there before.
const goes = async ({ page, actors, now }: Bench, camera: CameraName, way: Way, recorded: boolean): Promise<PlainSnapshot> => {
  if (!recorded && camera !== 'tour') {
    // The one before it is out of the feed first, and too old to be filmed again.
    if (actors.splice(0).length) await advance(page, 17_000, { frameMs: 100, serverStepMs: 1000 })
    const from = await now()
    actors.push({ aircraftId: newId(), callsign: `DAL${7000 + made}`, typeCode: 'CRJ9', from, way: camera === 'arrival' ? FINAL : LEAVES })
    await advance(page, 2500)
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const before = await snapshot(page)
  if (recorded && camera !== 'tour') { // nobody arrives or leaves in the replay or live: the last recorded one
    await press(page, KEYS[camera])
    await until(page, 'the offer', () => shown(page, '#blk-offer button[data-offer="last-recorded"]'), true, 5000)
    await click(page, '#blk-offer button[data-offer="last-recorded"]')
    await until(page, `the ${camera} camera runs`, () => cameraOn(page), camera, 30_000)
  } else await start(page, camera)
  await advance(page, 1500, { frameMs: 50 })
  const during = await snapshot(page)
  assert.ok(metresBetween(during.camera, before.camera) > 50, 'the camera has gone somewhere else')
  const { chrome } = await overlay(page)
  assert.deepEqual(chrome, { opacity: 0, clicks: false })

  if (way === 'end') {
    const seen = await follow(page, camera === 'tour' ? 135_000 : 130_000, { frameMs: 50 })
    assert.equal(seen.film.ended?.reason, 'finished', JSON.stringify(seen.film.shots))
    await advance(page, 5000) // the card, at most 4.5 s
  } else {
    if (way === 'Escape') await press(page, 'Escape')
    else if (way === 'button') await click(page, '#filmExit')
    else if (way === 'looking') {
      await drag(page, 160, 40)
      await advance(page, 600, { frameMs: 50 })
      assert.equal((await film(page))?.byHand, true, 'it looks around')
      await press(page, 'Escape')
    }
    else {
      // In the middle of the picture, where the subject is: a click there would select it.
      const middle = await page.evaluate(() => { const box = document.querySelector('#scene canvas')!.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } })
      if (way === 'click') await page.mouse.click(middle.x, middle.y)
      else { await page.mouse.move(middle.x, middle.y); for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(40) } } // one turn is many events
    }
    await advance(page, 50)
    assert.deepEqual([await cameraOn(page), (await film(page))?.ended?.reason], [undefined, 'left'], `${way} ends it at once`)
  }
  await advance(page, 2500)
  await on(page, (t) => t.settled())
  await advance(page, 250)
  return before
}
const isBack = async (page: Page, before: PlainSnapshot, what: string, options?: { focus: boolean }): Promise<void> => {
  const after = await snapshot(page)
  sameAsBefore(after, before, what, options)
  // And on the page itself.
  const { chrome, camera, all, hint, letterbox } = await overlay(page)
  assert.deepEqual([chrome, camera, all, hint, letterbox], [{ opacity: 1, clicks: true }, undefined, '', '', false], `${what}: the controls are back and nothing of the camera is left`)
  assert.deepEqual([await panelId(page), await following(page)], [before.ui.selected, before.ui.following !== false], `${what}: the panel and Follow`)
}
const bench = async (check: Check, options: { follow: boolean; replay: boolean }): Promise<Bench & { centre: { x: number; y: number } }> => {
  const actors: Actor[] = []
  // Their courses end before the recording does, and the middle of the replay is before they begin.
  const arrived: Flown = { aircraftId: 'icao:a70001', callsign: 'DAL701', direction: 'arrival', way: landing(135, -2.1 * NM), from: START - 16 * MIN }
  const departed: Flown = { aircraftId: 'icao:a70002', callsign: 'DAL702', typeCode: 'CRJ9', direction: 'departure', way: later(departure('regional', 60), 24), from: START - 11 * MIN }
  const parked: Flown = { aircraftId: G2, callsign: 'DAL606', typeCode: 'A320', direction: 'arrival', way: { endsS: 1e6, at: () => ({ alongM: 1500, heightM: 0, speedMps: 0, verticalMps: 0, onSurface: true }) }, from: START - 60 * MIN }
  const flights = flownRecording(START - 60 * MIN, START - 5 * SEC, [arrived, departed]), still = flownRecording(START - 60 * MIN, START - 5 * SEC, [parked])
  const history = { movements: flights.movements, frames: flights.frames.map((frame, i) => ({ ...frame, aircraft: [...frame.aircraft, ...still.frames[i]!.aircraft] })) }
  const { page } = await openViewer(check, { sources: skySources((now) => [...sky(now), ...cast(() => actors)(now)]).sources, history })
  if (options.replay) {
    await click(page, '#btnReplay')
    await until(page, 'a replay is open', () => shown(page, '#timeline'), true, 6000)
    await click(page, '#tlRates button[data-rate="10"]')
    await until(page, 'at 10x', () => attribute(page, '#timeline', 'data-rate'), '10')
    await eventually(page, 'it plays', () => attribute(page, '#timeline', 'data-playing'), (playing) => playing === 'true')
  }
  await setUp(page, { follow: options.follow, selected: G2 })
  if (options.replay) { await click(page, '#tlPlay'); await until(page, 'paused', () => attribute(page, '#timeline', 'data-playing'), 'false') }
  return { page, actors, now: () => on(page, (t) => t.clock.serverNow), centre: await on(page, (t) => t.camera().pictureCentre) }
}

const waysOf = async (check: Check, where: Awaited<ReturnType<typeof bench>>, camera: CameraName, replay: boolean, ways: readonly Way[] = WAYS): Promise<void> => {
  for (const way of ways) {
    const what = `${camera} from ${replay ? 'a paused replay at 10x' : 'live'}, left by ${way}`, before = await goes(where, camera, way, replay)
    assert.equal(before.replay !== undefined, replay)
    if (before.replay) assert.deepEqual([before.replay.rate, before.replay.playing], [10, false], 'the replay it starts from')
    // After an offer the focus is where closing that left it.
    await isBack(where.page, before, what, { focus: !(replay && camera !== 'tour') })
    const centre = await on(where.page, (t) => t.camera().pictureCentre)
    assert.ok(Math.hypot(centre.x - where.centre.x, centre.y - where.centre.y) < 1.5, `${what}: the picture is aimed where it was`)
    check.sample()
  }
}

for (const camera of ['arrival', 'takeoff'] as const) {
  acceptance('CAM-7', `the ${camera} camera, left by Esc, its button, Esc while looking around, and its own end, live and mid-replay`, { samples: 8, browser: true, timeoutMs: 600_000 }, async (check) => {
    for (const replay of [false, true]) {
      const where = await bench(check, { follow: true, replay })
      const { ui } = await snapshot(where.page)
      assert.deepEqual([ui.selected, ui.following === false, ui.filters.groups.passing, ui.filters.groups.vehicle, ui.layers.trails, ui.search, ui.sort, ui.lighting === 'auto'], [G2, false, false, true, false, 'dal', 'smallest', false], 'the start of the test is what it should be')
      await waysOf(check, where, camera, replay)
      await where.page.context().close()
    }
  })
}

acceptance('CAM-7', 'the Tour, left by Esc, another key, click and wheel, live and mid-replay', { samples: 8, browser: true, timeoutMs: 600_000 }, async (check) => {
  for (const replay of [false, true]) {
    const where = await bench(check, { follow: true, replay }), { page } = where
    await waysOf(check, where, 'tour', replay, ['Escape', 'click', 'wheel'])
    // A key that means something else ends it, and does only that: 1 would go to Airport.
    const before = await snapshot(page)
    await start(page, 'tour')
    await advance(page, 1500, { frameMs: 50 })
    await press(page, '1')
    await advance(page, 3000)
    await on(page, (t) => t.settled())
    await isBack(page, before, 'the Tour, left by 1')
    check.sample()
    await page.context().close()
  }
})

acceptance('CAM-7', 'a Tour that plays to its end finishes on Airport, with everything else as it was', { samples: 6, browser: true, timeoutMs: 600_000 }, async (check) => {
  for (const replay of [false, true]) {
    // Not following: Follow would take the camera away from Airport again.
    const where = await bench(check, { follow: false, replay }), { page } = where, before = await goes(where, 'tour', 'end', false)
    assert.equal(before.replay !== undefined, replay)
    await check.row('P-H18', async () => { assert.equal((await film(page))?.ended?.reason, 'finished'); assert.deepEqual(await litViews(page), ['Airport']) })
    const { activeView: _, ...ui } = before.ui
    const after = await snapshot(page), { activeView, ...uiAfter } = after.ui
    assert.equal(activeView, 'Airport'); assert.deepEqual(await litViews(page), ['Airport'])
    // Except for what a view changes: the camera, the lit button and the address that names it.
    sameAsBefore({ ...after, ui: { ...uiAfter }, address: before.address }, { ...before, ui }, 'the whole Tour', { camera: false })
    check.sample(2)
    // Airport itself: over the field from the south, 48 degrees down and 8.5 km away, with the normal lens.
    const { pitchDeg, heightM, fovDeg } = after.camera
    assert.ok(Math.abs(pitchDeg + 48) < 0.5 && Math.abs(heightM - 6317) < 60 && Math.abs(fovDeg - 60) < 0.1, JSON.stringify(after.camera)) // 8,500 m x sin 48
    check.sample()
    await page.context().close()
  }
})

acceptance('CAM-7', 'one camera after another, a click that selects nothing, and a pop-up that was open', { samples: 7, browser: true, timeoutMs: 600_000 }, async (check) => {
  const actors: Actor[] = [], { page } = await openViewer(check, { sources: skySources((now) => [...sky(now), ...cast(() => actors)(now)]).sources }, { width: 1000, height: 700 })
  await on(page, (t) => t.setCamera({ lon: -93.25, lat: 44.86, heightM: 2345, headingDeg: 33, pitchDeg: -37, fovDeg: 47 }))
  // Narrow: the groups are pop-ups. Filters is open and comes back.
  await openGroup(page, 'filters')
  await advance(page, 1000)
  const from = await on(page, (t) => t.clock.serverNow)
  actors.push({ aircraftId: newId(), callsign: 'DAL777', typeCode: 'A321', from, way: landing(135, -5 * NM) }, { aircraftId: newId(), callsign: 'DAL778', typeCode: 'CRJ9', from, way: later(departure('regional'), 60) })
  await advance(page, 3000)
  const before = await snapshot(page)
  assert.equal(before.ui.popover, 'filters')
  // Not with start(), which takes the focus away first: here it is on a control, and must come back to it.
  assert.ok(before.focus, 'a control has the focus')
  await press(page, KEYS.arrival)
  await until(page, 'the arrival camera', () => cameraOn(page), 'arrival', 5000)
  await advance(page, 1000)
  await press(page, KEYS.takeoff) // its other keys do what they always do: this one starts the other camera
  await until(page, 'the other camera', () => cameraOn(page), 'takeoff', 4000)
  await advance(page, 1000)
  const middle = await on(page, (t) => t.aircraft(t.film()!.subject!)!.screen!)
  assert.equal(await on(page, (t, at) => t.pick(at), middle), actors[1]!.aircraftId, 'a click there would select it'); check.sample()
  await page.mouse.click(middle.x, middle.y) // it ends nothing and chooses nothing: C-143
  await advance(page, 500)
  assert.deepEqual([await cameraOn(page), await panelId(page), (await film(page))?.byHand], ['takeoff', undefined, undefined])
  await click(page, '#filmExit')
  await advance(page, 2500)
  sameAsBefore(await snapshot(page), before, 'two cameras, one click')
  assert.deepEqual([await panelId(page), await shown(page, '#blk-filters')], [undefined, true]); check.sample(2)
  // The next click is an ordinary one again.
  await press(page, 'Escape')
  const plane = await eventually(page, 'one to click on', () => on(page, (t, id: AircraftId) => { t.lookAt(id, { headingDeg: 0, pitchDeg: -50, rangeM: 400 }); return t.aircraft(id)?.screen ?? null }, G2), (screen) => !!screen && screen.x > 100 && screen.y > 100)
  await advance(page, 500)
  const target = (await on(page, (t, id: AircraftId) => t.aircraft(id)?.screen ?? null, G2)) ?? plane!
  await page.mouse.click(target.x, target.y)
  await until(page, 'it selects', () => panelId(page), G2); check.sample()
  // The same button again leaves the camera too. The address names the selection within a second.
  await advance(page, 3000)
  const then = await snapshot(page)
  await start(page, 'arrival')
  await press(page, KEYS.arrival)
  await until<string | undefined>(page, 'C ends what C began', () => cameraOn(page), undefined, 2000)
  await advance(page, 2500)
  sameAsBefore(await snapshot(page), then, 'left by its own key'); check.sample()
  assert.ok((await map(page)).drawn.includes(A1) && (await map(page)).drawn.includes(P1), 'the others are on the map again'); check.sample()
  assert.equal(await text(page, '#endCard'), undefined); check.sample()
})
