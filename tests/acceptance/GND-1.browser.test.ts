// GND-1 on /ground.html: the drawing, who is on it, trails, places, sorting, the Follow link and the way between the two
// pages. The rules' limits are in GND-1.test.ts. Expected words and orders: js/ground.js and js/ground-data.mjs of the old app.
import assert from 'node:assert/strict'
import type { AircraftId, Ms, PollSource, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, controlledSource } from '../harness/index.ts'
import type { ControlledSource } from '../harness/index.ts'
import { GROUND, SPOTS, chosen, drawnBase, groundSeen, listed, metresAt, onSurface, placeAt } from '../fixtures/ground.ts'
import type { GroundSeen } from '../fixtures/ground.ts'
import { LINK, advance, attribute, circling, click, doing, eventually, following, kmsp, near, openViewer, panelId, ready, serve, shown, startBrowser, text, until } from '../fixtures/page.ts'
import type { Viewer } from '../fixtures/page.ts'
import { FEED, MIN, SEC, START, move } from '../fixtures/resolving.ts'

const SIZES = [[390, 844], [1440, 900]] as const
const OLD: AircraftId = 'icao:a10006', FAST: AircraftId = 'icao:a10005', ROLLS: AircraftId = 'icao:a10001', SLOW: AircraftId = 'icao:a10003', STANDS: AircraftId = 'icao:a10002', SILENT: AircraftId = 'icao:a10004'
const KT_MS = 0.514444
const east = (now: Ms, xM: number, kt: number): number => xM + (kt * KT_MS * (now - START)) / SEC
const spot = ({ xM, yM }: { xM: number; yM: number }): [number, number] => [xM, yM]
// Their ids are in no order that is asked for. FAST sends neither callsign, registration nor type; SILENT sends no speed.
const surface = (now: Ms): PositionReport[] => [
  onSurface(now, STANDS, spot(SPOTS.twoGates), { callsign: 'UAL22', typeCode: 'A321', registration: 'N22UA', groundSpeedKt: 0, trueHeadingDeg: 45 }),
  onSurface(now, SILENT, spot(SPOTS.airfield), { registration: 'N44ZZ', typeCode: 'C172', category: 'A1' }),
  onSurface(now, ROLLS, [east(now, -1000, 12), 500], { callsign: 'DAL11', typeCode: 'B739', registration: 'N11DL', groundSpeedKt: 12, trackDeg: 90, trueHeadingDeg: 90 }),
  onSurface(now, SLOW, spot(SPOTS.taxiway), { callsign: 'SKW33', typeCode: 'CRJ2', groundSpeedKt: 2, trackDeg: 200 }),
  onSurface(now, FAST, spot(SPOTS.runway), { groundSpeedKt: 45, trackDeg: 119 }),
  // Heard for the last time at the start.
  onSurface(Math.min(now, START), OLD, spot(SPOTS.gate), { callsign: 'OLD66', typeCode: 'B77W', groundSpeedKt: 50, trackDeg: 0 }),
  // Not for this map: a vehicle, one that flies over, one on another airfield, one that says nothing about the ground.
  onSurface(now, 'icao:a10007', [200, 300], { callsign: 'OPS7', category: 'C2', groundSpeedKt: 15 }), onSurface(now, 'icao:a10008', [300, 300], { callsign: 'FLY8', ground: 'air', altBaroFt: 1500, groundSpeedKt: 130, trackDeg: 300 }),
  onSurface(now, 'icao:a10009', [-1810 - 60, 0], { callsign: 'OUT9', groundSpeedKt: 0 }), circling(now, { aircraftId: 'icao:a1000a', nm: 9, bearing: 40, altBaroFt: 5000, callsign: 'DAL10' }),
]
const source = (answer: (now: Ms) => PositionReport[]): ControlledSource<PollSource> =>
  controlledSource((now) => ({ positions: answer(now) }), { id: FEED, provides: ['positions'], intervalMs: 1000, idleIntervalMs: 1000 })
const skip = (page: Page, ms: Ms): Promise<void> => advance(page, ms, { frameMs: 250, serverStepMs: 1000 })
const choose = async (viewer: Viewer, id: AircraftId): Promise<GroundSeen> => {
  await click(viewer.page, `#planes button[data-id="${id}"]`)
  await until(viewer.page, `${id} is chosen`, async () => chosen(await groundSeen(viewer)), [id])
  return groundSeen(viewer)
}
const sortBy = async ({ page }: Viewer, order: 'speed' | 'largest' | 'smallest'): Promise<void> => {
  await click(page, `.ground-sort button[data-sort="${order}"]`)
  await until(page, `sorted: ${order}`, () => attribute(page, `.ground-sort button[data-sort="${order}"]`, 'aria-pressed'), 'true')
}

for (const [width, height] of SIZES) acceptance('GND-1', `the ground map at ${width}x${height}`, { browser: true, samples: 44, timeoutMs: 170_000 }, async (check) => {
  const pack = kmsp(), feed = source(surface)
  const viewer = await openViewer(check, { sources: [feed.source] }, { ...GROUND, width, height }), { page } = viewer
  const see = () => groundSeen(viewer)
  await until(page, 'live, with six on the ground', async () => { const { state, reason, status } = await see(); return [state, reason, status] }, ['live', undefined, '● Live · 6 on ground'])
  assert.match((await see()).clock, /sample-feed.* · .*12:00/, 'the source and the time at the airport')
  check.sample()

  await check.row('P-I01', async () => {
    const { frameM, runwayLabels } = pack.groundChart, base = await drawnBase(page)
    assert.deepEqual((await attribute(page, '#chart', 'viewBox'))?.split(/[\s,]+/).map(Number), frameM)
    // Each runway, taxiway and terminal lies where the airport has it: north up, east right.
    const lines = [
      ...pack.geometry.runways.map(({ ref, coords, widthM }) => ({ key: `runway ${ref}`, coords, within: widthM })), ...pack.geometry.taxiways.map(({ ref = '', coords }) => ({ key: `taxiway ${ref}`, coords, within: 8 })),
      ...pack.geometry.terminals.map(({ name, coords }) => ({ key: `terminal ${name}`, coords, within: 8 })),
    ]
    const want = new Map<string, { box: number[]; within: number; parts: number }>()
    for (const { key, coords, within } of lines) {
      const points = coords.map(([lon, lat]) => metresAt({ lon, lat }, pack)), xs = points.map(([x]) => x), ys = points.map(([, y]) => y), old = want.get(key)
      if (old) { xs.push(old.box[0]!, old.box[2]!); ys.push(old.box[1]!, old.box[3]!) }
      want.set(key, { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], within, parts: (old?.parts ?? 0) + 1 })
    }
    assert.deepEqual(Object.keys(base).sort(), [...want.keys()].sort(), 'every runway, taxiway and terminal, and nothing else')
    for (const [key, { box, within, parts }] of want) {
      box.forEach((edge, i) => near(base[key]!.box[i]!, edge, within, `${key}, edge ${i}`))
      assert.ok(base[key]!.parts >= parts, `${key}: ${base[key]!.parts} of its ${parts} pieces are drawn`)
    }
    check.sample(4)
    const names = await page.evaluate(() => [...document.querySelectorAll('#chart text')].map((el) => (el.textContent ?? '').trim()))
    for (const { name } of runwayLabels) assert.ok(names.includes(name), `runway end ${name} is named`)
    check.sample()
    // The whole drawing fits, undistorted, and the page never scrolls sideways.
    const fit = await page.evaluate(() => {
      const { left, right, width, height } = document.querySelector('#chart')!.getBoundingClientRect(), { a, b, c, d } = document.querySelector<SVGSVGElement>('#chart')!.getScreenCTM()!
      const small = [...document.querySelectorAll('button')].filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && (r.left < 0 || r.right > innerWidth))
      return { left, right, width, height, a, b, c, d, sideways: document.documentElement.scrollWidth - innerWidth, outside: small.length }
    })
    assert.ok(fit.left >= 0 && fit.right <= width && fit.width >= Math.min(width * 0.45, 340), `the drawing is ${fit.width} px wide in ${width}`)
    assert.ok(fit.sideways <= 0, `the page is ${fit.sideways} px too wide`)
    near(fit.a / fit.d, 1, 0.01, 'undistorted'); assert.deepEqual([fit.b, fit.c, fit.a > 0, fit.d > 0], [0, 0, true, true], 'not turned')
    assert.ok(fit.a * frameM[2] <= fit.width + 1 && fit.d * frameM[3] <= fit.height + 1, 'all of it is inside its box')
    check.sample(2)
  })

  await check.row('P-I02', async () => {
    const now = await see(), at = START + 1000
    assert.deepEqual(now.markers.map(({ id }) => id).sort(), [ROLLS, STANDS, SLOW, SILENT, FAST, OLD].sort(), 'only aircraft reported on the ground, inside the airport')
    assert.deepEqual(listed(now).sort(), now.markers.map(({ id }) => id).sort(), 'the list has the same')
    check.sample(2)
    for (const report of surface(at).slice(0, 6)) {
      const marker = now.markers.find(({ id }) => id === report.aircraftId)!, [x, y] = metresAt(report)
      near(marker.xM, x, report.aircraftId === ROLLS ? 15 : 3, `${marker.id}, east`); near(marker.yM, y, 3, `${marker.id}, south`)
      assert.ok(marker.drawnOffPx <= 3 && marker.width > 4, `${marker.id} is drawn ${marker.drawnOffPx} px from its place, ${marker.width} px wide`)
      check.sample()
    }
    assert.deepEqual(Object.fromEntries(now.list.map((b) => [b.id, b.text])), { [ROLLS]: 'DAL11', [STANDS]: 'UAL22', [SLOW]: 'SKW33', [SILENT]: 'N44ZZ', [FAST]: 'A10005', [OLD]: 'OLD66' }, 'callsign, else registration, else address')
    near(Number(now.markers.find(({ id }) => id === ROLLS)!.heading), 90, 1, 'the way it points'); check.sample(2)
  })

  // The first one chosen is the top of the list, and it stays chosen.
  await check.row('P-I11', async () => {
    const now = await see()
    assert.deepEqual(listed(now), [OLD, FAST, ROLLS, SLOW, STANDS, SILENT], 'by speed, unknown last')
    assert.deepEqual([now.sort, chosen(now), now.markers.filter(({ pressed }) => pressed).map(({ id }) => id)], [['speed'], [OLD], [OLD]]); check.sample(2)
    assert.match(now.detail['state'] ?? '', /^Moving on the ground/)
    for (const [id, words, speed] of [[FAST, 'Moving on the ground', /^45 kt/], [ROLLS, 'Taxiing', /^12 kt/], [SLOW, 'Moving slowly', /^2 kt/], [STANDS, 'Stopped', /^0 kt/], [SILENT, 'Speed unknown', /^—/]] as const) {
      const { detail } = await choose(viewer, id)
      assert.ok(detail['state']?.startsWith(words), `${id}: ${detail['state']}`); assert.match(detail['speed'] ?? '', speed); check.sample()
    }
  })

  await check.row('P-I05', async () => {
    for (const [id, { name }] of [[STANDS, SPOTS.twoGates], [SLOW, SPOTS.taxiway], [FAST, SPOTS.runway], [SILENT, SPOTS.airfield]] as const) {
      const { detail } = await choose(viewer, id)
      assert.ok(detail['place'] === name, `${id} is at ${detail['place']}, should be ${name}`); check.sample()
    }
  })

  await check.row('P-I08', async () => {
    for (const id of [ROLLS, STANDS]) {
      const { follow } = await choose(viewer, id), link = new URL(follow ?? '', 'http://x')
      const asked = new URLSearchParams(link.hash.slice(1))
      assert.deepEqual([link.pathname, asked.get('sel'), asked.get('follow'), await text(page, '#detail a.follow')], ['/', id, '1', 'Follow in 3D ↗']); check.sample()
    }
  })

  // OLD was heard at the start only: faded after 20 s, gone after 60 s, and what was chosen stays chosen.
  await choose(viewer, OLD)
  const age = async (): Promise<Ms> => await page.evaluate(() => globalThis.viewerTest!.clock.serverNow) - START
  await skip(page, 19 * SEC - await age())
  assert.deepEqual((await see()).list.filter(({ stale }) => stale).map(({ id }) => id), [], 'at 19 s it is still current'); check.sample()
  await until(page, 'old after 20 s', async () => { const now = await see(); return [now.status, now.markers.find(({ id }) => id === OLD)?.stale, now.list.at(-1), now.detail['state']?.startsWith('Last known position')] },
    ['● Live · 5 on ground · 1 stale', true, { id: OLD, text: 'OLD66', pressed: true, stale: true }, true], 4000)
  check.sample(2)
  await skip(page, 58 * SEC - await age())
  assert.ok(listed(await see()).includes(OLD), 'at 58 s it is still there'); check.sample()
  await until(page, 'gone after 60 s', async () => { const now = await see(); return [now.status, now.markers.some(({ id }) => id === OLD), chosen(now), now.follow, now.detailText] },
    ['● Live · 5 on ground', false, [], undefined, 'Selected track ended. Select another aircraft.'], 5000)
  check.sample(2)

  await check.row('P-I06', async () => {
    const byLength = [STANDS, ROLLS, SLOW, SILENT, FAST] // 44.5 m, 42.1 m, 26.8 m, 8.3 m, no type
    await sortBy(viewer, 'largest')
    await until(page, 'the longest first, and chosen', async () => { const now = await see(); return [listed(now), chosen(now), now.sort, now.note] }, [byLength, [STANDS], ['largest'], undefined])
    assert.match((await see()).list[0]!.text, /^UAL22\b.*\b146 ft$/); check.sample(2)
    // Then the choice is the person's, also when a longer one comes.
    await choose(viewer, SLOW)
    const LONGER: AircraftId = 'icao:a1000b'
    feed.answer = (now) => ({ positions: [...surface(now), onSurface(now, LONGER, [0, 300], { callsign: 'KAL99', typeCode: 'B77W', groundSpeedKt: 0 })] })
    await until(page, 'a longer one comes', async () => { const now = await see(); return [listed(now), chosen(now)] }, [[LONGER, ...byLength], [SLOW]], 5000)
    await skip(page, 5000)
    assert.deepEqual(chosen(await see()), [SLOW], 'the choice stays'); check.sample(2)
    await sortBy(viewer, 'smallest')
    await until(page, 'the shortest first; no length is still last', async () => { const now = await see(); return [listed(now), chosen(now)] }, [[SILENT, SLOW, ROLLS, STANDS, LONGER, FAST], [SILENT]]); check.sample()
    await choose(viewer, ROLLS)
    await sortBy(viewer, 'speed')
    await until(page, 'by speed again: that chooses nothing', async () => { const now = await see(); return [listed(now).slice(0, 3), chosen(now)] }, [[FAST, ROLLS, SLOW], [ROLLS]]); check.sample()
    // No length known at all.
    feed.answer = (now) => ({ positions: surface(now).filter(({ aircraftId }) => aircraftId === FAST) })
    await until(page, 'only one without a type', async () => listed(await see()), [FAST], 65_000)
    assert.equal((await see()).note, undefined, 'nothing to say about speeds')
    await sortBy(viewer, 'largest')
    await until(page, 'it says so and chooses nothing', async () => { const now = await see(); return [now.note, chosen(now)] }, ['No current planes with known lengths.', []]); check.sample()
  })
  feed.answer = () => ({ positions: [] })
  await until(page, 'nobody', async () => { const now = await see(); return [now.status, now.markers.length, now.list.length] }, ['● Live · 0 on ground', 0, 0], 65_000)
  assert.deepEqual([viewer.errors, viewer.consoleErrors, viewer.blocked], [[], [], []]); check.sample()
})

acceptance('GND-1', 'the trail of the chosen aircraft', { browser: true, samples: 7, timeoutMs: 170_000 }, async (check) => {
  let callsign = 'DAL11', quietUntil = 0
  // To and fro on a line of 300 m, so that it never leaves the airport.
  const path = (now: Ms): PositionReport => {
    const gone = (12 * KT_MS * (now - START)) / SEC, lap = gone % 600
    return onSurface(now, ROLLS, [-1000 + (lap < 300 ? lap : 600 - lap), 500], { callsign, typeCode: 'B739', groundSpeedKt: 12, trackDeg: lap < 300 ? 90 : 270 })
  }
  let last = path(START)
  const feed = source((now) => { if (now >= quietUntil) last = path(now); return [last] })
  const viewer = await openViewer(check, { sources: [feed.source] }, GROUND), { page } = viewer
  const points = async (): Promise<number> => (await groundSeen(viewer)).trails[ROLLS] ?? 0
  await check.row('P-I04', async () => {
    await until(page, 'it is chosen', async () => chosen(await groundSeen(viewer)), [ROLLS])
    await skip(page, 10 * SEC)
    const first = await points()
    assert.ok(first >= 8 && first <= 12, `${first} points after about ten reports`); check.sample()
    // The line ends where the aircraft is, and goes back over where it was.
    const line = await page.evaluate((id) => (document.querySelector(`#markers polyline[data-trail="${id}"]`)?.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number), ROLLS)
    const { xM, yM } = (await groundSeen(viewer)).markers[0]!
    assert.equal(line.length, 2 * first, 'its points are drawn')
    near(line.at(-2)!, xM, 8, 'it ends at the aircraft, east'); near(line.at(-1)!, yM, 3, 'and south'); near(line[0]!, xM - 6.2 * (first - 1), 12, 'and began behind it'); check.sample()
    await skip(page, 60 * SEC)
    near(await points(), first + 60, 5, 'a minute later'); check.sample()
    await skip(page, 60 * SEC)
    assert.equal(await points(), 100, 'never more than 100'); check.sample()
    callsign = 'DAL12'
    await eventually(page, 'a new callsign starts a new trail', points, (n) => n <= 4, 4000); check.sample()
    await skip(page, 15 * SEC)
    const before = await points()
    assert.ok(before >= 13, `${before} points`)
    // Silent for 15 s: the same trail. For 25 s: a new one.
    quietUntil = await page.evaluate(() => globalThis.viewerTest!.clock.serverNow) + 15 * SEC
    await skip(page, 18 * SEC)
    assert.ok(await points() > before, 'a gap of 15 s does not end a trail'); check.sample()
    quietUntil = await page.evaluate(() => globalThis.viewerTest!.clock.serverNow) + 25 * SEC
    await skip(page, 28 * SEC)
    assert.ok(await points() <= 5, 'a gap of 25 s does'); check.sample()
  })
})

acceptance('GND-1', 'from the 3D page to the ground map, with and without radio links, and back; Follow in 3D', { browser: true, samples: 7, timeoutMs: 170_000 }, async (check) => {
  const open = await startBrowser(check)
  const path = (now: Ms): PositionReport => ({ ...onSurface(now, ROLLS, [0, 0], { callsign: 'DAL11', typeCode: 'B739', groundSpeedKt: 12, trackDeg: 90 }), ...move(placeAt(-400, 400), 90, (12 * KT_MS * (now - START)) / SEC) })
  const arrive = async (page: Page, path: string): Promise<void> => {
    await doing(`the page ${path} opens`, page.waitForURL((url) => url.pathname === path, { waitUntil: 'commit', timeout: 15_000 }), 16_000)
    await ready(page)
  }
  const radio = controlledSource(() => ({ links: [LINK] }), { id: 'sample-links', provides: ['links'], intervalMs: MIN }).source
  await check.row('P-I12', async () => {
    for (const withLinks of [true, false]) {
      const server = await serve(check, { sources: [source((now) => [path(now)]).source, ...(withLinks ? [radio] : [])] })
      const viewer = await open(server), { page } = viewer
      await until(page, 'the links', () => shown(page, '#rail .grp-h[data-open="links"]'), withLinks, 5000)
      assert.deepEqual([await text(page, '#groundLink'), new URL((await attribute(page, '#groundLink', 'href')) ?? '', server.url).pathname], ['Live ground map', '/ground.html'])
      await click(page, '#groundLink')
      await arrive(page, '/ground.html')
      await until(page, 'the ground map is live', () => attribute(page, '#status', 'data-state'), 'live')
      check.sample()
      await click(page, 'header a[href="/"]')
      await arrive(page, '/')
      check.sample()
      await page.context().close()
    }
  })
  const viewer = await open(await serve(check, { sources: [source((now) => [path(now)]).source, radio] }), GROUND), { page } = viewer
  await until(page, 'it is chosen', async () => chosen(await groundSeen(viewer)), [ROLLS])
  await click(page, '#detail a.follow')
  await arrive(page, '/')
  await until(page, 'the 3D page selects and follows it', async () => [await panelId(page), await following(page)], [ROLLS, true], 5000)
  check.sample(3)
})
