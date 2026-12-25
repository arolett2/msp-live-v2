// Browser tests import this as well as index.ts. Always headless, except for verify:perf.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { AirportReply, Config, Movement, Ms, RecordedFrame, Source } from '@msp-live/model'
import { DEFAULT_CONFIG, createHistoryStore, createSkippableClock, loadPack, openStorage, start, systemClock } from '@msp-live/server'
import type { Started } from '@msp-live/server'
import { chromium } from 'playwright'
import type { Browser, BrowserContext, Page } from 'playwright'
import { builtPages, repositoryRoot, temporaryFolder } from './folders.ts'
import { TESTS } from '../registry.ts'
import type { DeepPartial } from './test-app.ts'

export interface ServerOptions {
  simulate?: string                    // default 'rush', or '' (none) when `sources` is given
  sources?: Source[]                   // instead: live-shaped traffic from tests/harness/sources.ts; `mode` is then 'live'
  startMs?: Ms                         // the server's clock starts here; default 2026-01-15T18:00Z when held, else now
  history?: string | { frames: RecordedFrame[]; movements: Movement[] } // written before the start; a string: a folder kept from before
  seed?: number                        // default 7
  settings?: DeepPartial<Config>
  pluginsDir?: string                  // copied into `root` as plugins/; default: none
  heldClock?: boolean                  // default false. True: held from the very start, so that runs are exactly alike
  devMode?: boolean                    // default true, so that a test can use /dev/scenario, /dev/outage and /dev/clock
}
export interface TestServer extends Started {
  root: string                         // a temporary project folder: links to airports/ and sources/, copies of visuals/ and plugins/. Tools take it as --root
  historyDir: string
}
// start() in this process: a skippable clock, port 0, a fetch that fails on any use. The pages come from builtPages().
export const startServer = async (options: ServerOptions = {}): Promise<TestServer> => serveIn(await builtPages(), options)

// The same with other pages, for tests of the harness itself.
export async function serveIn(pagesDir: string, options: ServerOptions): Promise<TestServer> {
  const { settings = {}, sources, history, seed = 7, heldClock = false, devMode = true } = options, { simulate = sources ? '' : 'rush' } = options
  const root = temporaryFolder('server'), historyDir = typeof history === 'string' ? history : join(root, 'history')
  for (const name of ['airports', 'sources', 'node_modules']) symlinkSync(join(repositoryRoot, name), join(root, name))
  // Copies, because a test may change a model or a map while the server runs.
  cpSync(join(repositoryRoot, 'visuals'), join(root, 'visuals'), { recursive: true })
  if (options.pluginsDir === undefined) mkdirSync(join(root, 'plugins'))
  else cpSync(options.pluginsDir, join(root, 'plugins'), { recursive: true })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ ...settings, server: { port: 0, ...settings.server }, history: { ...settings.history, dir: historyDir } }))

  const real = systemClock(), startMs = options.startMs ?? (heldClock ? Date.parse('2026-01-15T18:00:00Z') : real.now())
  // Time begins only below: a held server would otherwise stand still a millisecond or two later, each time another.
  let beganAt: Ms | undefined
  const clock = createSkippableClock({ now: () => beganAt === undefined ? startMs : startMs + real.now() - beganAt, setTimer: real.setTimer })
  if (heldClock) clock.hold(true)
  beganAt = real.now()
  if (typeof history === 'object') {
    const { airport = DEFAULT_CONFIG.airport, history: { maxMb = DEFAULT_CONFIG.history.maxMb } = {} } = settings
    const store = createHistoryStore({ pack: loadPack(join(root, 'airports', airport)), clock, storage: openStorage(historyDir), maxMb, log: (line) => assert.fail(line) })
    for (const frame of history.frames) store.add(frame)
    store.addMovements(history.movements)
    store.flush()
  }
  const started = await start({
    root, pagesDir, epoch: 'e1', clock, log: () => {}, env: { DEV_MODE: devMode ? '1' : '0' }, args: simulate === '' ? [] : ['--simulate', simulate, '--seed', String(seed)],
    ...(sources ? { sources } : {}),
    fetch: async (url) => { throw new Error(`a test server has no internet, and asked for ${url}`) },
  })
  // The clock stands still already. This tells the server so, which says it in each snapshot, and lets the first replies in.
  if (heldClock && devMode) {
    const { host, origin } = new URL(started.url)
    const reply = await started.app.handle({ method: 'POST', target: '/api/v1/dev/clock', headers: { host, origin }, body: JSON.stringify({ advanceMs: 0, hold: true }) })
    assert.equal(reply.status, 200, String(reply.body))
  }
  return { ...started, root, historyDir }
}

export interface OpenPageOptions {
  width?: number; height?: number; path?: string; reducedMotion?: boolean; timeZone?: string
  deviceScaleFactor?: number           // 1 unless said
  // Changes replies on their way to the page, by path: '/api/v1/airport'. For '/api/v1/stream' it changes the first message.
  replies?: Record<string, (body: unknown) => unknown>
}
export interface TestPage {
  page: Page
  consoleErrors: string[]
  tiles: string[]                      // map tile addresses asked for; each was answered with a local picture
  blocked: string[]                    // any other address outside this computer; the part fails when there is one
}

// The first of three walls: Chromium cannot look up any name, not even in a worker.
// On a Mac the graphics processor draws, also headless: about eight times faster, and several tests at once no longer
// starve each other. Elsewhere Mesa draws, in software if there is no graphics processor. Where that is not installed
// (libegl1), Chromium takes its own SwiftShader, which needs about twice as long.
const DRAWING = process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-angle=gl-egl', '--enable-unsafe-swiftshader']
// Speed counts only in a visible window. These tests are run by verify:perf alone.
const isSpeedTest = TESTS.some(({ id, command }) => command === 'verify:perf' && basename(process.argv[1] ?? '').startsWith(`${id}.`))
export const launchBrowser = (): Promise<Browser> => chromium.launch({
  headless: !isSpeedTest,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', ...DRAWING, '--ignore-gpu-blocklist'],
})

export async function openPage(browser: Browser, url: string, options: OpenPageOptions = {}): Promise<TestPage> {
  const { width = 1440, height = 900, path = '/', reducedMotion = false, timeZone, deviceScaleFactor = 1, replies = {} } = options, { origin } = new URL(url)
  const { map } = await (await fetch(new URL('/api/v1/airport', url))).json() as AirportReply
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor, reducedMotion: reducedMotion ? 'reduce' : 'no-preference', serviceWorkers: 'block',
    ...(timeZone === undefined ? {} : { timezoneId: timeZone }),
  })
  const consoleErrors: string[] = [], tiles: string[] = [], blocked: string[] = [], tileUrls = map.tiles.map(({ url }) => addressOf(url))
  // The second wall: only the server under test is really asked.
  await context.route('**/*', async (route) => {
    const asked = route.request().url(), { origin: from, pathname } = new URL(asked)
    if (from === origin) {
      const change = replies[pathname]
      if (!change || pathname === STREAM) return route.continue()
      const response = await route.fetch()
      return route.fulfill({ response, json: change(await response.json()) })
    }
    const plain = asked.replace(/%(2C|2F|3A)/g, decodeURIComponent) // Cesium writes the commas of an area as %2C
    const found = tileUrls.map((address) => address.exec(plain)).find((match) => match !== null)
    if (!found) { blocked.push(asked); return route.abort() }
    tiles.push(plain)
    return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: tile(Number(found.groups?.['z'] ?? 0)) })
  })
  const { [STREAM]: change } = replies
  if (change) await changeStream(context, change)

  const page = await context.newPage()
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(`${message.text()} (${message.location().url})`) })
  page.on('pageerror', (error) => { consoleErrors.push(String(error.stack ?? error)) })
  await page.goto(new URL(path, url).href)
  return { page, consoleErrors, tiles, blocked }
}

const STREAM = '/api/v1/stream'
// A reply that never ends cannot be changed on the way, so the page gets an EventSource that has the first message of
// each stream changed. Later ones wait behind it.
async function changeStream(context: BrowserContext, change: (body: unknown) => unknown): Promise<void> {
  await context.exposeFunction('changeFirstMessage', (data: string) => JSON.stringify(change(JSON.parse(data))))
  await context.addInitScript(() => {
    const { changeFirstMessage } = window as unknown as { changeFirstMessage(data: string): Promise<string> }
    window.EventSource = class extends EventSource {
      #before: Promise<unknown> | undefined
      #heard: ((event: MessageEvent) => void) | null = null
      constructor(url: string | URL) {
        super(url)
        super.onmessage = (event) => {
          const first = this.#before === undefined, before = this.#before ?? Promise.resolve()
          this.#before = before.then(async () => {
            this.#heard?.(first ? new MessageEvent('message', { data: await changeFirstMessage(event.data as string) }) : event)
          })
        }
      }
      override get onmessage() { return this.#heard }
      override set onmessage(fn) { this.#heard = fn }
    }
  })
}

// '.../{z}/{y}/{x}' as an expression that finds the zoom.
function addressOf(template: string): RegExp {
  const parts = template.split(/\{(\w+)\}/).map((part, i) => i % 2 === 0 ? part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : part === 'z' ? '(?<z>\\d+)' : '[^/?&]+')
  return new RegExp(`^${parts.join('')}$`)
}

// 256 x 256, one colour for each zoom, with an edge of one pixel.
const made = new Map<number, Buffer>()
function tile(zoom: number): Buffer {
  const known = made.get(zoom)
  if (known) return known
  const size = 256, inside = [60 + (zoom * 37) % 120, 70 + (zoom * 53) % 110, 60 + (zoom * 71) % 100], rows = Buffer.alloc(size * (1 + size * 3))
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const edge = x === 0 || y === 0 || x === size - 1 || y === size - 1
    for (let c = 0; c < 3; c++) rows[y * (1 + size * 3) + 1 + x * 3 + c] = edge ? 40 : inside[c]!
  }
  const chunk = (kind: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4)
    length.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4)
  header.set([8, 2], 8)                // 8 bits, RGB
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
  made.set(zoom, png)
  return png
}
