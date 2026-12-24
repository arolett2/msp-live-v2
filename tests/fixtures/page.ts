// How the tests of the page's panels, list, filters, links and keys (VIEW-7 to VIEW-12, RES-1 to RES-5) look at it, and
// the invented traffic they show. The clock is held: every wait is a number of steps of held time and ends in an
// assertion, so a page that never gets there fails and does not hang.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import type { AircraftId, AirportPack, Batch, Counts, ExternalLink, Flight, FlightsReply, LonLat, Ms, Movement, PollSource, PositionReport, RecordedAircraft, RecordedFrame, ScheduleRow, Source } from '@msp-live/model'
import type { Page } from 'playwright'
import type { TestSurface } from '../../packages/viewer/src/testing/surface.ts'
import { launchBrowser, openPage, startServer } from '../harness/browser.ts'
import type { OpenPageOptions, ServerOptions, TestPage, TestServer } from '../harness/browser.ts'
import { controlledSource, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { FEED, HOUR, MIN, NM, SEC, START, accepted, engineSays, listed, move, seen } from './resolving.ts'

// ---------------------------------------------------------------- opening

const READY_MS = 60_000, ACT_MS = 8_000

// What the browser cannot do is a finding about the page, so it fails as an assertion and not as an error of the test.
export const doing = async <T>(what: string, work: Promise<T>, ms = ACT_MS): Promise<T> => {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`not done in ${ms / 1000} s`)), ms) })
  work.catch(() => {}) // when it fails after the time is up
  try { return await Promise.race([work, late]) } catch (error) {
    if (error instanceof assert.AssertionError) throw error
    return assert.fail(`${what}: ${String(error instanceof Error ? error.message : error).split('\n').slice(0, 4).join(' ')}`)
  } finally { clearTimeout(timer) }
}

// Runs `fn` in the page with the test surface.
export const on = async <R, A = undefined>(page: Page, fn: (t: TestSurface, arg: A) => R | Promise<R>, arg?: A, ms = READY_MS): Promise<R> => {
  const work = async (): Promise<R> => {
    const surface = await page.evaluateHandle(() => globalThis.viewerTest as TestSurface)
    try { return await (surface.evaluate as (fn: unknown, arg: unknown) => Promise<R>)(fn, arg) } finally { await surface.dispose().catch(() => {}) }
  }
  return doing(`in the page: ${fn.toString().replace(/\s+/g, ' ').slice(0, 120)}`, work(), ms)
}

// Held time. The last frame is drawn, the others only worked out.
export const advance = (page: Page, ms: number, options: { server?: boolean; frameMs?: number; serverStepMs?: number; drawEvery?: number } = {}): Promise<void> =>
  on(page, (t, [ms, options]) => t.clock.advance(ms, options), [ms, { drawEvery: 1_000_000, ...options }] as const, READY_MS + ms)

export const ready = async (page: Page): Promise<void> => {
  await doing('the page offers window.viewerTest', page.waitForFunction(() => globalThis.viewerTest !== undefined, undefined, { timeout: READY_MS }), READY_MS + 1000)
  await on(page, (t) => t.ready)
  await advance(page, 500)
}

export interface Viewer extends TestPage { url: string; dialogs: string[]; popups: string[]; errors: string[] }
export interface ViewerOptions extends OpenPageOptions { keepWelcome?: boolean }

export const startBrowser = async (check: Check): Promise<(server: TestServer, options?: ViewerOptions) => Promise<Viewer>> => {
  const browser = await launchBrowser()
  check.after(() => browser.close())
  return async (server, { keepWelcome = false, ...options } = {}) => {
    const opened = await openPage(browser, server.url, { width: 1280, height: 800, ...options })
    const { page } = opened, dialogs: string[] = [], popups: string[] = [], errors: string[] = []
    page.setDefaultTimeout(ACT_MS)
    page.on('dialog', (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss().catch(() => {}) })
    page.on('popup', (popup) => { popups.push(popup.url()); void popup.close().catch(() => {}) })
    page.on('pageerror', (error) => { errors.push(String(error)) })
    await ready(page)
    if (!keepWelcome) await dismissWelcome(page)
    return { ...opened, url: server.url, dialogs, popups, errors }
  }
}
// The first-run card shows in every new browser. It is closed as a person does, and the focus is put on nothing.
export const dismissWelcome = async (page: Page): Promise<void> => {
  await until(page, 'the first-run card is there', () => shown(page, '#help'), true)
  await click(page, '#helpOk')
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

export const serve = async (check: Check, options: ServerOptions): Promise<TestServer> => {
  const server = await startServer({ heldClock: true, ...options })
  check.after(server.close)
  return server
}
// One server, one browser, one page. Most parts need no more.
export const openViewer = async (check: Check, server: ServerOptions, options: ViewerOptions = {}): Promise<Viewer> => {
  const running = await serve(check, server)
  return (await startBrowser(check))(running, options)
}

// ---------------------------------------------------------------- waiting

// Quarter seconds at first, then whole ones: each step draws a picture, and that is slow.
const stepAfter = (waited: Ms): Ms => (waited < 2000 ? 250 : 1000)
// `read` must give exactly `want` within `withinMs` of held time.
export const until = async <T>(page: Page, what: string, read: () => Promise<T>, want: NoInfer<T>, withinMs = 3000): Promise<void> => {
  let got = await read()
  for (let waited = 0; waited < withinMs && !isDeepStrictEqual(got, want); waited += stepAfter(waited)) {
    await advance(page, stepAfter(waited))
    got = await read()
  }
  assert.deepEqual(got, want, what)
}
export const eventually = async <T>(page: Page, what: string, read: () => Promise<T>, good: (value: T) => boolean, withinMs = 3000): Promise<T> => {
  let got = await read()
  for (let waited = 0; waited < withinMs && !good(got); waited += stepAfter(waited)) {
    await advance(page, stepAfter(waited))
    got = await read()
  }
  assert.ok(good(got), `${what}: ${JSON.stringify(got)}`)
  return got
}
// Still so after a while: for what must not happen.
export const holds = async <T>(page: Page, what: string, read: () => Promise<T>, want: NoInfer<T>, ms = 750): Promise<void> => {
  assert.deepEqual(await read(), want, what)
  await advance(page, ms)
  assert.deepEqual(await read(), want, `${what}, ${ms} ms later`)
}
export const near = (got: number, want: number, within: number, what: string): void =>
  assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, should be ${want} within ${within}`)
export const nearAngle = (got: number, want: number, within: number, what: string): void => near((((got - want) % 360) + 540) % 360 - 180, 0, within, `${what} (${got} against ${want})`)

// ---------------------------------------------------------------- doing

export const click = (page: Page, selector: string): Promise<void> => doing(`click ${selector}`, page.click(selector, { timeout: ACT_MS }), ACT_MS + 1000)
export const press = async (page: Page, ...keys: string[]): Promise<void> => {
  for (const key of keys) await doing(`press ${key}`, page.keyboard.press(key))
}
export const fill = (page: Page, selector: string, text: string): Promise<void> => doing(`type in ${selector}`, page.fill(selector, text, { timeout: ACT_MS }), ACT_MS + 1000)
export const focus = (page: Page, selector: string): Promise<void> => doing(`focus ${selector}`, page.focus(selector, { timeout: ACT_MS }), ACT_MS + 1000)
export const row = (id: string): string => `#acList .row[data-id="${id}"]`
export const openGroup = async (page: Page, name: 'filters' | 'layers' | 'links' | 'views' | 'demos'): Promise<void> => {
  if (!(await shown(page, `#blk-${name}`))) await click(page, `#rail .grp-h[data-open="${name}"]`)
  await until(page, `the ${name} group is open`, () => shown(page, `#blk-${name}`), true)
}
export const setBox = async (page: Page, selector: string, to: boolean): Promise<void> => {
  if ((await checked(page, selector)) !== to) await click(page, selector)
  assert.equal(await checked(page, selector), to, `${selector} is switched`)
}
/** What a turn of the wheel leaves goes on pushing, less and less, for under 2 s of the real clock, however little the held one
 * moves. A camera at the limit of the zoom stands still all the same, so its place does not tell when that is over. */
export const atRest = async (page: Page): Promise<void> => {
  await page.waitForTimeout(2000)
  await advance(page, 100, { drawEvery: 1 })
  const before = await on(page, (t) => t.camera())
  await advance(page, 500, { drawEvery: 4 })
  const now = await on(page, (t) => t.camera())
  assert.ok(metresBetween(before, now) < 0.01 && Math.abs(before.heightM - now.heightM) < 0.01, 'the wheel still pushes the camera after 2 s')
}
export const moved = async (page: Page, what: string): Promise<void> => { // an eased move takes about 1.8 s
  await advance(page, 250)
  await until(page, `${what}: the camera arrives`, () => on(page, (t) => t.camera().moving), false, 5000)
}

// ---------------------------------------------------------------- reading

// On the page for a person: there, not hidden, with a size.
export const shown = (page: Page, selector: string): Promise<boolean> =>
  page.evaluate((selector) => { const el = document.querySelector(selector); return !!el && !el.closest('[hidden]') && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) }, selector)
// Its text in one line, or undefined when it is not shown.
export const text = async (page: Page, selector: string): Promise<string | undefined> => (await page.evaluate((selector) => {
  const el = document.querySelector(selector)
  return el && !el.closest('[hidden]') && el.checkVisibility() ? (el.textContent ?? '').replace(/\s+/g, ' ').trim() : null
}, selector)) ?? undefined
export const attribute = async (page: Page, selector: string, name: string): Promise<string | undefined> =>
  (await page.evaluate(([selector, name]) => document.querySelector(selector)?.getAttribute(name) ?? null, [selector, name] as const)) ?? undefined
export const checked = (page: Page, selector: string): Promise<boolean> => page.evaluate((selector) => (document.querySelector(selector) as HTMLInputElement | null)?.checked === true, selector)
export const pressed = (page: Page, selector: string): Promise<boolean> => attribute(page, selector, 'aria-pressed').then((value) => value === 'true')
export const value = (page: Page, selector: string): Promise<string> => page.evaluate((selector) => (document.querySelector(selector) as HTMLInputElement | null)?.value ?? '', selector)
// The control with the focus: '#search', a list row's id, a view's name, or 'BODY'.
export const focused = (page: Page): Promise<string> => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null
  if (!el || el === document.body) return 'BODY'
  return el.dataset['id'] ?? el.dataset['view'] ?? el.dataset['movement'] ?? (el.id ? `#${el.id}` : el.dataset['open'] ?? `${el.tagName} ${(el.textContent ?? '').trim().slice(0, 30)}`)
})

export interface RowSeen { id: string; name: string; type: string; height: string; role: string; hiddenBy: string; selected: boolean; stale: boolean; label: string }
export const rows = (page: Page): Promise<RowSeen[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#acList .row')].map((row) => {
  const part = (name: string) => (row.querySelector(name)?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return {
    id: row.dataset['id'] ?? '', name: part('.n'), type: part('.t'), height: part('.h'), role: row.dataset['role'] ?? '', hiddenBy: row.dataset['hiddenBy'] ?? '',
    selected: row.getAttribute('aria-selected') === 'true', stale: row.dataset['stale'] !== undefined && row.dataset['stale'] !== 'false', label: row.getAttribute('aria-label') ?? '',
  }
}))
export const rowIds = async (page: Page): Promise<string[]> => (await rows(page)).map(({ id }) => id)
export const tabStops = (page: Page, selector: string): Promise<string[]> => page.evaluate((selector) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.tabIndex === 0).map((el) => el.dataset['id'] ?? el.dataset['view'] ?? el.id), selector)
// The message of an empty list and the action of its button.
export const listMessage = async (page: Page): Promise<{ text: string; action: string | undefined; button: string | undefined } | undefined> => {
  if (!(await shown(page, '#listMsg'))) return undefined
  return page.evaluate(() => {
    const box = document.querySelector('#listMsg')!, buttons = [...box.querySelectorAll('button')], clean = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()
    const copy = box.cloneNode(true) as Element
    for (const button of copy.querySelectorAll('button')) button.remove()
    if (buttons.length > 1) return { text: `${buttons.length} buttons`, action: undefined, button: undefined }
    return { text: clean(copy.textContent).replace(/\s*[–-]$/, ''), action: buttons[0]?.dataset['action'], button: buttons[0] && clean(buttons[0].textContent) }
  })
}
export const saysOf = async (page: Page): Promise<string | undefined> => { const message = await listMessage(page); return message && `${message.text}${message.action ? ` [${message.action}]` : ''}` }

export const panelId = async (page: Page): Promise<string | undefined> => await shown(page, '#panel') ? attribute(page, '#panel', 'data-id') : undefined
// As the button says. It is part of the details, so without them it is away, unseen and as it last was: then the camera tells.
export const following = async (page: Page): Promise<boolean> => await shown(page, '#btnFollow') ? pressed(page, '#btnFollow') : on(page, (t) => t.camera().following !== undefined)
export const field = (page: Page, name: string): Promise<string | undefined> => text(page, `#pFields dd[data-field="${name}"]`)
export const fields = (page: Page): Promise<Record<string, string>> => page.evaluate(() =>
  Object.fromEntries([...document.querySelectorAll<HTMLElement>('#pFields dd[data-field]')].map((dd) => [dd.dataset['field'], (dd.textContent ?? '').replace(/\s+/g, ' ').trim()])))
export const litViews = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#viewButtons button[aria-pressed="true"]')].map((b) => b.dataset['view'] ?? ''))
export const select = async (page: Page, id: string): Promise<void> => {
  await until(page, `${id} is in the list`, async () => (await rowIds(page)).includes(id), true)
  await click(page, row(id))
  await until(page, `${id} is selected`, () => panelId(page), id)
}

// The panel of one aircraft in words, after a click on its row.
export interface PanelSeen extends Record<string, string | undefined> { route: string | undefined; name: string | undefined; badge: string | undefined }
export const detailsOf = async (page: Page, id: string): Promise<PanelSeen> => {
  await select(page, id)
  await advance(page, 250) // the panel is written every 250 ms
  return { ...(await fields(page)), route: await text(page, '#pRoute'), name: await text(page, '#pCallsign'), badge: await text(page, '#pBadge') }
}
// Flights made by the resolver, put into the page's first message. The server has no aircraft, so it never touches them.
export const injected = (flights: Flight[]): Pick<ViewerOptions, 'replies'> => {
  const counts: Counts = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }
  for (const flight of flights) counts[flight.role.value]++
  return { replies: { '/api/v1/stream': (first) => ({ ...(first as FlightsReply), flights, counts }) } }
}

// What the map shows. Labels and trails are looked at for aircraft in the air: on the ground others give way to them.
export const map = (page: Page): Promise<{ drawn: string[]; labelled: string[]; trailed: string[] }> => on(page, (t) => {
  const air = t.ids().filter((id) => t.aircraft(id)?.onSurface === false)
  return {
    drawn: [...t.drawn()].sort(), labelled: air.filter((id) => (t.aircraft(id)?.label?.opacity ?? 0) > 0).sort(), trailed: air.filter((id) => t.aircraft(id)?.trail).sort(),
  }
})

// ---------------------------------------------------------------- invented traffic round KMSP

let pack: AirportPack | undefined
export const kmsp = (): AirportPack => (pack ??= testPack('kmsp'))

const KT_MS = 0.514444
// Level on a circle round the airport, so its distance never changes and it is neither arriving nor departing.
export interface Circling extends Partial<PositionReport> { aircraftId: AircraftId; nm: number; bearing: number; altBaroFt: number }
export const circling = (now: Ms, { nm, bearing, ...more }: Circling): PositionReport => {
  const speedKt = more.groundSpeedKt ?? 250
  const at = bearing + (((now - START) / HOUR) * speedKt / nm) * (180 / Math.PI)
  return { observedAt: now, ...move(kmsp().center, at, nm * NM), ground: 'air', baroRateFpm: 0, groundSpeedKt: speedKt, trackDeg: ((at + 90) % 360 + 360) % 360, method: 'adsb', category: 'A3', ...more }
}
export interface Standing extends Partial<PositionReport> { aircraftId: AircraftId; nm: number; bearing: number }
export const standing = (now: Ms, { nm, bearing, ...more }: Standing): PositionReport =>
  ({ observedAt: now, ...move(kmsp().center, bearing, nm * NM), ground: 'ground', groundSpeedKt: 0, trackDeg: 0, method: 'adsb', category: 'A3', ...more })
// Straight on at a steady speed from a place at START.
export const rolling = (now: Ms, { heading, groundSpeedKt, ...place }: Standing & { heading: number; groundSpeedKt: number }): PositionReport => {
  const from = standing(now, place)
  return { ...from, ...move({ lat: from.lat, lon: from.lon }, heading, (groundSpeedKt * KT_MS * (now - START)) / SEC), groundSpeedKt, trackDeg: heading }
}

// Eight aircraft and one vehicle. Their ids are not in the order of their distances, and neither is their place here.
export const A1 = 'icao:a0000c', A2 = 'icao:a00001', D1 = 'icao:a0000b', D2 = 'icao:a00002', G1 = 'icao:a0000a', G2 = 'icao:a00003', P1 = 'icao:a00009', P2 = 'icao:a00004', V1 = 'icao:a00005'
export const sky = (now: Ms): PositionReport[] => [
  standing(now, { aircraftId: V1, nm: 0.6, bearing: 200, callsign: 'OPS9', category: 'C1' }),
  circling(now, { aircraftId: P2, nm: 29, bearing: 325, altBaroFt: 16_000, registration: 'N808ZZ' }), // neither callsign nor type
  circling(now, { aircraftId: A2, nm: 19, bearing: 75, altBaroFt: 12_000, callsign: 'SWA202', registration: 'N202WN', typeCode: 'B738' }),
  circling(now, { aircraftId: D2, nm: 24, bearing: 215, altBaroFt: 17_500, callsign: 'DAL404', registration: 'N404DN', typeCode: 'A21N' }),
  standing(now, { aircraftId: G2, nm: 0.9, bearing: 70, callsign: 'DAL606', registration: 'N606DL', typeCode: 'A320' }),
  circling(now, { aircraftId: P1, nm: 17, bearing: 265, altBaroFt: 14_000, callsign: 'UAL707', registration: 'N707UA', typeCode: 'B739' }),
  standing(now, { aircraftId: G1, nm: 0.4, bearing: 110, registration: 'N505SP', typeCode: 'C172', category: 'A1' }), // no callsign
  circling(now, { aircraftId: D1, nm: 15, bearing: 165, altBaroFt: 11_000, callsign: 'EDV303', registration: 'N303PQ', typeCode: 'CRJ9' }),
  circling(now, { aircraftId: A1, nm: 12, bearing: 20, altBaroFt: 9_400, callsign: 'DAL101', registration: 'N101DX', typeCode: 'A321', squawk: '4512', description: 'AIRBUS A-321', operator: 'SAMPLE AIR' }),
]
// Groups in order, nearest first in each (old js/classify.js CLASS_ORDER, js/ui/list.js listItems).
export const LIST = [A1, A2, D1, D2, G1, G2, P1, P2] as const
export const ROLE_OF: Record<string, string> = { [A1]: 'arriving', [A2]: 'arriving', [D1]: 'departing', [D2]: 'departing', [G1]: 'ground', [G2]: 'ground', [P1]: 'passing', [P2]: 'passing', [V1]: 'vehicle' }
export const AIRBORNE: readonly string[] = [A1, A2, D1, D2, P1, P2]
// The listing gives the four their direction: circling, they show none.
export const skyRows = (): ScheduleRow[] => [
  listed({ direction: 'arrival', flightNumber: 101, scheduledAt: START + 10 * MIN, gate: 'T1C3' }),
  listed({ direction: 'arrival', airlineCode: 'WN', flightNumber: 202, scheduledAt: START + 20 * MIN }),
  listed({ direction: 'departure', flightNumber: 303, scheduledAt: START - 15 * MIN, state: 'departed', statusText: 'Departed' }),
  listed({ direction: 'departure', flightNumber: 404, scheduledAt: START - 20 * MIN, state: 'departed', statusText: 'Departed' }),
]
// Many more that pass over, all farther out than the eight and in the order of their numbers.
export const crowd = (now: Ms, count: number, from = 0): PositionReport[] => Array.from({ length: count }, (_, i) => circling(now, {
  aircraftId: crowdId(from + i), nm: 30 + (from + i) * 0.1, bearing: (from + i) * 137.5, altBaroFt: 12_000 + ((from + i) % 5) * 1000, callsign: `TST${100 + from + i}`, typeCode: 'A321',
}))
export const crowdId = (i: number): AircraftId => `icao:b0${(0x100 + i).toString(16).padStart(4, '0')}`

export const LINK: ExternalLink = { id: 'tower', label: 'Tower', kind: 'audio', url: 'https://audio.example/tower', opensIn: 'popup' }
export interface SkyControl { sources: Source[]; feed: { answer(now: Ms): Batch | Promise<Batch>; fail?: Error | undefined }; listing: { answer(now: Ms): Batch | Promise<Batch>; fail?: Error | undefined } }
const steady: Partial<Omit<PollSource, 'poll' | 'mode'>> = { intervalMs: 1000, idleIntervalMs: 1000 }
// The sky as sources. `answer` can be replaced while the page is open.
export const skySources = (positions: (now: Ms) => PositionReport[] = sky, scheduleRows: () => ScheduleRow[] = skyRows): SkyControl => {
  const feed = controlledSource((now) => ({ positions: positions(now) }), { id: FEED, provides: ['positions'], ...steady })
  const listing = controlledSource(() => ({ schedule: scheduleRows() }), { id: 'sample-listing', provides: ['schedule'], ...steady })
  // The rail has its links group only when a source gives links.
  const links = controlledSource(() => ({ links: [LINK] }), { id: 'sample-links', provides: ['links'], ...steady })
  return { sources: [feed.source, listing.source, links.source], feed, listing }
}

// ---------------------------------------------------------------- an invented recording

export interface Recorded { frames: RecordedFrame[]; movements: Movement[] }
// Traffic of `from`..`to`, one frame every `everyMs`: an aircraft that is always parked, and for each movement one that flies
// straight in or out and touches the runway end's threshold at its time `t`.
export const recording = (from: Ms, to: Ms, plans: { aircraftId: AircraftId; direction: Movement['direction']; t: Ms; callsign?: string; registration?: string; typeCode?: string }[], everyMs = 5 * SEC): Recorded => {
  const runway = kmsp().runwayEnds.find((end) => end.name === '30L')!, [lon, lat] = runway.threshold
  const parked: RecordedAircraft = {
    aircraftId: 'icao:c00001', kind: 'jet', identity: { callsign: said('DAL900', from), typeCode: said('A320', from), category: said('A3', from) },
    position: accepted(from, move(kmsp().center, 70, 0.9 * NM), { ground: 'ground', groundSpeedKt: 0 }), status: engineSays('ground', 'stopped', from),
  }
  const frames: RecordedFrame[] = []
  for (let t = from; t <= to; t += everyMs) {
    const aircraft: RecordedAircraft[] = [{ ...parked, position: { ...parked.position, observedAt: t - 500, receivedAt: t } }]
    for (const plan of plans) {
      const past = (t - plan.t) / SEC, arrival = plan.direction === 'arrival'
      if (Math.abs(past) > 300) continue
      // In at 70 m/s down 3.7 m/s; out at 70 m/s up 10 m/s; on the ground slowly along the runway.
      const flying = arrival ? past < 0 : past > 0, along = flying ? 70 * past : arrival ? Math.min(2000, 30 * past) : Math.max(0, 400 + 2 * past) - 400
      const heightFt = flying ? (arrival ? -3.7 * past : 10 * past) / 0.3048 : 0
      const role = flying ? (arrival ? 'arriving' : 'departing') : 'ground', phase = flying ? (arrival ? 'descending' : 'climbing') : 'taxiing'
      const since = Math.max(from, flying === arrival ? plan.t - 300 * SEC : plan.t)
      const { callsign, registration, typeCode = 'A321' } = plan
      aircraft.push({
        aircraftId: plan.aircraftId, kind: 'jet',
        identity: { typeCode: said(typeCode, from), category: said('A3', from), ...(callsign === undefined ? {} : { callsign: said(callsign, from) }), ...(registration === undefined ? {} : { registration: said(registration, from) }) },
        position: accepted(t - 500, move({ lat, lon }, runway.trueBearingDeg, along), {
          receivedAt: t, ground: flying ? 'air' : 'ground', groundSpeedKt: flying ? 136 : 12, trackDeg: runway.trueBearingDeg, ...(flying ? { altBaroFt: kmsp().elevationMslFt + Math.round(heightFt), verticalRateFpm: arrival ? -728 : 1968 } : {}),
        }),
        status: engineSays(role, phase, since, { runway: { state: 'known', ...seen({ name: '30L', relation: flying ? 'aligned' : arrival ? 'landed' : 'on' }, since) }, ...(arrival && !flying ? { landedHere: true } : {}), ...(!arrival && flying ? { liftedOffHere: true } : {}) }),
      })
    }
    frames.push({ t, simulated: false, runwaysInUse: ['30L'], aircraft })
  }
  const movements = plans.map(({ aircraftId, direction, t, callsign, registration, typeCode = 'A321' }): Movement => ({
    id: `${aircraftId}.${t}.${direction}`, aircraftId, direction, partial: false, t, notBefore: t - everyMs, since: Math.max(from, t - 300 * SEC), end: Math.min(to, t + 300 * SEC),
    aliases: callsign === undefined ? [] : [callsign], typeCode, runway: '30L', simulated: false, ...(callsign === undefined ? {} : { callsign }), ...(registration === undefined ? {} : { registration }),
  }))
  return { frames, movements }
}
const said = (value: string, asOf: Ms) => ({ value, basis: 'reported' as const, source: FEED, asOf })

// ---------------------------------------------------------------- geometry

export const metresBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number =>
  Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180))
export const at = ([lon, lat]: LonLat): { lat: number; lon: number } => ({ lat, lon })
