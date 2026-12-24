// Private: pictures of the old app and the new one, side by side, for a person to judge. Both show the same invented
// traffic at the same held moment, from the same view, over the same made-up map tiles.
//
//   OLD_APP=<its folder> node tools/compare/index.ts --out plugins/compare
//
// It leaves the pictures as PNG files and pairs.json, a PairReport (tests/fixtures/pairs.ts). The folder must be inside
// plugins/, which git ignores, because the pictures show the owner's map and names. The old app runs from a temporary
// copy. Nothing outside this computer is asked for anything.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { Ms } from '@msp-live/model'
import { DEFAULT_CONFIG, loadPack } from '@msp-live/server'
import type { Page } from 'playwright'
import { launchBrowser, startServer } from '../../tests/harness/browser.ts'
import { repositoryRoot, temporaryFolder } from '../../tests/harness/folders.ts'
import { startOldApp } from '../../tests/harness/old-app.ts'
import { CAMERAS, LIGHTS, PICTURE, nameOf, viewNames } from '../../tests/fixtures/pairs.ts'
import type { Pair, PairOf, PairReport } from '../../tests/fixtures/pairs.ts'
import { MAP_URL, openNewGround, openNewViewer, openOldGround, openOldViewer } from './pages.ts'
import type { GroundSide, Kept } from './pages.ts'
import { POLL_MS, createTraffic, serveFeed, sourceOf } from './traffic.ts'

const START = Date.UTC(2026, 0, 15, 18)
const WARM_MS = 40_000                 // trails, roles and models are there after this
const VIEW_MS = 2 * POLL_MS            // a move to a view takes 1.8 s; labels and models then need a moment
const GROUND_MS = 5500                 // the old ground map asks every 2.5 s: then it has just read what the new one has
const FILM_MS = 3 * POLL_MS            // into a film, past its first cut
const DEPARTURE_MS = 180_000           // the rush has a take-off at least this often
const KEYS = { arrival: 'c', takeoff: 'd', tour: 't' } as const

/** The folder, or why it is refused. */
export function outFolder(out: string | undefined, root: string = repositoryRoot): { folder: string } | { refused: string } {
  const how = '--out must be a folder inside plugins/, which git ignores: --out plugins/compare'
  if (!out) return { refused: how }
  const folder = resolve(root, out), inside = relative(join(root, 'plugins'), folder)
  return inside === '' || inside === '..' || inside.startsWith(`..${sep}`) ? { refused: `${how}, not ${out}` } : { folder }
}

async function compare(out: string): Promise<PairReport> {
  const pack = loadPack(join(repositoryRoot, 'airports', DEFAULT_CONFIG.airport)), oldClock = { now: START }
  const olds: Kept = { errors: [], outside: [], tiles: 0 }, news: Kept = { errors: [], outside: [], tiles: 0 }
  const pairs: Pair[] = [], errors: string[] = [], cleanups: (() => Promise<unknown>)[] = []
  const kept = <T>(it: T, close: () => Promise<unknown>): T => { cleanups.push(close); return it }
  try {
    // The same traffic twice, because each app asks by a clock of its own.
    const feed = await serveFeed(createTraffic(pack, START), () => oldClock.now)
    cleanups.push(feed.close)
    const plugins = temporaryFolder('compare'), map = join(plugins, 'visuals/map/old')
    mkdirSync(map, { recursive: true })
    writeFileSync(join(map, 'map.json'), JSON.stringify({
      mapVersion: 1, kind: 'map', id: 'old', name: "The old app's map", tiles: [{ url: MAP_URL, maxZoom: 19 }], drawnSurface: 'never', credit: 'Made for a comparison', licence: 'not published', use: 'unconfirmed',
    }))
    const app = await startOldApp({ feedUrl: feed.url }).then((it) => kept(it, it.close))
    const server = await startServer({ heldClock: true, startMs: START, sources: [sourceOf(createTraffic(pack, START))], pluginsDir: plugins, settings: { map: 'old' } }).then((it) => kept(it, it.close))
    const browser = await launchBrowser().then((it) => kept(it, () => it.close()))
    const joiner = await browser.newPage({ viewport: { width: 2 * PICTURE.width, height: PICTURE.height }, deviceScaleFactor: 1 })
    const old = await openOldViewer(browser, app.url, feed, oldClock, olds), now = await openNewViewer(browser, server.url, START, news)

    let joining: Promise<void> = Promise.resolve()
    // A moment is half way between two answers of the feed, so that both pages have read the same one.
    let at: Ms = START + POLL_MS / 2
    const pass = async (ms: Ms, sides: readonly GroundSide[] = [old, now]): Promise<void> => { at += ms; await Promise.all(sides.map((side) => side.advance(at))) }
    const press = (key: string): Promise<unknown> => Promise.all([old, now].map(({ page }) => page.keyboard.press(key)))
    const setLight = (light: (typeof LIGHTS)[number]): Promise<unknown> => Promise.all([old, now].map((side) => side.setLight(light)))
    const take = async (pair: PairOf, sides: readonly [GroundSide, GroundSide] = [old, now]): Promise<void> => {
      await Promise.all(sides.map((side) => side.still()))
      const name = nameOf(pair).toLowerCase().replace(/[^a-z0-9]+/g, '-')
      const [a, b] = await Promise.all((['old', 'new'] as const).map(async (which, i) => {
        const side = sides[i]!, file = `${name}-${which}.png`, info = await side.see()
        const film = pair.kind === 'camera' ? await (which === 'old' ? old : now).film() : undefined
        return { info: { file, ...info, ...(film ? { film } : {}) }, picture: await side.page.screenshot({ path: join(out, file), animations: 'disabled' }) }
      })) as [Shot, Shot]
      const both = `${name}-both.png`
      const before = joining
      joining = (async () => { await before; await joined(joiner, [a.picture, b.picture], join(out, both)) })() // meanwhile the apps go on
      joining.catch(() => {})          // it is awaited at the end
      pairs.push({ ...pair, old: a.info, new: b.info, both })
    }

    await pass(WARM_MS)
    await setLight('day')
    for (const view of viewNames(pack)) {
      await Promise.all([old, now].map((side) => side.openView(view)))
      await pass(VIEW_MS)
      for (const light of LIGHTS) {
        await setLight(light)
        await take({ kind: 'view', view, light })
      }
      await setLight('day')
      if (view === 'Close-up') { await press('Escape'); await press('Escape') } // ends Follow, then clears the selection
    }
    for (const camera of CAMERAS) {
      for (const last = at + DEPARTURE_MS; camera === 'takeoff' && at < last && !await old.departs();) await pass(POLL_MS)
      await press(KEYS[camera])
      await pass(FILM_MS)
      const films = await Promise.all([old.film(), now.film()])
      if (films.every((film) => film?.camera === camera)) await take({ kind: 'camera', camera })
      else errors.push(`${camera} cam: no film runs in the ${films[0]?.camera === camera ? 'new' : 'old'} app`)
      await press('Escape')
      await pass(VIEW_MS)
    }
    for (const [side, { errors }] of [[old, olds], [now, news]] as const) {
      errors.push(...await side.errors())
      await side.page.context().close()
    }

    const grounds = [await openOldGround(browser, app.url, feed, oldClock, olds), await openNewGround(browser, server.url, START, news)] as const
    await pass(GROUND_MS, grounds)
    await take({ kind: 'ground' }, grounds)
    await joining
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup().catch((error: unknown) => { errors.push(String(error)) })
  }
  return {
    pairs, errors: [...errors, ...olds.errors.map((error) => `old: ${error}`), ...news.errors.map((error) => `new: ${error}`)],
    outside: [...olds.outside, ...news.outside], tiles: { old: olds.tiles, new: news.tiles },
  }
}
interface Shot { info: Pair['old']; picture: Buffer }

async function joined(page: Page, pictures: Buffer[], path: string): Promise<void> {
  await page.setContent(`<body style="margin:0;display:flex">${pictures.map((picture) => `<img src="data:image/png;base64,${picture.toString('base64')}">`).join('')}</body>`)
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())))
  await page.screenshot({ path })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } }), out = outFolder(values.out)
  if ('refused' in out) {
    console.error(out.refused)
    process.exit(1)
  }
  // Ends as usual when it is told to stop, so that the old app and its copy go too.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => process.exit(1))
  rmSync(join(out.folder, 'pairs.json'), { force: true }) // an old list must not speak for a run that failed
  mkdirSync(out.folder, { recursive: true })
  const report = await compare(out.folder), { pairs, errors, outside, tiles } = report
  writeFileSync(join(out.folder, 'pairs.json'), `${JSON.stringify(report, null, 2)}\n`)
  for (const line of [...errors, ...outside.map((address) => `asked outside this computer: ${address}`)]) console.error(line)
  console.log(`${pairs.length} pairs in ${out.folder}; ${tiles.old} and ${tiles.new} map tiles`)
  if (errors.length + outside.length > 0) process.exitCode = 1
}
