// A page of the viewer on a server whose clock stands still, for the tests of what the 3D scene draws; invented aircraft
// to put in it; and the sums that say where a thing must be on the screen. Those are written out here on purpose, from
// the camera's own place, and use nothing the page works out about an aircraft.
import assert, { AssertionError } from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import type { Browser, Page } from 'playwright'
import type { AircraftId, AircraftModel, AirportPack, LonLat, Ms, PollSource, PositionReport, Vec3 } from '@msp-live/model'
import type { AdvanceOptions, CameraPose, TestSurface } from '@msp-live/viewer'
import type { Check, ControlledSource, SampleSourceOptions } from '../harness/index.ts'
import { controlledSource } from '../harness/index.ts'
import { launchBrowser, openPage, startServer } from '../harness/browser.ts'
import type { OpenPageOptions, ServerOptions, TestPage, TestServer } from '../harness/browser.ts'
import { DEG, FT, START } from './flying.ts'
import type { Course, Runway } from './flying.ts'

// ---------------------------------------------------------------- a page

export interface Stage {
  server: TestServer; browser: Browser; page: Page; opened: TestPage
  /** Runs in the page. It cannot see anything from the test file except `arg`, which must be plain. */
  run<T, A = undefined>(fn: (t: TestSurface, arg: A) => T | Promise<T>, arg?: A, limitS?: number): Promise<T>
  advance(ms: number, options?: AdvanceOptions, limitS?: number): Promise<void>
  settled(): Promise<void>
  /** Points the camera, waits until everything for that view has loaded, and draws it. */
  look(target: AircraftId | { lon: number; lat: number; heightM?: number }, from: { headingDeg: number; pitchDeg: number; rangeM: number }): Promise<void>
  place(pose: Partial<CameraPose>): Promise<void>
  /** No error in the console or in a frame, and nothing asked of the outside world. */
  clean(): Promise<void>
}

// The harness ends a part that takes too long as 'timeout'. A page that hangs is the page's fault, so it is said as one.
async function bounded<T>(work: Promise<T>, limitS: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new AssertionError({ message: `${what} did not finish in ${limitS} s` })), limitS * 1000) })
  try { return await Promise.race([work, late]) } finally { clearTimeout(timer) }
}

export async function openStage(check: Check, serverOptions: ServerOptions = {}, pageOptions: OpenPageOptions = {}): Promise<Stage> {
  const server = await startServer({ heldClock: true, ...serverOptions })
  check.after(server.close)
  const browser = await launchBrowser()
  check.after(() => browser.close())
  return stageOn(server, browser, pageOptions)
}

export async function stageOn(server: TestServer, browser: Browser, pageOptions: OpenPageOptions = {}): Promise<Stage> {
  const opened = await openPage(browser, server.url, { width: 800, height: 600, ...pageOptions }), { page } = opened
  const run: Stage['run'] = (fn, arg, limitS = 60) =>
    bounded(page.evaluate(`(${String(fn)})(window.viewerTest, ${JSON.stringify(arg) ?? 'undefined'})`), limitS, 'the page') as ReturnType<typeof run> as never
  await bounded(page.waitForFunction(() => window.viewerTest !== undefined, undefined, { timeout: 0 }), 30, 'opening the page')
  await run((t) => t.ready, undefined, 60)
  const stage: Stage = {
    server, browser, page, opened, run,
    advance: (ms, options, limitS = 60) => run((t, [ms, options]) => t.clock.advance(ms, options ?? undefined), [ms, options ?? null] as const, limitS),
    async settled() {
      const waiting = await run((t) => t.settled().then(() => '', (error: unknown) => String(error)), undefined, 40)
      assert.equal(waiting, '', 'everything has loaded')
    },
    async look(target, from) {
      await run((t, [target, from]) => t.lookAt(target, from), [target, from] as const)
      await stage.advance(50); await stage.settled(); await stage.advance(50)
    },
    async place(pose) {
      await run((t, pose) => t.setCamera(pose), pose)
      await stage.advance(50); await stage.settled(); await stage.advance(50)
    },
    async clean() {
      assert.deepEqual(opened.consoleErrors, [], 'no errors in the console')
      assert.deepEqual(await run((t) => t.counters().errors), [], 'no errors in a frame')
      assert.deepEqual(opened.blocked, [], 'nothing was asked of the outside world')
    },
  }
  await stage.advance(100)
  // The card that greets a first visitor is a dialog: it would take the keys and clicks of the test.
  if (await page.locator('#help').isVisible()) await page.locator('#helpOk').click({ timeout: 5000 })
  await stage.advance(2100) // the list is drawn every 2 s
  return stage
}

/** Clicks with a time limit that ends in an assertion. */
export async function press(page: Page, selector: string): Promise<void> {
  try { await page.locator(selector).click({ timeout: 10_000 }) } catch (error) { assert.fail(`${selector} can be clicked: ${String(error).split('\n')[0]}`) }
}

// ---------------------------------------------------------------- invented aircraft

export interface Craft {
  aircraftId: AircraftId; eastM: number; northM: number // from the airport's centre, at START
  heightM: number; speedKt: number; trackDeg: number; climbFpm?: number; ground?: boolean
  callsign?: string; typeCode?: string; category?: string; registration?: string
}
export const craftId = (n: number): AircraftId => `icao:${(0xb00000 + n).toString(16)}`
const M_PER_DEG = 111320
export const placeAt = (pack: AirportPack, eastM: number, northM: number): { lat: number; lon: number } =>
  ({ lat: pack.center.lat + northM / M_PER_DEG, lon: pack.center.lon + eastM / (M_PER_DEG * Math.cos(pack.center.lat * DEG)) })
export const metresOf = (pack: AirportPack, at: { lat: number; lon: number }): { eastM: number; northM: number } =>
  ({ eastM: (at.lon - pack.center.lon) * M_PER_DEG * Math.cos(pack.center.lat * DEG), northM: (at.lat - pack.center.lat) * M_PER_DEG })
const altitudes = (pack: AirportPack, heightM: number) => ({ altGeomHaeFt: (heightM + pack.ellipsoidHeightM) / FT, altBaroFt: heightM / FT + pack.elevationMslFt })

export function craftReport(pack: AirportPack, craft: Craft, at: Ms): PositionReport {
  const { eastM, northM, heightM, speedKt, trackDeg, climbFpm = 0, ground = false, ...identity } = craft, seconds = (at - START) / 1000, goes = speedKt * 0.514444 * seconds
  return {
    ...identity, observedAt: at, ...placeAt(pack, eastM + goes * Math.sin(trackDeg * DEG), northM + goes * Math.cos(trackDeg * DEG)), ground: ground ? 'ground' : 'air', method: 'adsb',
    ...(ground ? {} : { ...altitudes(pack, heightM + (climbFpm * FT * seconds) / 60), baroRateFpm: climbFpm }), groundSpeedKt: speedKt, trackDeg, trueHeadingDeg: trackDeg,
  }
}
/** Aircraft that go straight on for ever, each reported once a second, 200 ms after it was there. */
export const fleet = (pack: AirportPack, crafts: () => Craft[], options: SampleSourceOptions = {}): ControlledSource<PollSource> =>
  controlledSource((now) => ({ providerNow: now, positions: crafts().map((craft) => craftReport(pack, craft, now - 200)) }), { intervalMs: 1000, ...options })

export type Identity = Pick<PositionReport, 'aircraftId' | 'callsign' | 'typeCode' | 'category'>
/** What a receiver says of an aircraft on a course along a runway (tests/fixtures/flying.ts), which begins at START. */
export function courseReport(pack: AirportPack, runway: Runway, way: Course, identity: Identity, at: Ms): PositionReport {
  const truth = way.at((at - START) / 1000), trackDeg = runway.end.trueBearingDeg
  return {
    ...identity, observedAt: at, ...runway.at({ alongM: truth.alongM, acrossM: 0 }), ground: truth.onSurface ? 'ground' : 'air', method: 'adsb',
    ...(truth.onSurface ? {} : { ...altitudes(pack, truth.heightM), baroRateFpm: (truth.verticalMps / FT) * 60 }),
    groundSpeedKt: truth.speedMps / 0.514444, trackDeg, trueHeadingDeg: trackDeg,
  }
}
export const courseSource = (pack: AirportPack, runway: Runway, way: Course, identity: Identity): ControlledSource<PollSource> =>
  controlledSource((now) => ({ providerNow: now, positions: [courseReport(pack, runway, way, identity, now - 200)] }), { intervalMs: 1000 })

/** The model folders of a project, by id. */
export function modelsIn(...folders: string[]): Map<string, AircraftModel & { folder: string }> {
  return new Map(folders.flatMap((dir) => readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => {
    const folder = join(dir, entry.name)
    return [entry.name, { ...JSON.parse(readFileSync(join(folder, 'model.json'), 'utf8')) as AircraftModel, folder }] as const
  })))
}

// ---------------------------------------------------------------- where things are on the screen

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const plus = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
export const apart = (a: Vec3, b: Vec3): number => Math.hypot(...plus(a, b, -1))

/** Earth-fixed metres (WGS84). */
export function earth({ lat, lon }: { lat: number; lon: number }, heightM: number): Vec3 {
  const e2 = 0.00669437999014, s = Math.sin(lat * DEG), c = Math.cos(lat * DEG), n = 6378137 / Math.sqrt(1 - e2 * s * s)
  return [(n + heightM) * c * Math.cos(lon * DEG), (n + heightM) * c * Math.sin(lon * DEG), (n * (1 - e2) + heightM) * s]
}
/** A direction at a place, as east, north and up. */
export function toward({ lat, lon }: { lat: number; lon: number }, headingDeg: number, pitchDeg: number): Vec3 {
  const sl = Math.sin(lon * DEG), cl = Math.cos(lon * DEG), sp = Math.sin(lat * DEG), cp = Math.cos(lat * DEG)
  const east: Vec3 = [-sl, cl, 0], north: Vec3 = [-sp * cl, -sp * sl, cp], up: Vec3 = [cp * cl, cp * sl, sp], level = Math.cos(pitchDeg * DEG)
  return plus(plus(plus([0, 0, 0], east, Math.sin(headingDeg * DEG) * level), north, Math.cos(headingDeg * DEG) * level), up, Math.sin(pitchDeg * DEG))
}
export interface Eye { at: Vec3; right: Vec3; up: Vec3; forward: Vec3 }
export function eyeOf(camera: CameraPose): Eye {
  assert.ok(Math.abs(Math.sin(camera.rollDeg * DEG)) < 0.001, `the camera is level: ${camera.rollDeg}`)
  const forward = toward(camera, camera.headingDeg, camera.pitchDeg), right = toward(camera, camera.headingDeg + 90, 0)
  return { at: earth(camera, camera.heightM), right, forward, up: cross(right, forward) }
}
/** Where a point is seen: right and down from the middle of the view, for a lens of 1 px; and how far ahead it is. */
export function seen(eye: Eye, point: Vec3): { x: number; y: number; ahead: number } {
  const to = plus(point, eye.at, -1), ahead = dot(to, eye.forward)
  return { x: dot(to, eye.right) / ahead, y: -dot(to, eye.up) / ahead, ahead }
}
export const bearing = (dx: number, dy: number): number => (Math.atan2(dx, -dy) / DEG + 360) % 360 // 0 up the screen, 90 right
export const between = (a: number, b: number): number => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180)

/** Where a nose points on the screen, for an aircraft at this place with this heading and pitch. The lens does not matter. */
export function noseOnScreen(eye: Eye, at: { lat: number; lon: number }, heightM: number, headingDeg: number, pitchDeg: number): number {
  const here = earth(at, heightM), ahead = plus(here, toward(at, headingDeg, pitchDeg), 0.02 * apart(here, eye.at)), a = seen(eye, here), b = seen(eye, ahead)
  return bearing(b.x - a.x, b.y - a.y)
}

export interface Lens { px: number; x: number; y: number; worstPx: number }
/** The lens and the middle of the view that fit these screen places best, and how far off the worst of them is. */
export function lensOf(eye: Eye, points: { at: Vec3; screen: { x: number; y: number } }[]): Lens {
  assert.ok(points.length >= 3, `${points.length} points tell a lens`)
  const all = points.map(({ at, screen }) => ({ ...seen(eye, at), screen })), n = all.length, sum = (of: (p: (typeof all)[number]) => number) => all.reduce((s, p) => s + of(p), 0)
  const mx = sum((p) => p.x) / n, my = sum((p) => p.y) / n, sx = sum((p) => p.screen.x) / n, sy = sum((p) => p.screen.y) / n
  const px = sum((p) => (p.x - mx) * (p.screen.x - sx) + (p.y - my) * (p.screen.y - sy)) / sum((p) => (p.x - mx) ** 2 + (p.y - my) ** 2)
  const x = sx - px * mx, y = sy - px * my
  return { px, x, y, worstPx: Math.max(...all.map((p) => Math.hypot(x + px * p.x - p.screen.x, y + px * p.y - p.screen.y))) }
}
/** px of the lens for a camera's angle, which is Cesium's: across the longer side of the canvas. */
export const lensPx = (camera: CameraPose, canvas: { width: number; height: number }): number => Math.max(canvas.width, canvas.height) / 2 / Math.tan((camera.fovDeg * DEG) / 2)
export async function canvasOf(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator('#scene canvas').first().boundingBox({ timeout: 5000 })
  assert.ok(box, 'the map has a size')
  return box
}

// ---------------------------------------------------------------- pictures

export interface Picture { width: number; height: number; at(x: number, y: number): [r: number, g: number, b: number] }
export async function pictureOf(page: Page): Promise<Picture> { return readPng(await page.screenshot({ type: 'png', timeout: 30_000 })) }
/** What Chromium writes: 8 bits, RGB or RGBA, not interlaced. */
export function readPng(file: Buffer): Picture {
  let at = 8, width = 0, height = 0, channels = 0
  const parts: Buffer[] = []
  while (at < file.length) {
    const length = file.readUInt32BE(at), kind = file.toString('latin1', at + 4, at + 8), data = file.subarray(at + 8, at + 8 + length)
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); channels = data[9] === 6 ? 4 : 3
      assert.ok(data[8] === 8 && (data[9] === 6 || data[9] === 2) && data[12] === 0, 'a picture this test can read')
    } else if (kind === 'IDAT') parts.push(data)
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(parts)), row = width * channels, out = Buffer.alloc(row * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]!
    for (let i = 0; i < row; i++) {
      const left = i >= channels ? out[y * row + i - channels]! : 0, above = y ? out[(y - 1) * row + i]! : 0, corner = y && i >= channels ? out[(y - 1) * row + i - channels]! : 0
      const guess = left + above - corner, a = Math.abs(guess - left), b = Math.abs(guess - above), c = Math.abs(guess - corner)
      const add = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? above : filter === 3 ? (left + above) >> 1 : a <= b && a <= c ? left : b <= c ? above : corner
      out[y * row + i] = raw[y * (row + 1) + 1 + i]! + add
    }
  }
  return { width, height, at: (x, y) => { const i = (Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * channels; return [out[i]!, out[i + 1]!, out[i + 2]!] } }
}
export const lightness = ([r, g, b]: readonly [number, number, number]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b

// ---------------------------------------------------------------- ground shapes

export interface Flat { x: number; y: number } // metres
export const flat = (pack: AirportPack, [lon, lat]: LonLat): Flat => { const { eastM, northM } = metresOf(pack, { lat, lon }); return { x: eastM, y: northM } }
export function toLine(p: Flat, line: readonly Flat[], closed = false): number {
  let best = Infinity
  const all = closed ? [...line, line[0]!] : line
  for (let i = 0; i < all.length; i++) {
    const b = all[i]!, a = all[i - 1] ?? b, dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy, u = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0
    best = Math.min(best, Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy))
  }
  return best
}
/** Counted by turns, so that a strip which bends over itself has no hole there. */
export function inside(p: Flat, ring: readonly Flat[]): boolean {
  let turns = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!, b = ring[i]!, side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
    if (a.y <= p.y && b.y > p.y && side > 0) turns++
    else if (a.y > p.y && b.y <= p.y && side < 0) turns--
  }
  return turns !== 0
}
