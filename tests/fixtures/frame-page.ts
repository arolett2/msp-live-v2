// The running page, for the tests of frame, state and labels: opening it, holding its clock, reading what it shows, and
// invented traffic that flies straight on, so that where an aircraft truly is can be worked out here.
// Every wait has an end, and a wait that ends is the test's own finding (an AssertionError).
import assert from 'node:assert/strict'
import type { AircraftId, Batch, FlightsReply, Ms, PositionReport } from '@msp-live/model'
import type { AdvanceOptions, DrawnAircraft, TestSurface } from '@msp-live/viewer'
import type { Browser, Page } from 'playwright'
import { testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { launchBrowser, openPage, startServer } from '../harness/browser.ts'
import type { OpenPageOptions, ServerOptions, TestPage, TestServer } from '../harness/browser.ts'

export const START: Ms = Date.UTC(2026, 0, 15, 18) // the default start of a held server: noon in Minneapolis, daylight
export const SECOND = 1000, MINUTE = 60_000

// ---------------------------------------------------------------- opening

export async function soon<T>(what: string, work: Promise<T>, ms = 30_000): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new assert.AssertionError({ message: `not within ${ms / 1000} s: ${what}` })), ms) })
  try { return await Promise.race([work, late]) } finally { clearTimeout(timer) }
}

export interface Opened { server: TestServer; browser: Browser; page: Page; seen: TestPage; stopServer(): Promise<void> }

/** Starts a server with its clock held, unless told otherwise, and opens its page. */
export async function openViewer(check: Check, server: ServerOptions, page: OpenPageOptions = {}): Promise<Opened> {
  const started = await startServer({ heldClock: true, ...server })
  let stopping: Promise<void> | undefined
  const stopServer = () => (stopping ??= started.close())
  check.after(stopServer)
  const browser = await launchBrowser()
  check.after(() => browser.close())
  return { server: started, browser, stopServer, ...await openAt(browser, started, page) }
}
export async function openAt(browser: Browser, server: TestServer, options: OpenPageOptions = {}): Promise<{ page: Page; seen: TestPage }> {
  const seen = await openPage(browser, server.url, { width: 640, height: 400, ...options }), { page } = seen
  page.setDefaultTimeout(10_000)
  await isReady(page)
  // The first-run card would lie over what the tests click.
  if (await page.locator('#helpOk').isVisible()) await press(page, '#helpOk')
  return { page, seen }
}
export async function isReady(page: Page): Promise<void> {
  await until(page, 'window.viewerTest is there', () => Boolean(window.viewerTest), 30_000)
  await soon('viewerTest.ready', page.evaluate(() => viewerTest!.ready))
}

/** Waits in real time until something is so on the page. */
export async function until(page: Page, what: string, done: () => boolean, ms = 15_000): Promise<void> {
  try { await page.waitForFunction(done, undefined, { timeout: ms, polling: 50 }) } catch (error) {
    if ((error as Error).name === 'TimeoutError') assert.fail(`not within ${ms / 1000} s: ${what}`)
    throw error
  }
}
/** Something a person does. That it cannot be done is a finding, not a broken test. */
export async function act(what: string, doing: Promise<unknown>): Promise<void> {
  try { await doing } catch (error) {
    if ((error as Error).name === 'TimeoutError') assert.fail(`cannot ${what}: ${(error as Error).message.split('\n')[0]}`)
    throw error
  }
}
export const press = (page: Page, selector: string): Promise<void> => act(`press ${selector}`, page.locator(selector).click())

/** Opens a block of the left-hand rail, if it is not open already. */
export async function openBlock(page: Page, name: 'views' | 'demos' | 'filters' | 'layers'): Promise<void> {
  if (!await page.locator(`#blk-${name}`).isVisible()) await press(page, `#rail .grp-h[data-open=${name}]`)
  await act(`see the block ${name}`, page.locator(`#blk-${name}`).waitFor({ state: 'visible' }))
}
export async function setGroup(page: Page, group: 'arr' | 'dep' | 'gnd' | 'air' | 'veh', on: boolean): Promise<void> {
  await openBlock(page, 'filters')
  await act(`switch ${group}`, page.locator(`#f-${group}`).setChecked(on))
}

// ---------------------------------------------------------------- time

/** Draws only the last frame unless told otherwise: software drawing is slow. */
export const advance = (page: Page, ms: number, options: AdvanceOptions = {}): Promise<void> =>
  soon(`${ms} ms of held time`, page.evaluate(([time, how]) => (viewerTest as TestSurface).clock.advance(time, how), [ms, { drawEvery: 1_000_000, ...options }] as const), 60_000 + ms)
export const settled = (page: Page): Promise<void> => soon('viewerTest.settled()', page.evaluate(() => (viewerTest as TestSurface).settled()), 40_000)

/** Coarse steps, for a time in which nothing is looked at frame by frame. */
export const skip = (page: Page, ms: number, options: AdvanceOptions = {}): Promise<void> => advance(page, ms, { frameMs: 250, serverStepMs: 1000, ...options })

/** Held time moves in steps until something is so on the page. */
export async function advanceUntil(page: Page, what: string, done: () => boolean, atMostMs: number, options: AdvanceOptions & { stepMs?: number } = {}): Promise<void> {
  const { stepMs = 500, ...how } = options
  for (let passed = 0; !await page.evaluate(done); passed += stepMs) {
    assert.ok(passed < atMostMs, `not within ${atMostMs / 1000} s of held time: ${what}`)
    await advance(page, stepMs, { frameMs: 50, ...how })
  }
}
/** The eased move between two views has ended, and what it brought into view is loaded. */
export async function arrived(page: Page): Promise<void> {
  await advance(page, 100)
  await advanceUntil(page, 'the camera has stopped', () => !(viewerTest as TestSurface).camera().moving, 15_000)
  await settled(page)
  await advance(page, 100)
}

// ---------------------------------------------------------------- asking the server, and the page

export async function get<T>(server: TestServer, path: string): Promise<T> {
  const reply = await soon(`an answer from ${path}`, fetch(new URL(path, server.url)))
  assert.equal(reply.status, 200, path)
  return await reply.json() as T
}
export const flightsOf = (server: TestServer): Promise<FlightsReply> => get(server, '/api/v1/flights')
export async function post(page: Page, path: string, body: object): Promise<void> { // from the page, so that it has the right Origin
  const status = await soon(`an answer from ${path}`, page.evaluate(async ([to, sent]) =>
    (await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json' }, body: sent })).status, [path, JSON.stringify(body)] as const))
  assert.equal(status, 200, path)
}

export const drawn = (page: Page, id: AircraftId): Promise<DrawnAircraft | undefined> => page.evaluate((which) => (viewerTest as TestSurface).aircraft(which), id)
export const everyDrawn = (page: Page): Promise<DrawnAircraft[]> => page.evaluate(() => {
  const t = viewerTest as TestSurface
  return t.ids().flatMap((id) => t.aircraft(id) ?? [])
})

/** No error on the page: neither in the console nor caught in a frame. */
export async function noErrors({ page, seen }: Pick<Opened, 'page' | 'seen'>): Promise<void> {
  assert.deepEqual(seen.consoleErrors, [], 'errors in the console')
  assert.deepEqual(await page.evaluate(() => (viewerTest as TestSurface).counters().errors), [], 'errors in a frame')
  assert.deepEqual(seen.blocked, [], 'addresses outside this computer')
}

export interface Reading {
  now: Ms; level: string | null; status: string; statusTitle: string
  banner?: { kind: string | null; text: string; title: string }
  stale: boolean; ids: AircraftId[]; drawn: AircraftId[]
}
/** What the page says at the end of each step of held time. */
export const readings = (page: Page, totalMs: number, everyMs: number, options: AdvanceOptions = {}): Promise<Reading[]> =>
  soon(`${totalMs} ms of held time in steps`, page.evaluate(async ([total, every, how]) => {
    const t = viewerTest as TestSurface, out: Reading[] = [], by = (id: string) => document.getElementById(id)!
    for (let passed = 0; passed < total; passed += every) {
      await t.clock.advance(every, how)
      const banner = by('banner')
      out.push({
        now: t.clock.serverNow, level: by('status').getAttribute('data-level'), status: by('statusText').textContent ?? '', statusTitle: by('status').title,
        ...(banner.hidden ? {} : { banner: { kind: banner.getAttribute('data-kind'), text: by('bannerText').textContent ?? '', title: banner.title } }),
        stale: document.body.classList.contains('stale'), ids: t.ids(), drawn: t.drawn(),
      })
    }
    return out
  }, [totalMs, everyMs, { drawEvery: 1_000_000, ...options }] as const), 90_000 + totalMs)

// ---------------------------------------------------------------- every frame of some aircraft

export interface Place { now: Ms; lat: number; lon: number; heightM: number; fade: number; ageS: number; iconOpacity?: number }
type Keeping = typeof globalThis & { keptFrames?: { places: Record<string, Place[]>; stop(): void } }

export const startFrames = (page: Page, ids: AircraftId[]): Promise<void> => page.evaluate((which) => {
  const places: Record<string, Place[]> = Object.fromEntries(which.map((id) => [id, []]))
  const stop = (viewerTest as TestSurface).frames.each(({ now, aircraft }) => {
    for (const a of aircraft) places[a.aircraftId]?.push({ now, lat: a.lat, lon: a.lon, heightM: a.wheelHeightM, fade: a.fade, ageS: a.ageS, ...(a.icon ? { iconOpacity: a.icon.opacity } : {}) })
  }, which);
  (globalThis as Keeping).keptFrames = { places, stop }
}, ids)
export const stopFrames = (page: Page): Promise<Record<string, Place[]>> => page.evaluate(() => {
  const kept = (globalThis as Keeping).keptFrames!
  kept.stop()
  return kept.places
})

// ---------------------------------------------------------------- traffic that flies straight on

export const KT = 0.514444, FT = 0.3048, M_PER_DEG = 111_320
export type Compass = 0 | 90 | 180 | 270 // along a meridian or a parallel, so that a straight line needs no spherical sums
export interface Mover {
  id: AircraftId; callsign?: string; registration?: string; typeCode?: string; category?: string
  eastM: number; northM: number        // from the airport's centre, at `START`
  track: Compass; kt: number
  heightFt?: number                    // above the field at `START`; absent: on the ground
  fpm?: number
}
export const hex = (n: number): AircraftId => `icao:b${n.toString(16).padStart(5, '0')}`

export function movers(airport: 'kmsp' | 'testfield' = 'kmsp') {
  const { center, elevationMslFt } = testPack(airport)
  const eastM = (lat: number) => M_PER_DEG * Math.cos((lat * Math.PI) / 180)
  const at = (m: Mover, t: Ms) => {
    const run = (m.kt * KT * (t - START)) / 1000, r = (m.track * Math.PI) / 180, lat0 = center.lat + m.northM / M_PER_DEG
    return {
      lat: lat0 + (run * Math.cos(r)) / M_PER_DEG, lon: center.lon + m.eastM / eastM(center.lat) + (run * Math.sin(r)) / eastM(lat0),
      heightFt: m.heightFt === undefined ? 0 : m.heightFt + ((m.fpm ?? 0) * (t - START)) / MINUTE,
    }
  }
  return {
    at,
    /** Metres ahead of where it truly is at `t`, along its track, and to the right of it. */
    apart(m: Mover, place: { lat: number; lon: number }, t: Ms): { ahead: number; right: number } {
      const true_ = at(m, t), n = (place.lat - true_.lat) * M_PER_DEG, e = (place.lon - true_.lon) * eastM(true_.lat), r = (m.track * Math.PI) / 180
      return { ahead: n * Math.cos(r) + e * Math.sin(r), right: e * Math.cos(r) - n * Math.sin(r) }
    },
    report(m: Mover, observedAt: Ms, more: Partial<PositionReport> = {}): PositionReport {
      const { lat, lon, heightFt } = at(m, observedAt), { callsign, registration, typeCode, category } = m
      return {
        aircraftId: m.id, observedAt, lat, lon, trackDeg: m.track, groundSpeedKt: m.kt, method: 'adsb',
        ...(callsign === undefined ? {} : { callsign }), ...(registration === undefined ? {} : { registration }),
        ...(typeCode === undefined ? {} : { typeCode }), ...(category === undefined ? {} : { category }),
        ...(m.heightFt === undefined ? { ground: 'ground', trueHeadingDeg: m.track } : { ground: 'air', altBaroFt: elevationMslFt + heightFt, baroRateFpm: m.fpm ?? 0 }),
        ...more,
      }
    },
    center,
  }
}
export const batchOf = (now: Ms, positions: PositionReport[]): Batch => ({ providerNow: now, positions })
