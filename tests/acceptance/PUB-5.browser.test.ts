// PUB-5: "Credits and links on the page against sources and imagery in use. All present; none for sources that are off."
// The 3D page and the ground map show the same credits (docs/ARCHITECTURE-viewer.md): one for each source that is not off,
// by /api/v1/sources, one for the map in use and one for the drawing of the airport, each with its link where it has an
// address. The ground map has no imagery, and the old one credited none, so there the map's credit may be left out; when it
// is there it must be right. The words for the bundled sources are written out here from SPEC.md section 6 and from what the providers ask.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AirportReply, ExternalLink, MapSetup, PollSource, Source, SourcesReply, Terms } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, controlledSource, temporaryFolder } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import type { TestServer } from '../harness/browser.ts'
import { GROUND } from '../fixtures/ground.ts'
import { advance, click, openGroup, serve, shown, startBrowser, text, until } from '../fixtures/page.ts'
import type { Viewer, ViewerOptions } from '../fixtures/page.ts'

// ---------------------------------------------------------------- reading

interface Credit { id: string; words: string; link: string | null; opens: string; seen: boolean }
const creditsIn = (page: Page, box: string): Promise<Credit[]> => page.evaluate((box) => [...document.querySelectorAll<HTMLElement>(`${box} [data-credit]`)].map((el) => {
  const links = [...(el.matches('a') ? [el as HTMLAnchorElement] : []), ...el.querySelectorAll('a')], around = el.closest('a'), [link] = links.length > 0 ? links : around ? [around] : []
  return {
    id: el.dataset['credit'] ?? '', words: (el.textContent ?? '').replace(/\s+/g, ' ').trim(), link: link?.getAttribute('href') == null ? null : link.href,
    opens: link ? `${link.target} ${/noopener|noreferrer/.test(link.rel) ? 'alone' : link.rel}` : '', seen: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().height > 0,
  }
}), box)
const sorted = (credits: Credit[]): Credit[] => [...credits].sort((a, b) => a.id.localeCompare(b.id))
const ids = async (page: Page, box: string): Promise<string[]> => (await creditsIn(page, box)).map(({ id }) => id).sort()

const POPUP = '#blk-credits', FOOTER = 'footer'
const NOT_FOR_NAVIGATION = /not for navigation/i
const openCredits = async (page: Page): Promise<void> => {
  await click(page, '#btnCredits')
  await until(page, 'the pop-up with the credits is open', () => shown(page, POPUP), true)
}

// What a credit must be: words that are in it, and its link; null for a source without an address.
interface Wanted { words: string | RegExp; link: string | RegExp | null }
function isRight(got: Credit[], wanted: Record<string, Wanted>, where: string, check: Check): void {
  assert.deepEqual(sorted(got).map(({ id }) => id), Object.keys(wanted).sort(), `${where}: one credit for each thing in use, and no other`)
  for (const { id, words, link, opens, seen } of got) {
    const { words: say, link: to } = wanted[id]!
    assert.ok(seen, `${where}: ${id} can be seen`)
    assert.ok(typeof say === 'string' ? words.includes(say) : say.test(words), `${where}: ${id} says ${say}: ${words}`)
    if (to === null) assert.equal(link, null, `${where}: ${id} has no address`)
    else {
      assert.ok(link !== null && (typeof to === 'string' ? link === new URL(to).href : to.test(link)), `${where}: ${id} links to ${to}: ${link}`)
      assert.equal(opens, '_blank alone', `${where}: ${id} opens beside the page, which it cannot reach`)
    }
    check.sample()
  }
}
const ask = async <T>(server: TestServer, path: string): Promise<T> => {
  const reply = await fetch(new URL(path, server.url), { signal: AbortSignal.timeout(10_000) })
  assert.equal(reply.status, 200, path)
  return await reply.json() as T
}
// The test's own list must be the server's: a source that never came to life would otherwise not be missed.
const onNow = async (server: TestServer): Promise<string[]> => (await ask<SourcesReply>(server, '/api/v1/sources')).sources.filter(({ state }) => state !== 'off').map(({ id }) => id).sort()
const quiet = ({ blocked, errors }: Viewer): void => assert.deepEqual([blocked, errors], [[], []], 'nothing breaks, and nothing outside this computer is asked for')

type Open = Awaited<ReturnType<typeof startBrowser>>
// Both pages, opened on one server in turn, and what is read from each.
interface Place { name: string; options: ViewerOptions; box: string }
const MAIN: Place = { name: 'the 3D page', options: { width: 1440, height: 900 }, box: POPUP }, SURFACE: Place = { name: 'the ground map', options: GROUND, box: FOOTER }
async function creditsAre(check: Check, open: Open, server: TestServer, place: Place, wanted: Record<string, Wanted>, never: RegExp): Promise<void> {
  assert.deepEqual(await onNow(server), Object.keys(wanted).filter((id) => id !== 'map' && id !== 'geometry').sort(), 'the sources that are on')
  const viewer = await open(server, place.options), { page } = viewer
  if (place === MAIN) await openCredits(page)
  const withoutImagery = (list: string[]): string[] => place === SURFACE ? list.filter((id) => id !== 'map') : list
  await until(page, `${place.name}: its credits`, async () => withoutImagery(await ids(page, place.box)), withoutImagery(Object.keys(wanted)).sort(), 5000)
  const got = await creditsIn(page, place.box), { map: _, ...rest } = wanted
  isRight(got, place === MAIN || got.some(({ id }) => id === 'map') ? wanted : rest, place.name, check)
  // Nowhere else on the page either: not in the line, nor in a text that was written into it by hand. All that a person sees.
  const all = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
  assert.doesNotMatch(all, never, `${place.name} names nothing that is not in use`)
  assert.match(all, NOT_FOR_NAVIGATION); check.sample()
  quiet(viewer)
  await page.context().close()
}

// ---------------------------------------------------------------- invented sources, one of each state

const every = { intervalMs: 1000, idleIntervalMs: 1000 }
const terms = (attribution: string, more: Partial<Terms> = {}): Terms => ({ attribution, use: 'any', mayRecord: true, mayRedistribute: true, ...more })
const LINK: ExternalLink = { id: 'tower', label: 'Sample tower', kind: 'audio', url: 'https://audio.example/tower', opensIn: 'popup' }
const HIDDEN: ExternalLink = { id: 'secret-channel', label: 'Hidden channel', kind: 'audio', url: 'https://off.example/channel', opensIn: 'tab' }
const invented = (): Source[] => {
  const make = (id: string, provides: PollSource['provides'], given: Terms, answer: Parameters<typeof controlledSource>[0] = () => ({ positions: [] })) => controlledSource(answer, { id, name: `Name of ${id}`, provides, terms: given, ...every })
  const failing = make('listing', ['schedule'], terms('Sample Listing Board', { attributionUrl: 'https://listing.example/' }))
  failing.fail = new Error('down')
  return [
    make('north', ['positions'], terms('North Receivers (ODbL)', { attributionUrl: 'https://north.example/licence?a=1&b=2' })).source,
    make('spare', ['positions'], terms('Spare Feed', { attributionUrl: 'https://spare.example/' })).source,   // standby: on, though it waits
    failing.source,                                                                                         // on, though it fails
    make('own', ['weather'], terms('Own & <b>Sons</b>'), () => ({})).source,                                   // no address
    make('channels', ['links'], terms('Channel List', { attributionUrl: 'https://channels.example/' }), () => ({ links: [LINK] })).source,
    make('gone', ['positions'], terms('Gone Feed', { attributionUrl: 'https://gone.example/' })).source,       // off by the settings
    make('doubtful', ['route', 'links'], terms('Doubtful Routes', { attributionUrl: 'https://doubtful.example/', use: 'unconfirmed' }), () => ({ links: [HIDDEN] })).source, // off until its terms are confirmed
  ]
}
const SETTINGS = { sources: { spare: { standby: true }, gone: { enabled: false } } }
const GEOMETRY: Wanted = { words: /OpenStreetMap contributors.*ODbL/, link: 'https://www.openstreetmap.org/copyright' }
const USGS: Wanted = { words: /USGS/, link: /^https:\/\/([\w-]+\.)*(usgs|nationalmap)\.gov\// }
const SHARP: Wanted = { words: /Metropolitan Council.*MnGeo.*USGS/, link: /^https:\/\/mnatlas\.org\// } // the default
const INVENTED: Record<string, Wanted> = {
  north: { words: 'North Receivers (ODbL)', link: 'https://north.example/licence?a=1&b=2' }, spare: { words: 'Spare Feed', link: 'https://spare.example/' },
  listing: { words: 'Sample Listing Board', link: 'https://listing.example/' }, own: { words: 'Own & <b>Sons</b>', link: null }, channels: { words: 'Channel List', link: 'https://channels.example/' },
  geometry: GEOMETRY,
}
// Of the old app's hand-written line, and of the sources above that are off.
const NOT_INVENTED = /gone feed|doubtful|hidden channel|adsb\.(fi|lol)|adsbdb|liveatc|airframes|mspairport|atis\.info|esri|maxar|earthstar|simulated traffic|aviation weather/i

const HILLS: MapSetup = {
  kind: 'map', mapVersion: 1, id: 'made-up-hills', name: 'Made-up hills', tiles: [{ url: 'https://tiles.hills.example/{z}/{x}/{y}.png', maxZoom: 13 }],
  drawnSurface: 'always', credit: 'Hills Survey', creditUrl: 'https://hills.example/about', use: 'personal-noncommercial',
}

for (const place of [MAIN, SURFACE]) {
  acceptance('PUB-5', `${place.name}: sources that work, wait and fail are credited, and none that is off, on four maps`, { browser: true, samples: 4 * 6, timeoutMs: 200_000 }, async (check) => {
    const open = await startBrowser(check), plugins = temporaryFolder('credits'), folder = join(plugins, 'visuals/map', HILLS.id)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'map.json'), JSON.stringify(HILLS))
    for (const [map, credit, others] of [
      [undefined, SHARP, /hills|plain ground/i], ['usgs', USGS, /hills|plain ground|metropolitan|mngeo/i], ['plain', { words: /no imagery/i, link: null }, /hills|usgs|mngeo/i], [HILLS.id, { words: 'Hills Survey', link: 'https://hills.example/about' }, /usgs|mngeo|plain ground/i],
    ] as [string | undefined, Wanted, RegExp][]) {
      const server = await serve(check, { sources: invented(), settings: { ...SETTINGS, ...(map === undefined ? {} : { map }) }, pluginsDir: plugins })
      await creditsAre(check, open, server, place, { ...INVENTED, map: credit }, new RegExp(`${NOT_INVENTED.source}|${others.source}`, 'i'))
      await server.close()
    }
  })

  acceptance('PUB-5', `${place.name}: the bundled sources, as they come and as the settings change them`, { browser: true, samples: 5 + 4 + 3, timeoutMs: 200_000 }, async (check) => {
    const open = await startBrowser(check)
    // SPEC.md section 6: adsb.fi asks for credit and a link; adsb.lol is under the ODbL and a standby.
    const fi: Wanted = { words: /adsb\.fi/, link: /^https:\/\/(www\.)?adsb\.fi\// }, lol: Wanted = { words: /adsb\.lol.*ODbL/, link: /^https:\/\/(www\.)?adsb\.lol\// }
    const metar: Wanted = { words: /Aviation Weather/, link: /^https:\/\/(www\.)?aviationweather\.gov\// }, adsbdb: Wanted = { words: /adsbdb/, link: /^https:\/\/(www\.)?adsbdb\.com\// }
    const vrs: Wanted = { words: /VRS standing data.*CC0/, link: /^https:\/\/github\.com\/vradarserver\/standing-data$/ }
    const old = 'liveatc|airframes|mspairport|atis\\.info|esri|maxar|earthstar', always = { map: SHARP, geometry: GEOMETRY }
    // They are asked for what they give and get no answer, so this also is a page on which everything fails.
    const asItComes = await serve(check, { simulate: '' })
    await creditsAre(check, open, asItComes, place, { 'adsb-fi': fi, 'adsb-lol': lol, metar, 'vrs-routes': vrs, ...always }, new RegExp(`${old}|adsbdb|own receiver|simulated traffic`, 'i'))
    await asItComes.close()
    const changed = await serve(check, { simulate: '', settings: { sources: { 'adsb-lol': { enabled: false }, metar: { enabled: false }, adsbdb: { enabled: true } } } })
    await creditsAre(check, open, changed, place, { 'adsb-fi': fi, adsbdb, 'vrs-routes': vrs, ...always }, new RegExp(`${old}|adsb\\.lol|aviation weather|own receiver|simulated traffic`, 'i'))
    await changed.close()
    if (place === SURFACE) { check.sample(3); return } // it refuses made-up traffic (GND-2)
    // Made-up traffic is nobody's.
    await creditsAre(check, open, await serve(check, { simulate: 'thin' }), place, { simulator: { words: /simulated/i, link: null }, ...always }, new RegExp(`${old}|adsb\\.(fi|lol)|adsbdb|vrs standing|aviation weather|own receiver`, 'i'))
  })
}

acceptance('PUB-5', 'the line at the foot of the 3D page and its pop-up', { browser: true, samples: 12, timeoutMs: 200_000 }, async (check) => {
  const open = await startBrowser(check), server = await serve(check, { sources: invented(), settings: SETTINGS })
  await check.row('P-E17', async () => {
    const viewer = await open(server, MAIN.options), { page } = viewer
    const line = () => text(page, '#credits')
    // Old public/index.html: "Not for navigation · one · two …", in one line at the foot.
    await until(page, 'the line', async () => (await line())?.includes('Channel List'), true, 5000)
    const said = (await line())!
    assert.match(said, /^Not for navigation\b/); check.sample()
    for (const words of ['North Receivers (ODbL)', 'Spare Feed', 'Sample Listing Board', 'Own & <b>Sons</b>', 'Channel List', 'MnGeo', 'USGS', 'OpenStreetMap contributors']) { assert.equal(said.split(words).length, 2, `${words} is in the line, once: ${said}`); check.sample() }
    assert.doesNotMatch(said, NOT_INVENTED)
    const foot = await page.evaluate(() => { const box = document.querySelector('#credits')!.getBoundingClientRect(); return { below: innerHeight - box.bottom, height: box.height } })
    assert.ok(foot.below >= 0 && foot.below < 40 && foot.height > 0 && foot.height < 40, `one line at the foot: ${JSON.stringify(foot)}`); check.sample()

    // The pop-up: old js/ui/toolbar.js, "Data and credits".
    assert.equal(await shown(page, POPUP), false, 'closed at first')
    await openCredits(page)
    const inside = (await text(page, '#pop')) ?? ''
    assert.match(inside, /^Data and credits/); assert.match(inside, NOT_FOR_NAVIGATION); check.sample()
    await click(page, '#btnCredits')
    await until(page, 'the same button closes it', () => shown(page, POPUP), false); check.sample()
    quiet(viewer)
    await page.context().close()

    // Below 1100 px there is no room for the names (old public/style.css): the warning stays, and the button has them all.
    for (const [width, height] of [[1099, 800], [900, 650]] as const) {
      const narrow = await open(server, { width, height }), { page } = narrow
      await advance(page, 500)
      assert.equal(await shown(page, '#credits b'), true); assert.match((await page.locator('#credits').innerText({ timeout: 5000 })).trim(), NOT_FOR_NAVIGATION)
      assert.equal(await shown(page, '#credits .credit-full'), false, `${width} px: no names in the line`)
      await openCredits(page)
      isRight(await creditsIn(page, POPUP), { ...INVENTED, map: SHARP }, `${width} px`, check)
      quiet(narrow)
      await page.context().close()
    }
  })
})

acceptance('PUB-5', 'links come only from sources that are on', { browser: true, samples: 6, timeoutMs: 200_000 }, async (check) => {
  const open = await startBrowser(check)
  const links = (page: Page, box: string): Promise<string[]> => page.evaluate((box) => [...document.querySelectorAll<HTMLAnchorElement>(`${box} a[data-link]`)].map((a) => `${a.dataset['link']} ${a.href}`), box)
  for (const isOn of [true, false]) {
    const server = await serve(check, { sources: invented(), settings: { sources: { ...SETTINGS.sources, ...(isOn ? {} : { channels: { enabled: false } }) } } })
    const wanted = isOn ? [`${LINK.id} ${LINK.url}`] : [], where = `the link source is ${isOn ? 'on' : 'off'}`
    const viewer = await open(server, MAIN.options), { page } = viewer
    await advance(page, 3000)
    if (isOn) await openGroup(page, 'links')
    assert.deepEqual(await links(page, '#linkRows'), wanted, `the 3D page, ${where}`)
    assert.equal(await shown(page, '#rail .grp[data-grp="links"]'), isOn, 'no heading over nothing'); check.sample()
    assert.equal((await ids(page, POPUP)).includes('channels'), isOn, 'and its credit goes with it'); check.sample()
    quiet(viewer)
    await page.context().close()
    const surface = await open(server, GROUND)
    await advance(surface.page, 3000)
    assert.deepEqual(await links(surface.page, '#links'), wanted, `the ground map, ${where}`); check.sample()
    quiet(surface)
    await surface.page.context().close()
    await server.close()
  }
})

// An airport drawn from something else must not name OpenStreetMap: the credit follows the pack.
acceptance('PUB-5', 'the credit for the drawing follows the airport', { browser: true, samples: 1 }, async (check) => {
  const open = await startBrowser(check), server = await serve(check, { sources: invented(), settings: { ...SETTINGS, airport: 'testfield' } })
  const { pack } = await ask<AirportReply>(server, '/api/v1/airport'), own = pack.licences.find(({ file }) => file === 'geometry.json')!
  assert.match(own.origin, /^Invented/)
  await creditsAre(check, open, server, MAIN, { ...INVENTED, geometry: { words: /invented.*MIT/i, link: null }, map: { words: /no imagery/i, link: null } }, /openstreetmap|usgs|mngeo/i)
})
