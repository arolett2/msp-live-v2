// VIS-1: each part of the scene can be replaced by one that draws nothing, and put back; and a folder with a kind of
// visual that this version does not know is a problem in a list, not a crash. SPEC, "Room for other visuals later".
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LayerSlot, PositionReport, VisualsReply } from '@msp-live/model'
import type { SceneInventory, SmallTestSurface, TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { acceptance, controlledSource, temporaryFolder } from '../harness/index.ts'
import { openPage } from '../harness/browser.ts'
import {
  START, act, advance, arrived, batchOf, get, hex, movers, noErrors, openViewer, press, settled, skip, soon, until,
} from '../fixtures/frame-page.ts'
import type { Mover } from '../fixtures/frame-page.ts'

const SLOTS: LayerSlot[] = ['ground', 'sky', 'airport-lights', 'aircraft', 'trails', 'labels']
const world = movers()
const PLANE: Mover = { id: hex(1), callsign: 'PLANE1', typeCode: 'A320', category: 'A3', eastM: 5000, northM: -6000, track: 0, kt: 140, heightFt: 4000 }
const FLEET: Mover[] = [
  PLANE,
  { id: hex(2), callsign: 'PLANE2', typeCode: 'B738', category: 'A3', eastM: 0, northM: 0, track: 90, kt: 0 },
  { id: hex(3), callsign: 'PLANE3', typeCode: 'E75L', category: 'A3', eastM: 700, northM: 600, track: 90, kt: 0 },
]
let frozenAt: number | undefined       // while set, the source has nothing new to say, so no trail grows
const rows = (now: number): PositionReport[] => FLEET.map((m) => world.report(m, frozenAt ?? now - 500))

const use = (page: Page, slot: LayerSlot, layer: 'plain' | 'built-in'): Promise<void> => page.evaluate(([where, which]) => (viewerTest as TestSurface).setLayer(where, which), [slot, layer] as const)
const inventory = (page: Page): Promise<SceneInventory> => page.evaluate(() => (viewerTest as TestSurface).inventory())
/** A few drawn frames. */
const draw = (page: Page): Promise<void> => advance(page, 200, { drawEvery: 3 })
/** What there is to see of each slot, by counting things that only its own layer can draw. */
const visible = (page: Page): Promise<Record<LayerSlot, number>> => page.evaluate((plane) => {
  const t = viewerTest as TestSurface, lights = Object.entries(t.scene().airportLights).filter(([name]) => name !== 'running') // those come and go
  return {
    ground: ['runway', 'taxiway', 'terminal', 'ring', 'centreline'].filter((kind) => t.placed(kind).length > 0).length,
    sky: t.placed('haze').length, 'airport-lights': lights.reduce((sum, [, { lit }]) => sum + lit, 0),
    aircraft: t.drawn().length, trails: t.aircraft(plane)?.trail?.points ?? 0, labels: t.labels().filter(({ opacity }) => opacity > 0.5).length,
  }
}, PLANE.id)

acceptance('VIS-1', 'each layer in turn gives way to a plain one, and comes back', { browser: true, samples: 26, timeoutMs: 280_000 }, async (check) => {
  const feed = controlledSource((now) => batchOf(now, rows(now)))
  const opened = await openViewer(check, { sources: [feed.source], settings: { map: 'plain' } }, { width: 1100, height: 780 }), { page } = opened // lower than 760, the list folds away beside open details (P-E15)
  await page.evaluate((night) => (viewerTest as TestSurface).clock.setSky(night), START + 12 * 3_600_000) // midnight there, so that the airport is lit
  await skip(page, 40_000)             // a trail grows
  const row = (m: Mover) => page.locator(`#acList .row[data-id="${m.id}"]`)
  const select = async (m: Mover) => {
    await act(`choose ${m.callsign}`, row(m).click())
    await arrived(page)
    assert.equal(await page.locator('#panel').getAttribute('data-id'), m.id, `the details of ${m.callsign}`)
  }
  const overview = async () => {
    await page.evaluate(({ lat, lon }) => (viewerTest as TestSurface).setCamera({ lat, lon, heightM: 15_000, headingDeg: 0, pitchDeg: -90 }), world.center) // rings show above 14 km
    await advance(page, 2_500)
    await settled(page)
    await draw(page)
  }
  await select(PLANE)
  await overview()
  const all = await visible(page)
  for (const slot of SLOTS) assert.ok(all[slot] > 0, `the test sees something of ${slot}: ${JSON.stringify(all)}`)
  const nobody = SLOTS.filter((slot) => slot !== 'sky')
  const start = await inventory(page)
  for (const slot of nobody) assert.ok(start.bySlot[slot] > 0, `the inventory knows what ${slot} has: ${JSON.stringify(start.bySlot)}`)
  assert.ok(Object.values(start.bySlot).reduce((a, b) => a + b, 0) > 5)

  const once = async (slot: LayerSlot): Promise<{ without: SceneInventory; back: SceneInventory }> => {
    await use(page, slot, 'plain')
    await draw(page)
    const without = await inventory(page)
    assert.equal(without.bySlot[slot], 0, `${slot} has left ${without.bySlot[slot]} things in the scene`)
    await use(page, slot, 'built-in')
    await advance(page, 1_500) // labels take a moment to be chosen
    await settled(page)
    await draw(page)
    return { without, back: await inventory(page) }
  }
  for (const slot of SLOTS) {
    // Gone, and it alone.
    await use(page, slot, 'plain')
    await advance(page, 1_500)
    await draw(page)
    const seen = await visible(page)
    assert.equal(seen[slot], 0, `nothing is seen of ${slot}`)
    for (const other of SLOTS) if (other !== slot) assert.ok(seen[other] > 0, `without ${slot} there is still ${other}: ${JSON.stringify(seen)}`)
    check.sample()
    // The rest of the page works.
    const streamed = await page.evaluate(() => (viewerTest as TestSurface).counters().streamMessages)
    await advance(page, 5_000, { frameMs: 100 })
    assert.ok(await page.evaluate(() => (viewerTest as TestSurface).counters().streamMessages) > streamed, `without ${slot} traffic keeps coming`)
    assert.deepEqual([await page.evaluate(() => (viewerTest as TestSurface).ids().sort()), await page.locator('#acList .row').count()], [FLEET.map((m) => m.id), FLEET.length], `without ${slot} the list is whole`)
    await select(FLEET[1]!)
    await select(PLANE)
    const heightM = await page.evaluate(() => (viewerTest as TestSurface).camera().heightM)
    await press(page, '#btnZoomIn')
    await arrived(page)
    assert.ok(await page.evaluate(() => (viewerTest as TestSurface).camera().heightM) < heightM, `without ${slot} the camera moves`)
    check.sample()
    // And back.
    await use(page, slot, 'built-in')
    await overview()
    const again = await visible(page)
    assert.deepEqual({ ...again, trails: 0, labels: 0 }, { ...all, trails: 0, labels: 0 }, `${slot} is back as it was`)
    assert.ok(again.labels > 0 && again.trails >= all.trails, `the trail has ${again.trails} points, before ${all.trails}: swapping a layer must not lose any`)
    check.sample()

    // Going and coming leaves nothing behind, however often.
    frozenAt = await page.evaluate(() => (viewerTest as TestSurface).clock.serverNow) - 500
    const first = await once(slot)
    await once(slot)
    const third = await once(slot)
    frozenAt = undefined
    assert.deepEqual(third, first, `${slot}: the scene after one swap and after three`)
    const total = ({ bySlot: _, ...rest }: SceneInventory) => Object.entries(rest) as [keyof typeof rest, number][]
    const full = Object.fromEntries(total(first.back))
    for (const [what, count] of total(first.without)) assert.ok(count <= full[what]!, `without ${slot} there are more ${what} (${count}) than with it (${full[what]})`)
    check.sample()
  }
  const end = await inventory(page)
  assert.deepEqual(Object.keys(end.bySlot).sort(), [...SLOTS].sort())
  assert.ok(end.eventListeners <= start.eventListeners && end.postStages <= start.postStages && end.imageryLayers === start.imageryLayers && end.pageElements <= start.pageElements, `at first ${JSON.stringify(start)}, in the end ${JSON.stringify(end)}`)

  // With none of them there is an empty scene and a page that works.
  for (const slot of SLOTS) await use(page, slot, 'plain')
  await advance(page, 3_000, { frameMs: 100, drawEvery: 10 })
  assert.deepEqual(await visible(page), { ground: 0, sky: 0, 'airport-lights': 0, aircraft: 0, trails: 0, labels: 0 })
  assert.deepEqual((await inventory(page)).bySlot, { ground: 0, sky: 0, 'airport-lights': 0, aircraft: 0, trails: 0, labels: 0 }); check.sample()
  await select(FLEET[2]!)
  for (const slot of SLOTS) await use(page, slot, 'built-in')
  await select(PLANE)
  await overview()
  for (const [slot, count] of Object.entries(await visible(page))) assert.ok(count > 0, `${slot} is back`)
  check.sample()
  await noErrors(opened)
})

acceptance('VIS-1', 'a visual of a made-up kind is a problem in the list, not a crash', { browser: true, samples: 4 }, async (check) => {
  const kind = 'clouds', item = JSON.stringify({ cloudsVersion: 1, kind, id: 'fluffy', name: 'Fluffy clouds', credit: 'Invented for a test', licence: 'MIT', use: 'open' })
  // One is there from the start, as a private one; one comes while the server runs.
  const pluginsDir = temporaryFolder('vis-1')
  const put = (dir: string, id: string) => { mkdirSync(join(dir, kind, id), { recursive: true }); writeFileSync(join(dir, kind, id, 'clouds.json'), item.replace('fluffy', id)) }
  put(join(pluginsDir, 'visuals'), 'fluffy')
  const opened = await openViewer(check, { sources: [controlledSource((now) => batchOf(now, rows(now))).source], settings: { map: 'plain' }, pluginsDir }), { page, server, browser } = opened
  await advance(page, 5_000, { frameMs: 100 })
  const problems = async () => (await get<VisualsReply>(server, '/api/v1/visuals')).problems.filter((problem) => problem.kind === kind)
  const before = await get<VisualsReply>(server, '/api/v1/visuals')
  assert.deepEqual((await problems()).map(({ id }) => id), ['fluffy'], JSON.stringify(before.problems)); check.sample()
  assert.ok(before.aircraft.length > 0 && before.maps.some(({ id }) => id === 'plain'), 'the kinds it knows are still there')

  put(join(server.root, 'visuals'), 'puffy')
  // The files are looked at every second of the server's time.
  for (let tries = 0; (await problems()).length < 2; tries++) {
    assert.ok(tries < 10, 'the new folder is found within 10 s')
    await advance(page, 1_000, { frameMs: 100 })
  }
  const found = await problems()
  assert.deepEqual(found.map(({ id }) => id).sort(), ['fluffy', 'puffy'])
  for (const { message } of found) {
    assert.ok(message.length > 5, 'it says what is wrong')
    assert.ok(!message.includes(server.root), `it does not say where the folder is: "${message}"`)
  }
  check.sample()
  const traffic = async (where: Page, what: string) => {
    await advance(where, 5_000, { frameMs: 100 })
    assert.deepEqual(await where.evaluate(() => { const t = viewerTest as TestSurface; return [t.ids().length, t.drawn().length] }), [FLEET.length, FLEET.length], what); check.sample()
  }
  await settled(page)
  await traffic(page, 'the page goes on')
  await noErrors(opened)

  const models = await openPage(browser, server.url, { width: 900, height: 600, path: '/models.html' })
  await until(models.page, 'the models page is there', () => Boolean(window.viewerTest), 30_000)
  await soon('the models page is ready', models.page.evaluate(() => (viewerTest as SmallTestSurface).ready))
  for (const id of ['fluffy', 'puffy']) await act(`see ${id} in the list of problems`, models.page.locator(`#problems li[data-item="${id}"][data-kind="${kind}"]`).waitFor({ state: 'visible' }))
  assert.ok(await models.page.locator('#models button[data-model]').count() > 0, 'and the models are there')
  assert.deepEqual([models.consoleErrors, models.blocked], [[], []]); check.sample()
})
