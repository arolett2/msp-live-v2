// What the tests of replay, flight search and messages (RPL-1, COM-1, HIS-4, HIS-5, API-5 on the page) share: live traffic
// that is never recorded, so that the recording is exactly the invented one; and what the replay bar, search window and clip
// bar say.
import assert from 'node:assert/strict'
import type { AircraftId, Ms, PollSource, PositionReport, Source } from '@msp-live/model'
import type { Page } from 'playwright'
import { controlledSource } from '../harness/index.ts'
import type { ControlledSource } from '../harness/index.ts'
import { ROLE_OF, advance, attribute, click, doing, eventually, on, shown, sky, skyRows, text, until } from './page.ts'
import { FEED, LISTING } from './resolving.ts'

// `mayRecord: false`: the server keeps none of it, and `to` of the recording stays where the test put it.
export const live = (answer: (now: Ms) => PositionReport[] = sky): ControlledSource<PollSource> => controlledSource((now) => ({ positions: answer(now) }), { id: FEED, provides: ['positions'], intervalMs: 1000, idleIntervalMs: 1000, mayRecord: false })
export const listings = (): Source => controlledSource(() => ({ schedule: skyRows() }), { id: LISTING, provides: ['schedule'], intervalMs: 5000, idleIntervalMs: 5000 }).source
// Nobody arrives or departs.
export const still = (now: Ms): PositionReport[] => sky(now).filter(({ aircraftId }) => ['ground', 'passing'].includes(ROLE_OF[aircraftId]!))

export interface Bar { from: Ms; to: Ms; at: Ms; rate: number; playing: boolean; loading: boolean }
export const bar = async (page: Page): Promise<Bar | undefined> => {
  if (!(await shown(page, '#timeline'))) return undefined
  const { from, to, at, rate, playing, loading } = await page.evaluate(() => ({ ...document.querySelector<HTMLElement>('#timeline')!.dataset }))
  return { from: Number(from), to: Number(to), at: Number(at), rate: Number(rate), playing: playing === 'true', loading: loading !== undefined && loading !== 'false' }
}
export const settled = (page: Page): Promise<void> => on(page, (t) => t.settled(), undefined, 40_000)
// A replay that is on and has loaded. First the server answers, in real time: it may have to make the rush, and the spec
// sets no limit for that. Held time does not wait for it, and would run out on a busy computer.
export const replaying = async (page: Page, what: string): Promise<Bar> => {
  await settled(page)
  await eventually(page, `${what}: a replay opens`, () => bar(page), (it) => it !== undefined && !it.loading, 8000)
  await settled(page)
  return (await bar(page))!
}
export const playhead = (page: Page): Promise<Ms> => on(page, (t) => t.replay()?.at ?? NaN)
export const pause = async (page: Page): Promise<void> => {
  if ((await bar(page))?.playing) await click(page, '#tlPlay')
  await until(page, 'paused', async () => (await bar(page))?.playing, false)
}
// Coarse steps, for a time in which only the end matters.
export const skip = (page: Page, ms: Ms): Promise<void> => advance(page, ms, { frameMs: 100, serverStepMs: 1000 })

// ---------------------------------------------------------------- flight search

export interface FlightRow { id: string; direction: string; partial: boolean; simulated: boolean; match: string; text: string }
const flag = (value: string | undefined): boolean => value !== undefined && value !== 'false'
export const flightRows = async (page: Page): Promise<FlightRow[]> => (await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#bookRows .flight-row')].map((row) => ({ ...row.dataset, text: row.innerText.replace(/\s+/g, ' ').trim() }) as Record<string, string | undefined>)))
  .map((row) => ({ id: row['movement'] ?? '', direction: row['direction'] ?? '', partial: flag(row['partial']), simulated: flag(row['simulated']), match: row['match'] ?? '', text: row['text'] ?? '' }))
export const isOpen = (page: Page): Promise<boolean> => page.evaluate(() => (document.querySelector('#flights') as HTMLDialogElement | null)?.open === true)
export const openSearch = async (page: Page): Promise<void> => {
  await click(page, '#btnFlights')
  await eventually(page, 'the flights are listed', () => text(page, '#bookSummary'), (words) => words !== undefined && !words.startsWith('Reading'), 6000)
  assert.equal(await isOpen(page), true)
}
export const playClip = async (page: Page, movement: string): Promise<Bar> => {
  if (!(await isOpen(page))) await openSearch(page)
  await click(page, `#bookRows .flight-row[data-movement="${movement}"]`)
  await until(page, `the clip ${movement}`, async () => [await attribute(page, '#clip', 'data-movement'), await shown(page, '#clip'), await isOpen(page)], [movement, true, false], 8000)
  return replaying(page, movement)
}
export const address = (page: Page): Promise<string | undefined> => page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('flight') ?? undefined)
export const followed = (page: Page): Promise<{ selected: AircraftId | undefined; following: false | 'normal' | 'close' }> => on(page, (t) => { const { ui } = t.snapshot(); return { selected: ui.selected, following: ui.following } })

// ---------------------------------------------------------------- requests

export interface Asked { method: string; url: URL; body: string }
export const listen = (page: Page): Asked[] => {
  const asked: Asked[] = []
  page.on('request', (request) => { asked.push({ method: request.method(), url: new URL(request.url()), body: request.postData() ?? '' }) })
  return asked
}
export const pieces = (asked: Asked[]): { from: Ms; to: Ms; simulation: string | null }[] => asked.filter(({ url }) => url.pathname === '/api/v1/history')
  .map(({ url }) => ({ from: Number(url.searchParams.get('from')), to: Number(url.searchParams.get('to')), simulation: url.searchParams.get('simulation') }))

// Copying is not allowed in a headless page. `works`: as in a browser that allows it.
export const clipboard = async (page: Page, works: boolean): Promise<() => Promise<string | null>> => {
  await page.evaluate((works) => {
    const kept = window as unknown as { copied: string | null }
    kept.copied = null
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { if (!works) return Promise.reject(new DOMException('no', 'NotAllowedError')); kept.copied = text; return Promise.resolve() } } })
  }, works)
  return () => page.evaluate(() => (window as unknown as { copied: string | null }).copied)
}
export const choose = (page: Page, selector: string, name: string, content: string | Buffer): Promise<void> =>
  doing(`choose the file ${name}`, page.setInputFiles(selector, { name, mimeType: 'application/json', buffer: Buffer.from(content) }))
