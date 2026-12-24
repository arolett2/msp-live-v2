// Measures how fast the old page and the new one draw, one after the other on the same simulated rush, for PERF-1:
//
//   OLD_APP=<folder of the old app> node tools/perf.ts --out <file.json> [--headless [--views Airport,Close-up]]
//
// It opens a visible window for most of an hour, which must stay in front on a computer that does nothing else. The file
// is a SpeedReport (tests/fixtures/speed.ts): every time between two frames. PERF-1 judges it, not this tool.
// --headless opens no window and measures each view once: a trial of the tool, which PERF-1 refuses whatever it shows.
import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { crc32, deflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import type { Page } from 'playwright'
import type { AirportPack, MapSetup, Ms, PollSource } from '@msp-live/model'
import { DEFAULT_CONFIG, loadPack } from '@msp-live/server'
import { readReadsb } from '@msp-live/source-kit'
import { createScenario } from '../sources/simulator/index.ts'
import { viewNames } from '../tests/fixtures/pairs.ts'
import { rowOf } from '../tests/fixtures/readsb.ts'
import { APPS, RUNS, SIZES, VIEW_MS, compareSpeed } from '../tests/fixtures/speed.ts'
import type { SpeedReport, SpeedRun } from '../tests/fixtures/speed.ts'
import { startServer } from '../tests/harness/browser.ts'
import { builtPages, repositoryRoot, startOldApp, temporaryFolder } from '../tests/harness/index.ts'

type App = (typeof APPS)[number]
type Size = (typeof SIZES)[number]
export type Written = SpeedReport & { measured: string } // in words, for whoever reads the file

const SEED = 7
export const TRIAL = 'a trial without a window, on the rush' // in place of the 'rush' that PERF-1 wants
const LEAD_MS = 28_000                 // of traffic before the first view opens: the page and its models have loaded by then
const SETTLE_MS = 6000                 // the camera flies for 1.8 s, then the map loads
const EVERY_MS = SETTLE_MS + VIEW_MS + 1000 // from one view to the next, so that both apps show each view at the same part of the rush
const MAP_LATE_MS = 2500
const BUSY = 0.15                      // of all processors: a working builder or test run is above it, an idle desktop below
const CALM_MS = 3000, CALM_WITHIN_MS = 60_000 // what ran just before, like the type check of verify, may still be ending
const DENSITY = 2                      // the screens this is looked at on; the old scripts/perf-compare.cjs used it too

// ---------------------------------------------------------------- what is measured, and when

export interface Turn { run: number; size: Size; app: App }
/** One page each, in order: the old app and right after it the new one. */
export const turns = (runs: number): Turn[] =>
  Array.from({ length: runs }, (_, i) => SIZES.flatMap((size) => APPS.map((app) => ({ run: i + 1, size, app })))).flat()
export const minutesFor = (count: number, views: number): number => Math.ceil((count * (CALM_MS + LEAD_MS + views * EVERY_MS)) / 60_000)

const processorTimes = (): { busy: number; all: number } => {
  const times = cpus().map(({ times }) => times), all = times.reduce((sum, { user, nice, sys, idle, irq }) => sum + user + nice + sys + idle + irq, 0)
  return { busy: all - times.reduce((sum, { idle }) => sum + idle, 0), all }
}
const load = async (): Promise<number> => {
  const before = processorTimes()
  await sleep(CALM_MS)
  const after = processorTimes()
  return (after.busy - before.busy) / (after.all - before.all)
}
/** Waits a little for other work to end, and throws when it does not. */
export const waitForCalm = async (measure: () => Promise<number>, tries = CALM_WITHIN_MS / CALM_MS): Promise<number> => {
  let share = 1
  for (let i = 0; i < tries; i++) if ((share = await measure()) <= BUSY) return share
  throw new Error(`This computer is busy: ${percent(share)} of its processors are in use, and the limit is ${percent(BUSY)}. Stop the other work and start again.`)
}
const distinct = (errors: string[]): string => [...new Set(errors)].join('\n')
const percent = (share: number): string => `${Math.round(share * 100)}%`

// ---------------------------------------------------------------- one feed for both apps

/** The rush from its beginning, as a feed sends it: the same aircraft at the same moments, whenever it is started. */
export const createRush = (pack: AirportPack, startMs: Ms): { answer(now: Ms): { now: Ms; ac: object[] } } => {
  const scenario = createScenario('rush', SEED, pack, { startMs })
  return { answer: (now) => ({ now, ac: (scenario.batch(now).positions ?? []).map((report) => ({ ...rowOf(report), seen_pos: (now - report.observedAt) / 1000 })) }) }
}

interface Closes { close(): Promise<unknown> }
interface Feed extends Closes { url: string; startedAt: Ms; source: PollSource }
const startFeed = async (pack: AirportPack): Promise<Feed> => {
  const startedAt = Date.now(), rush = createRush(pack, startedAt)
  const server = createServer((_, reply) => { reply.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(rush.answer(Date.now()))) })
  await new Promise<void>((resolve, reject) => { server.once('error', reject).listen(0, '127.0.0.1', resolve) })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ac`
  return {
    url, startedAt,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }),
    source: { // the old server asks every 2 s as well
      interfaceVersion: 1, id: 'rush-feed', name: 'The same rush', provides: ['positions'], mode: 'poll', limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 3000 },
      terms: { attribution: 'Made up', use: 'any', mayRecord: true, mayRedistribute: true }, intervalMs: 2000, idleIntervalMs: 2000,
      poll: async () => readReadsb(await (await fetch(url)).json(), { sourceId: 'rush-feed', list: 'ac' }),
    },
  }
}

// ---------------------------------------------------------------- the same map for both

// The map of the old page, which the owner's copy of the new one has as well. Every tile is answered here with one
// picture, so both load, decode and draw equally many.
const TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/'
const MAP: MapSetup = {
  mapVersion: 1, kind: 'map', id: 'same', name: 'The map of the old page', tiles: [{ url: `${TILES}{z}/{y}/{x}`, maxZoom: 19 }],
  drawnSurface: 'never', credit: 'Local pictures', use: 'unconfirmed',
}
/** A PNG of 256 x 256 whose colours change from pixel to pixel, as a photograph's do. */
export const tilePicture = (): Buffer => {
  const size = 256, rows = Buffer.alloc(size * (1 + size * 3)) // each row begins with a 0: no filter
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < 3; c++) rows[y * (1 + size * 3) + 1 + x * 3 + c] = 90 + ((x * 7 + y * 13 + ((x * y) >> 3) + c * 5) % 60)
  const chunk = (kind: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4)
    length.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header.set([8, 2], 8) // 8 bits, RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

// ---------------------------------------------------------------- the pages

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any                       // the old page has no types, and the new one shares its name with the other pages
/** What differs between the two: how a page is asked, never what is measured. These run in the page. */
const ASK: Record<App, { button: string; aircraft(): number; mapLoaded(): boolean }> = {
  old: { button: 'data-preset', aircraft: () => (globalThis as Loose).mspLive?.planes.size ?? 0, mapLoaded: () => (globalThis as Loose).viewer.scene.globe.tilesLoaded },
  new: { button: 'data-view', aircraft: () => (globalThis as Loose).viewerTest?.ids().length ?? 0, mapLoaded: () => (globalThis as Loose).viewerTest.scene().map.tilesPending === 0 },
}

const openPage = async (app: App, url: string, { width, height }: Size, headless: boolean, picture: Buffer, errors: string[], opened: Opened): Promise<Page> => {
  const browser = await opened.add(chromium.launch({
    headless, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, // this tool closes it, with the rest
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
  }))
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: DENSITY, serviceWorkers: 'block' }), origin = new URL(url).origin
  const wrong = (what: string): void => { errors.push(`${app}: ${what}`) }
  await context.route('**/*', (route) => {
    const asked = new URL(route.request().url())
    if (asked.origin === origin) return app === 'old' && asked.pathname === '/api/route' ? route.fulfill({ json: { route: null } }) : route.continue() // its server would ask the internet
    if (asked.href.startsWith(TILES)) return route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: picture })
    wrong(`asked for ${asked.href}`)
    return route.abort()
  })
  // Daylight and no welcome in both: the keys of the old page, then those of the new one.
  await context.addInitScript(() => { for (const [key, value] of [['mspLive.night.v1', 'day'], ['mspLive.onboarded.v1', '1'], ['viewer.lighting', 'day'], ['viewer.welcomed', '1']] as const) localStorage.setItem(key, value) })
  const page = await context.newPage()
  page.on('pageerror', (error) => wrong(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') wrong(`${message.text()} (${message.location().url})`) })
  page.on('response', (response) => { if (response.status() >= 400) wrong(`${response.status()} for ${response.url()}`) })
  page.on('crash', () => wrong('the page crashed'))
  await page.goto(url)
  await page.waitForFunction(ASK[app].aircraft, null, { timeout: LEAD_MS })
  return page
}

/** Runs in the page: every time between two frames for `lastsMs` or a little more. */
export const measureFrames = (lastsMs: number): Promise<Pick<SpeedRun, 'startedAt' | 'endedAt' | 'frameMs' | 'hidden'>> => new Promise((resolve) => {
  const frameMs: number[] = []
  let startedAt = 0, last = 0, { hidden } = document
  const seen = (): void => { hidden ||= document.hidden }
  document.addEventListener('visibilitychange', seen)
  const frame = (at: number): void => {
    const now = Date.now()
    if (startedAt === 0) startedAt = now
    else frameMs.push(at - last)
    last = at
    if (now - startedAt < lastsMs) { requestAnimationFrame(frame); return }
    document.removeEventListener('visibilitychange', seen)
    resolve({ startedAt, endedAt: now, frameMs, hidden })
  }
  requestAnimationFrame(frame)
})

const about = (page: Page): Promise<{ userAgent: string; renderer: string; size: Size; density: number }> => page.evaluate(() => {
  // The card that draws the page itself: this gives the context that its canvas has.
  const canvas = document.querySelector<HTMLCanvasElement>('#scene canvas'), gl = canvas?.getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info')
  return {
    userAgent: navigator.userAgent, renderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '',
    size: { width: innerWidth, height: innerHeight }, density: canvas ? canvas.width / canvas.clientWidth : 0,
  }
})

// ---------------------------------------------------------------- everything that has to be closed

/** Closes the newest first, also what was still starting when it was told to close. */
export const createOpened = () => {
  const all: Promise<Closes>[] = []
  const closeAll = async (): Promise<void> => {
    const problems: unknown[] = []
    for (let one = all.pop(); one; one = all.pop()) {
      const thing = await one.catch(() => undefined) // whoever waited for it has been told
      try { await thing?.close() } catch (error) { problems.push(error) }
    }
    if (problems.length > 0) throw new Error(`Not everything was closed: ${problems.map(String).join('; ')}`)
  }
  let closing = Promise.resolve()
  return {
    add<T extends Closes>(starting: Promise<T>): Promise<T> { all.push(starting); return starting },
    close(): Promise<void> { return closing = closing.catch(() => {}).then(closeAll) }, // a second call waits for the first
  }
}
type Opened = ReturnType<typeof createOpened>

// ---------------------------------------------------------------- the run

interface Asked { headless: boolean; views: string[]; pack: AirportPack; report: Written; opened: Opened; stopped: AbortSignal }

const measureTurn = async ({ app, run, size }: Turn, { headless, views, pack, report, opened, stopped }: Asked, pluginsDir: string, picture: Buffer): Promise<void> => {
  const feed = await opened.add(startFeed(pack))
  const { url } = app === 'old' ? await opened.add(startOldApp({ feedUrl: feed.url })) : await opened.add(startServer({ sources: [feed.source], pluginsDir, settings: { map: MAP.id } }))
  stopped.throwIfAborted()
  const page = await openPage(app, url, size, headless, picture, report.errors, opened), ask = ASK[app], what = await about(page)
  if (what.density !== DENSITY) throw new Error(`the ${app} page draws ${what.density} dots for each point, not ${DENSITY}: the two cannot be compared`)
  report.userAgent[app] = what.userAgent
  report.renderer[app] = what.renderer
  for (const [i, view] of views.entries()) {
    const wrong = (text: string): void => { report.errors.push(`${app}, ${view}, ${size.width}x${size.height}, run ${run}: ${text}`) }
    await sleep(Math.max(0, feed.startedAt + LEAD_MS + i * EVERY_MS - Date.now()), undefined, { signal: stopped })
    // From the page's own button, without a mouse: a pointer over the scene would make either page look for an aircraft under it.
    await page.locator(`#viewButtons button[${ask.button}="${view}"]`).evaluate((button: HTMLButtonElement) => button.click())
    await sleep(SETTLE_MS, undefined, { signal: stopped })
    await page.waitForFunction(ask.mapLoaded, null, { timeout: MAP_LATE_MS }).catch(() => { wrong('the map was still loading when it was measured') })
    // Both pages say which view they are in; Close-up is a Follow. Otherwise this would measure the view before it.
    const inView = view === 'Close-up' ? '#btnFollow' : `#viewButtons button[${ask.button}="${view}"]`
    if (await page.locator(inView).getAttribute('aria-pressed') !== 'true') wrong('the page was not in this view when it was measured')
    const aircraft = await page.evaluate(ask.aircraft), frames = await page.evaluate(measureFrames, VIEW_MS)
    report.runs.push({ app, run, size: what.size, view, ...frames, trafficMs: frames.startedAt - feed.startedAt, aircraft })
  }
}

const measureAll = async (asked: Asked): Promise<void> => {
  const { headless, views, opened, stopped } = asked
  const pluginsDir = temporaryFolder('speed-map'), folder = join(pluginsDir, 'visuals/map', MAP.id), picture = tilePicture()
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'map.json'), JSON.stringify(MAP))
  await builtPages()
  const all = turns(headless ? 1 : RUNS)
  for (const [i, turn] of all.entries()) {
    const share = headless ? await load() : await waitForCalm(load) // nothing of ours runs at this moment
    stopped.throwIfAborted()
    try { await measureTurn(turn, asked, pluginsDir, picture) } finally { await opened.close() }
    // PERF-1 would refuse the report: better now than at the end of the hour.
    if (!headless && asked.report.errors.length > 0) throw new Error(`Stopped, and nothing was written:\n${distinct(asked.report.errors)}`)
    console.log(`${i + 1} of ${all.length}: ${turn.app} app, ${turn.size.width}x${turn.size.height}, run ${turn.run}; ${percent(share)} of the processors were in use before it`)
  }
}

const options = (): { out: string; headless: boolean; views: string[]; pack: AirportPack } => {
  const { values: { out, headless, views } } = parseArgs({ options: { out: { type: 'string' }, headless: { type: 'boolean', default: false }, views: { type: 'string' } } })
  if (!out) throw new Error('Say where to write: node tools/perf.ts --out <file.json>')
  if (views !== undefined && !headless) throw new Error('--views is for a trial: add --headless. The real measurement is of every view.')
  const pack = loadPack(join(repositoryRoot, 'airports', DEFAULT_CONFIG.airport)), all = viewNames(pack), some = views?.split(',').map((name) => name.trim()) ?? all
  for (const name of some) if (!all.includes(name)) throw new Error(`There is no view "${name}". There are: ${all.join(', ')}.`)
  const { OLD_APP } = process.env
  if (!OLD_APP || !existsSync(join(OLD_APP, 'node_modules'))) throw new Error('OLD_APP must name the folder of the old app, with its packages installed.')
  try { accessSync(dirname(resolve(out)), constants.W_OK) } catch { throw new Error(`Nothing can be written in ${dirname(resolve(out))}.`) } // now, not in an hour
  return { out: resolve(out), headless, views: some, pack }
}

const main = async (): Promise<void> => {
  const { out, headless, views, pack } = options(), count = turns(headless ? 1 : RUNS).length, minutes = minutesFor(count, views.length)
  console.log(headless
    ? `A trial without a window, about ${minutes} minutes. PERF-1 refuses its report.`
    : `This takes about ${minutes} minutes. A browser window opens ${count} times: leave it in front, uncovered, and do nothing else on this computer until it is done. Ctrl+C stops it.`)
  const stop = new AbortController(), opened = createOpened()
  const report: Written = {
    traffic: headless ? TRIAL : 'rush', userAgent: { old: '', new: '' }, renderer: { old: '', new: '' }, errors: [], runs: [],
    measured: `Times between animation frames (requestAnimationFrame), taken in each page for ${VIEW_MS / 1000} s, ${SETTLE_MS / 1000} s after its view button was pressed. `
      + `Both apps: the simulated rush, seed ${SEED}, from its beginning through one feed; daylight; ${DENSITY} dots for each point; the old page's map with one local picture for every tile; a new browser and server for each app, size and run. `
      + 'The new server runs in development mode, which tells how many aircraft the page has.',
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => {
    if (stop.signal.aborted) process.exit(1) // asked twice
    console.error('Stopping, and closing what was opened.')
    stop.abort(new Error(`Stopped by ${signal}. Nothing was written.`))
    opened.close().catch(() => {})     // ends whatever the measurement waits for; below it is closed again, and a problem told
  })
  // A dark screen draws nothing, and nobody touches this computer for an hour. It ends with this process.
  if (!headless && process.platform === 'darwin') spawn('/usr/bin/caffeinate', ['-d', '-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => console.warn('Keep the screen from going dark.')).unref()
  try { await measureAll({ headless, views, pack, report, opened, stopped: stop.signal }) } catch (error) { throw stop.signal.aborted ? stop.signal.reason : error }
  writeFileSync(out, JSON.stringify(report))
  console.log(compareSpeed(report, views).lines.join('\n'))
  if (report.errors.length > 0) console.log(`Errors, which PERF-1 does not allow:\n${distinct(report.errors)}`)
  console.log(`Wrote ${report.runs.length} measurements to ${out}`)
}

if (import.meta.main) {
  try { await main() } catch (error) {
    console.error((error as Error).message)
    process.exitCode = 1
  }
  process.exit()                       // a started server may leave a timer behind
}
