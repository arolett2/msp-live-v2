// Takes the pictures and clips of README.md: the real app with made-up traffic, on a clock that is moved frame by frame,
// so a clip runs evenly however busy the computer is. Only the ground comes from outside, from the map's own server.
//
//   npm run gallery -- [--only look-around,night] [--out docs/pictures]
//
// Everything is written as WebP, which the browser itself encodes. A clip is its frames one after the other.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { AircraftId } from '@msp-live/model'
import { DEFAULT_CONFIG, createSkippableClock, loadPack, start, systemClock } from '@msp-live/server'
import type { TestSurface } from '@msp-live/viewer'
import { buildViewer } from '@msp-live/viewer/build'
import { chromium } from 'playwright'
import type { Page } from 'playwright'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SIZE = { width: 1280, height: 800 }, CLIP = { width: 840, height: 525, frameMs: 80, quality: 0.6 }, STILL_QUALITY = 0.84
const { at: terminal } = loadPack(join(ROOT, 'airports', DEFAULT_CONFIG.airport)).tour.terminal
const NOON = Date.parse('2026-06-18T18:00:00Z')

// ---------------------------------------------------------------- an animated WebP out of single ones

const u24 = (value: number): Buffer => Buffer.from([value & 255, (value >> 8) & 255, (value >> 16) & 255])
const chunk = (name: string, data: Buffer): Buffer => {
  const size = Buffer.alloc(4)
  size.writeUInt32LE(data.length)
  return Buffer.concat([Buffer.from(name, 'latin1'), size, data, Buffer.alloc(data.length % 2)])
}
const riff = (body: Buffer): Buffer => chunk('RIFF', Buffer.concat([Buffer.from('WEBP', 'latin1'), body]))
// The picture itself, without the chunks round it that say other things.
function pictureOf(webp: Buffer): Buffer {
  for (let at = 12; at < webp.length;) {
    const size = webp.readUInt32LE(at + 4), end = at + 8 + size + (size % 2)
    if (/^VP8[ L]$/.test(webp.toString('latin1', at, at + 4))) return webp.subarray(at, end)
    at = end
  }
  throw new Error('there is no picture in this file')
}
function animate(frames: Buffer[], { width, height, frameMs }: { width: number; height: number; frameMs: number }): Buffer {
  const canvas = Buffer.concat([u24(width - 1), u24(height - 1)])
  return riff(Buffer.concat([
    chunk('VP8X', Buffer.concat([Buffer.from([2, 0, 0, 0]), canvas])),
    chunk('ANIM', Buffer.alloc(6)),    // for ever, on nothing
    ...frames.map((frame) => chunk('ANMF', Buffer.concat([u24(0), u24(0), canvas, u24(frameMs), Buffer.from([2]), pictureOf(frame)]))),
  ]))
}

// ---------------------------------------------------------------- the page

async function on<R, A = undefined>(page: Page, fn: (t: TestSurface, arg: A) => R | Promise<R>, arg?: A): Promise<R> {
  const surface = await page.evaluateHandle(() => globalThis.viewerTest as TestSurface)
  return (surface.evaluate as (fn: unknown, arg: unknown) => Promise<R>)(fn, arg)
}
const advance = (page: Page, ms: number): Promise<void> => on(page, (t, ms) => t.clock.advance(ms, { drawEvery: 1_000_000 }), ms)
// A map server may be slow, or have no picture of a place: then the coarser one that is there has to do.
const settle = (page: Page): Promise<void> => on(page, (t) => t.settled()).catch(() => {})
const lookAt = (page: Page, target: { lon: number; lat: number; heightM?: number } | AircraftId, from: { headingDeg: number; pitchDeg: number; rangeM: number }): Promise<void> =>
  on(page, (t, [target, from]) => t.lookAt(target, from), [target, from] as const)
const called = (page: Page, callsign: string): Promise<AircraftId> =>
  page.locator('#acList .row', { hasText: callsign }).first().getAttribute('data-id') as Promise<AircraftId>
const drag = async (page: Page, rightPx: number, downPx: number): Promise<void> => {
  const x = SIZE.width / 2, y = SIZE.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 4; i++) await page.mouse.move(x + rightPx * i / 4, y + downPx * i / 4)
  await page.mouse.up()
}
const film = async (page: Page, key: 'c' | 'd', shot: string): Promise<void> => {
  await page.keyboard.press(key)
  for (let i = 0; i < 900; i++) {
    await advance(page, 500)
    if (await on(page, (t, shot) => t.film()?.shot === shot, shot)) return
  }
  throw new Error(`the film never came to its shot "${shot}"`)
}

// ---------------------------------------------------------------- what is taken

interface Scene {
  simulate: string; seed?: number
  at?: string                          // local noon unless said
  set(page: Page): Promise<void>
  clip?: { ms: number; each?(page: Page, share: number): Promise<void> } // a still without it
}
const SCENES: Record<string, Scene> = {
  'look-around': {
    simulate: 'arrival', seed: 31,
    async set(page) { await film(page, 'c', 'chase'); await advance(page, 1500) },
    clip: { ms: 8000, async each(page, share) {
      if (share > 0.12 && share < 0.8) await drag(page, 11, share < 0.45 ? -1.6 : 1.2)
      if (share > 0.15 && share < 0.4) await page.mouse.wheel(0, -28)
    } },
  },
  airport: { simulate: 'rush', async set(page) { await advance(page, 90_000) } },
  landing: { simulate: 'arrival', seed: 14, async set(page) { await film(page, 'c', 'threshold'); await advance(page, 7000) }, clip: { ms: 8000 } },
  takeoff: { simulate: 'departure', seed: 20, async set(page) { await film(page, 'd', 'rotation'); await advance(page, 9000) }, clip: { ms: 8000 } },
  apron: { simulate: 'rush', async set(page) {
    await advance(page, 60_000)
    await page.keyboard.press('u')     // without the controls
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await lookAt(page, await called(page, 'AAL4379'), { headingDeg: 332, pitchDeg: -11, rangeM: 150 })
  } },
  night: { simulate: 'rush', at: '2026-06-19T04:30:00Z', async set(page) { await advance(page, 60_000); await lookAt(page, { lon: terminal[0], lat: terminal[1] }, { headingDeg: 300, pitchDeg: -16, rangeM: 1900 }) } },
  details: { simulate: 'rush', async set(page) {
    await advance(page, 60_000)
    await page.click(`#acList .row[data-id="${await called(page, 'DAL7456')}"]`)
    await advance(page, 500)
    await page.click('#btnFollow')
    await advance(page, 6000)
  } },
}

// ---------------------------------------------------------------- taking them

const { values } = parseArgs({ options: { only: { type: 'string' }, out: { type: 'string', default: join(ROOT, 'docs', 'pictures') } } })
const out = resolve(values.out), work = mkdtempSync(join(tmpdir(), 'gallery-'))
mkdirSync(out, { recursive: true })
await buildViewer(join(work, 'pages'))
const browser = await chromium.launch({ args: [...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), '--ignore-gpu-blocklist'] })
const encoder = await browser.newPage()
writeFileSync(join(work, 'config.json'), '{"map":"usgs"}') // the ground that README.md and licences.json credit, and not the settings of whoever runs this
const webp = async (page: Page, { width, height }: { width: number; height: number }, quality: number): Promise<Buffer> => {
  const png = (await page.screenshot()).toString('base64')
  return Buffer.from(await encoder.evaluate(async ([png, width, height, quality]) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), canvas = document.createElement('canvas')
    Object.assign(canvas, { width, height })
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(picture, 0, 0, width, height)
    return canvas.toDataURL('image/webp', quality).split(',')[1]!
  }, [png, width, height, quality] as const), 'base64')
}

async function take(name: string, { simulate, seed = 7, at, set, clip }: Scene): Promise<void> {
  const startMs = at === undefined ? NOON : Date.parse(at), clock = createSkippableClock({ ...systemClock(), now: () => startMs })
  clock.hold(true)
  const { url, close } = await start({
    root: ROOT, pagesDir: join(work, 'pages'), epoch: name, clock, args: ['--simulate', simulate, '--seed', String(seed)], log: () => {},
    env: { DEV_MODE: '1', PORT: '0', HISTORY_DIR: join(work, 'history'), CONFIG_PATH: join(work, 'config.json') },
    fetch: async () => { throw new Error('nothing but the ground comes from outside') },
  })
  const { host, origin } = new URL(url)
  await fetch(new URL('/api/v1/dev/clock', url), { method: 'POST', headers: { host, origin, 'content-type': 'application/json' }, body: JSON.stringify({ advanceMs: 0, hold: true }) })
  const context = await browser.newContext({ viewport: SIZE }), page = await context.newPage()
  try {
    await page.goto(url)
    await page.waitForFunction(() => globalThis.viewerTest !== undefined)
    await on(page, (t) => t.ready)
    await advance(page, 500)
    await page.click('#helpOk')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await set(page)
    await advance(page, 250)
    await settle(page)
    const frames: Buffer[] = [], count = clip ? Math.round(clip.ms / CLIP.frameMs) : 0
    for (let i = 0; i < count; i++) {
      await clip!.each?.(page, i / count)
      await advance(page, CLIP.frameMs)
      await settle(page)
      frames.push(await webp(page, CLIP, CLIP.quality))
    }
    if (!clip) await advance(page, 50)
    const file = clip ? animate(frames, CLIP) : await webp(page, SIZE, STILL_QUALITY)
    writeFileSync(join(out, `${name}.webp`), file)
    console.log(`${name}: ${(file.length / 1024).toFixed()} KB`)
  } finally {
    await context.close()
    await close()
  }
}

try {
  for (const name of values.only?.split(',') ?? Object.keys(SCENES)) await take(name, SCENES[name] ?? (() => { throw new Error(`there is no "${name}": ${Object.keys(SCENES).join(', ')}`) })())
} finally {
  await browser.close()
  rmSync(work, { recursive: true, force: true })
}
