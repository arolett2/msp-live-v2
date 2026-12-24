// Private tests only: the old app's page in a browser without a window, on a clock that the test moves. It is asked for
// what it shows through its own test interface, window.mspLive, and through the page.
import assert from 'node:assert/strict'
import type { Browser, Page } from 'playwright'
import type { OldApp } from '../../harness/index.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any                       // the old page has no types
declare global { var mspLive: Loose }

const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') // one pixel

export interface OldPage { page: Page; errors: string[]; blocked: string[] }
export const openOldPage = async (browser: Browser, app: Pick<OldApp, 'url'>, { width, height }: { width: number; height: number }): Promise<OldPage> => {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block' }), errors: string[] = [], blocked: string[] = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === new URL(app.url).origin) return url.pathname === '/api/route' ? route.fulfill({ json: { route: null } }) : route.continue() // its server would ask the internet
    if (url.hostname === 'server.arcgisonline.com') return route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TILE })
    blocked.push(url.href)
    return route.abort()
  })
  await context.addInitScript(() => { localStorage.setItem('mspLive.onboarded.v1', '1'); localStorage.setItem('mspLive.night.v1', 'day') })
  const page = await context.newPage()
  page.on('pageerror', (error) => { errors.push(String(error)) })
  await page.clock.install({ time: Date.UTC(2026, 0, 15, 18) })
  await page.clock.pauseAt(Date.UTC(2026, 0, 15, 18, 0, 1))
  await page.goto(app.url, { waitUntil: 'load', timeout: 60_000 })
  // Time stands still, so the page is given a little of it until it has read the feed for the first time.
  let started = false
  for (let i = 0; i < 100 && !started; i++) {
    await page.clock.runFor(20)
    started = await page.evaluate(() => (globalThis.mspLive?.state.lastOkAt ?? 0) > 0)
    if (!started) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(started, `the old page does not start: ${errors.join('\n')}`)
  return { page, errors, blocked }
}

export interface OldAircraft { role: string; phase: string; runway: string; name: string; type: string; observedMsAgo: number; at: [lat: number, lon: number] }
export interface OldSeen { aircraft: Record<string, OldAircraft>; order: string[]; counts: Record<'arriving' | 'departing' | 'ground' | 'passing', number>; landing: string; failed: string }
// What it shows now. The list is written every two seconds and at every key in the search field: the event makes it so.
export const oldSeen = (page: Page): Promise<OldSeen> => page.evaluate(() => {
  const { planes, state, debug } = globalThis.mspLive, count = (id: string) => Number(document.getElementById(id)?.textContent), use = document.getElementById('rwyUse')
  document.getElementById('search')!.dispatchEvent(new Event('input'))
  const aircraft: Record<string, OldAircraft> = {}
  for (const [hex, p] of planes as Map<string, Loose>) {
    const { flight } = debug.flight(hex)
    aircraft[`icao:${hex}`] = {
      role: p.cls, phase: flight.phase.key, runway: flight.runway ? `${flight.runway.name} ${flight.runway.basis}` : '', name: p.name, type: p.a.t ?? '',
      observedMsAgo: performance.now() - p.fixT, at: [p.lat, p.lon],
    }
  }
  return {
    aircraft, order: [...document.querySelectorAll<HTMLElement>('#acList .row')].map((row) => `icao:${row.dataset['hex']}`),
    counts: { arriving: count('n-arr'), departing: count('n-dep'), ground: count('n-gnd'), passing: count('n-air') },
    landing: use && !use.hidden ? (use.textContent ?? '').trim() : '', failed: String(state.lastErrorAt ? state.lastError : ''),
  }
})
