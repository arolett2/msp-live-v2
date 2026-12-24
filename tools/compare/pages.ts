// The two apps' pages, each on a clock that this tool moves. Both sides offer the same few actions, so that index.ts does
// the same to both.
import type { Ms } from '@msp-live/model'
import { DEFAULT_CONFIG } from '@msp-live/server'
import type { FilmReport, TestSurface } from '@msp-live/viewer'
import type { Browser, BrowserContext, Page } from 'playwright'
import { PICTURE } from '../../tests/fixtures/pairs.ts'
import type { LIGHTS, PictureInfo } from '../../tests/fixtures/pairs.ts'
import { tilePicture } from './tiles.ts'
import { POLL_MS, SOURCE_NAME } from './traffic.ts'
import type { OldFeed } from './traffic.ts'

export type Film = NonNullable<PictureInfo['film']>
export type Light = (typeof LIGHTS)[number]
export interface GroundSide {
  page: Page
  advance(to: Ms): Promise<void>
  still(): Promise<void>               // waits, in real time, until all of this moment is loaded and drawn
  see(): Promise<Pick<PictureInfo, 'aircraft' | 'camera'>>
}
export interface ViewerSide extends GroundSide {
  openView(name: string): Promise<void>
  setLight(light: Light): Promise<void>
  film(): Promise<Film | undefined>    // the one that is running
  errors(): Promise<string[]>          // that the page itself caught, in a frame
}
/** The old app's own rule for a take-off that its camera can film. */
export interface OldViewer extends ViewerSide { departs(): Promise<boolean> }
/** What the pages of one app asked for and threw. */
export interface Kept { errors: string[]; outside: string[]; tiles: number }

const FRAME_MS = 100                   // of held time between two frames of a page: each is drawn, and time is short
const LOADED_MS = 60_000               // of real time for a page to start, or for one moment to load
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

// Both apps ask for the tiles of one map, at the same addresses. They are answered here.
export const MAP_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const TILE = new RegExp(`^${MAP_URL.slice(0, MAP_URL.indexOf('{')).replaceAll('.', '\\.')}(\\d+)/(\\d+)/(\\d+)$`)

// A browser context in which only this app's own server is really asked.
async function openContext(browser: Browser, url: string, kept: Kept): Promise<BrowserContext> {
  const { origin } = new URL(url), context = await browser.newContext({ viewport: PICTURE, deviceScaleFactor: 1, serviceWorkers: 'block' })
  await context.route('**/*', (route) => {
    const asked = route.request().url()
    if (new URL(asked).origin === origin) return route.continue()
    const tile = TILE.exec(asked)
    if (!tile) { kept.outside.push(asked); return route.abort() }
    kept.tiles++
    const [z, y, x] = tile.slice(1).map(Number) as [number, number, number]
    return route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: tilePicture(z, x, y) })
  })
  context.on('page', (page) => page.on('pageerror', (error) => { kept.errors.push(String(error.stack ?? error)) }))
  return context
}
async function until(what: string, is: () => Promise<boolean>, everyMs = 50): Promise<void> {
  for (const end = Date.now() + LOADED_MS; !await is(); await pause(everyMs)) if (Date.now() > end) throw new Error(`not within ${LOADED_MS / 1000} s: ${what}`)
}
// Nothing keeps the focus, so that the next key is for the page and not for a control.
const click = (page: Page, selector: string): Promise<void> => page.evaluate((selector) => {
  const control = document.querySelector<HTMLElement>(selector)
  if (!control) throw new Error(`there is no ${selector}`)
  control.click()
  ;(document.activeElement as HTMLElement | null)?.blur()
}, selector)
const markers = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<SVGElement>('#markers g[data-id]')].map((one) => one.dataset['id']!))
const addresses = (ids: string[]): string[] => ids.map((id) => id.replace(/^icao:/, '')).sort()

// ---------------------------------------------------------------- the old app

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any                       // the old page has no types
interface OldWindow { mspLive?: Loose; viewer: Loose; openRequests: number }

const SERVER_WAIT_MS = 2050            // its server answers from memory for 2 s, by this computer's clock
const STILL_FRAMES = 8                 // in a row, with nothing more to load

async function openOld(browser: Browser, url: string, path: string, feed: OldFeed, clock: { now: Ms }, kept: Kept): Promise<{ page: Page; advance: GroundSide['advance'] }> {
  const context = await openContext(browser, url, kept)
  await context.route(`${url}/api/aircraft`, async (route) => {
    // The page's time stands still meanwhile, so each of its questions is one to the feed, about the moment it has.
    await pause(Math.max(0, feed.askedAt + SERVER_WAIT_MS - Date.now()))
    const response = await route.fetch(), said = await response.json() as { serverTime: Ms; now: Ms; fetchedAt: Ms }
    // The ground map writes its server's time, so that becomes the held one. The 3D page only works out ages from it, and
    // would look for them in its server's history, which has this computer's time.
    const ahead = path === '/' ? 0 : clock.now - said.serverTime
    await route.fulfill({ response, json: { ...said, source: SOURCE_NAME, serverTime: said.serverTime + ahead, now: said.now + ahead, fetchedAt: said.fetchedAt + ahead } })
  })
  await context.route(`${url}/api/route?*`, (route) => route.fulfill({ json: { route: null } })) // its server would ask the internet
  await context.route(`**/api/${DEFAULT_CONFIG.airport.toUpperCase()}`, (route) => route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } })) // the airport's broadcasts: none
  await context.addInitScript(() => {
    if (location.origin === 'null') return // the empty page before it
    localStorage.setItem('mspLive.onboarded.v1', '1')
    localStorage.setItem('mspLive.night.v1', 'day')
    // A fault of the old app: by day, or once it is hidden, an aircraft whose landing light was lit has its lights put out
    // together with a number that is kept among them (js/night.js, hideAll). That throws, and the picture stops for good.
    Object.defineProperty(Number.prototype, 'show', { set() {} })
    const page = window as unknown as OldWindow, ask = window.fetch.bind(window)
    page.openRequests = 0
    window.fetch = async (...given) => {
      page.openRequests++
      try { const reply = await ask(...given); return new Response(await reply.arrayBuffer(), reply) } finally { page.openRequests-- }
    }
  })
  const page = await context.newPage()
  await page.clock.install({ time: clock.now - 60_000 }) // it runs until the next line has been done, however long that takes
  await page.clock.pauseAt(clock.now)
  await page.goto(new URL(path, url).href)
  const answered = (): Promise<boolean> => page.evaluate(() => (window as unknown as OldWindow).openRequests === 0)
  await until('the old page has its first answers', answered)
  return {
    page,
    async advance(to) {
      while (clock.now < to) {
        const step = Math.min(FRAME_MS, to - clock.now)
        clock.now += step
        await page.clock.fastForward(step) // one frame
        if (!await answered()) { await until('the old server answers', answered, 5); await answered() } // once more: the page then has read it
      }
    },
  }
}

export async function openOldViewer(browser: Browser, url: string, feed: OldFeed, clock: { now: Ms }, kept: Kept): Promise<OldViewer> {
  const { page, advance } = await openOld(browser, url, '/', feed, clock, kept)
  await until('the old page starts', () => page.evaluate(() => {
    const { mspLive } = window as unknown as OldWindow
    return mspLive?.planes.size > 0 && document.querySelectorAll('#viewButtons .rwy').length > 0
  }))
  return {
    page, advance,
    // A frame drawn here takes none of the page's time. The list is written every two seconds, of which this moment may be
    // the last, and at every key in the search field: the event makes it so.
    async still() {
      await page.evaluate(() => { document.getElementById('search')!.dispatchEvent(new Event('input')) })
      let quiet = 0
      await until('the old page has loaded everything', async () => {
        const loaded = await page.evaluate(() => {
          const { mspLive, viewer } = window as unknown as OldWindow
          viewer.render()
          return viewer.scene.globe.tilesLoaded && [...mspLive.planes.values()].every((p: Loose) => !p.loadingFam && (!p.model?.show || p.model.ready) && (!p.ring?.show || p.ring.ready))
        })
        quiet = loaded ? quiet + 1 : 0
        return quiet >= STILL_FRAMES
      }, 15)
    },
    openView: (name) => click(page, `#viewButtons button[data-preset="${name}"]`),
    setLight: (light) => page.evaluate((light) => { (window as unknown as OldWindow).mspLive.night.set(light) }, light),
    film: () => page.evaluate(() => {
      const { chase, tour, debug: { takeoff } } = (window as unknown as OldWindow).mspLive
      if (tour.state.running) return { camera: 'tour' as const }
      if (chase.state.running) return { camera: 'arrival' as const, aircraft: chase.state.hex as string }
      if (takeoff.state.running) return { camera: 'takeoff' as const, aircraft: takeoff.state.hex as string }
      return undefined
    }),
    errors: () => page.evaluate(() => [...(window as unknown as OldWindow).mspLive.debug.renderErrors] as string[]),
    departs: () => page.evaluate(() => (window as unknown as OldWindow).mspLive.debug.takeoff.findDeparture() !== null),
    see: async () => ({
      aircraft: addresses(await page.evaluate(() => [...(window as unknown as OldWindow).mspLive.planes.keys()] as string[])),
      camera: await page.evaluate(() => {
        const { camera } = (window as unknown as OldWindow).viewer.scene, { longitude, latitude, height } = camera.positionCartographic, deg = (r: number): number => (r * 180) / Math.PI
        return { lon: deg(longitude), lat: deg(latitude), heightM: height, headingDeg: deg(camera.heading), pitchDeg: deg(camera.pitch) }
      }),
    }),
  }
}
export async function openOldGround(browser: Browser, url: string, feed: OldFeed, clock: { now: Ms }, kept: Kept): Promise<GroundSide> {
  const { page, advance } = await openOld(browser, url, '/ground.html', feed, clock, kept)
  return { page, advance, still: async () => {}, see: async () => ({ aircraft: addresses(await markers(page)) }) }
}

// ---------------------------------------------------------------- the new app

const on = async <R, A = undefined>(page: Page, fn: (t: TestSurface, arg: A) => R | Promise<R>, arg?: A): Promise<R> => {
  const surface = await page.evaluateHandle(() => globalThis.viewerTest as TestSurface)
  try { return await (surface.evaluate as (fn: unknown, arg: unknown) => Promise<R>)(fn, arg) } finally { await surface.dispose().catch(() => {}) }
}
// Its server's clock is held, and the page's goes with it. `startMs`: the first answer of the feed.
async function openNew(browser: Browser, url: string, path: string, startMs: Ms, kept: Kept): Promise<{ page: Page; advance: GroundSide['advance'] }> {
  const context = await openContext(browser, url, kept), page = await context.newPage()
  await page.goto(new URL(path, url).href)
  await until('the new page starts', () => page.evaluate(() => globalThis.viewerTest !== undefined))
  await on(page, (t) => t.ready)
  return {
    page,
    // The server's clock goes a step ahead of the page's. A report from up to a quarter second ahead would draw everything
    // that far behind, so the step in which the feed is asked is a short one.
    advance: (to) => on(page, async (t, { to, startMs, frameMs, pollMs, shortMs }) => {
      for (let now = t.clock.serverNow; now < to; now = t.clock.serverNow) {
        const answer = startMs + Math.floor((now - startMs) / pollMs + 1) * pollMs
        const next = Math.min(to, now < answer - shortMs ? answer - shortMs : answer)
        await t.clock.advance(next - now, { frameMs, drawEvery: 1_000_000 }) // the last frame is always drawn
      }
    }, { to, startMs, frameMs: FRAME_MS, pollMs: POLL_MS, shortMs: 10 }),
  }
}
export async function openNewViewer(browser: Browser, url: string, startMs: Ms, kept: Kept): Promise<ViewerSide> {
  const { page, advance } = await openNew(browser, url, '/', startMs, kept)
  await click(page, '#helpOk')         // the card for a first visit
  return {
    page, advance,
    still: () => on(page, (t) => t.settled()),
    openView: (name) => click(page, `#viewButtons button[data-view="${name}"]`),
    async setLight(light) {
      for (let i = 0; i < 3 && await on(page, (t) => t.scene().lighting) !== light; i++) await click(page, '#btnNight')
    },
    async film() {
      const film = await on(page, (t): FilmReport | null => t.film() ?? null)
      return film && !film.ended ? { camera: film.camera, ...(film.camera === 'tour' || !film.subject ? {} : { aircraft: addresses([film.subject])[0]! }) } : undefined
    },
    errors: () => on(page, (t) => t.counters().errors),
    see: async () => ({
      aircraft: addresses(await on(page, (t) => t.ids())),
      camera: await on(page, (t) => { const { lon, lat, heightM, headingDeg, pitchDeg } = t.camera(); return { lon, lat, heightM, headingDeg, pitchDeg } }),
    }),
  }
}
export async function openNewGround(browser: Browser, url: string, startMs: Ms, kept: Kept): Promise<GroundSide> {
  const { page, advance } = await openNew(browser, url, '/ground.html', startMs, kept)
  return { page, advance, still: async () => {}, see: async () => ({ aircraft: addresses(await markers(page)) }) }
}
