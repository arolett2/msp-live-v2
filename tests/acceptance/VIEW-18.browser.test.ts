// A map is a folder and one line of settings. The same traffic is shown on four maps, one of them new to the app.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AirportReply, MapSetup, VisualsReply } from '@msp-live/model'
import { acceptance, repositoryRoot, temporaryFolder, testPack } from '../harness/index.ts'
import { launchBrowser, startServer } from '../harness/browser.ts'
import type { ServerOptions } from '../harness/browser.ts'
import { stageOn } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
const bundled = (id: string) => JSON.parse(readFileSync(join(repositoryRoot, 'visuals/map', id, 'map.json'), 'utf8')) as MapSetup
const INVENTED: MapSetup = {
  kind: 'map', mapVersion: 1, id: 'made-up-hills', name: 'Made-up hills', tiles: [{ url: 'https://tiles.hills.example/v3/{z}/{x}/{y}.png', maxZoom: 13 }],
  drawnSurface: { belowM: 1500 }, credit: 'Invented for a test', creditUrl: 'https://hills.example/about', licence: 'made up', use: 'personal-noncommercial',
}
/** Every file in a folder that is not a link, by its content. */
function filesIn(dir: string, under = ''): Record<string, string> {
  return Object.assign({}, ...readdirSync(join(dir, under), { withFileTypes: true }).map((entry) => {
    const path = join(under, entry.name)
    return entry.isDirectory() ? filesIn(dir, path) : entry.isFile() ? { [path]: createHash('sha256').update(readFileSync(join(dir, path))).digest('hex') } : {}
  })) as Record<string, string>
}
/** The level of each picture that was asked for, layer by layer. From a server that is asked for an area, by its width. */
const levels = (map: MapSetup, tiles: string[]): number[][] => {
  const layers = map.tiles.map(({ url }) => ({
    names: [...url.matchAll(/\{(\w+)\}/g)].map(([, name]) => name), found: [] as number[],
    pattern: new RegExp(`^${url.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '(-?[\\d.]+)')}$`),
  }))
  for (const address of tiles) {
    const layer = layers.find(({ pattern }) => pattern.test(address))
    assert.ok(layer, `${address} follows a pattern of the map`)
    const values = layer.pattern.exec(address)!.slice(1).map(Number), of = (name: string): number => values[layer.names.indexOf(name)]!
    layer.found.push(layer.names.includes('z') ? of('z') : Math.round(Math.log2(2 * Math.PI * 6_378_137 / (of('eastProjected') - of('westProjected')))))
  }
  return layers.map(({ found }) => found)
}

interface Run { ids: string[]; counts: string[]; root: Record<string, string>; drawn: unknown }
acceptance('VIEW-18', 'the default, usgs, plain and a new folder: only the map changes', { browser: true, samples: 4 * 8, timeoutMs: 240_000 }, async (check) => {
  const plugins = temporaryFolder('maps'), folder = join(plugins, 'visuals/map', INVENTED.id)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'map.json'), JSON.stringify(INVENTED))
  const browser = await launchBrowser()
  check.after(() => browser.close())
  const runs: Run[] = []
  const setups: [map: MapSetup, options: ServerOptions][] = [
    [bundled('minnesota-2025'), {}], // the default of the airport: no settings line at all
    [bundled('usgs'), { settings: { map: 'usgs' } }],
    [bundled('plain'), { settings: { map: 'plain' } }],
    [INVENTED, { settings: { map: INVENTED.id }, pluginsDir: plugins }],
  ]
  for (const [map, options] of setups) {
    const server = await startServer({ simulate: 'rush', heldClock: true, ...options })
    check.after(server.close)
    const get = async <T>(path: string) => { const reply = await fetch(new URL(path, server.url), { signal: AbortSignal.timeout(10_000) }); assert.equal(reply.status, 200, path); return { reply, body: await reply.json() as T } }
    assert.equal((await get<AirportReply>('/api/v1/airport')).body.map.id, map.id)
    const { body: visuals } = await get<VisualsReply>('/api/v1/visuals')
    assert.deepEqual(visuals.maps.filter((one) => one.inUse).map((one) => one.id), [map.id], 'one map is in use')
    assert.deepEqual(visuals.problems.filter((one) => one.kind === 'map'), [], 'no map has a problem')
    assert.equal(visuals.maps.some((one) => one.id === INVENTED.id && one.origin === 'private'), map === INVENTED, 'the new folder is found by being there')
    check.sample()

    // What the page may connect to: this server and the map's hosts.
    const page = await fetch(new URL('/', server.url), { signal: AbortSignal.timeout(10_000) })
    await page.arrayBuffer()
    const policy = Object.fromEntries((page.headers.get('content-security-policy') ?? '').split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]))
    const hosts = [...new Set(map.tiles.map((one) => new URL(one.url).origin))]
    for (const rule of ['img-src', 'connect-src']) assert.deepEqual((policy[rule] ?? []).filter((value) => !/^('self'|data:|blob:)$/.test(value)).sort(), hosts.sort(), `${map.id}: ${rule} allows the map's hosts and no other`)
    check.sample()

    const stage = await stageOn(server, browser, { width: 800, height: 600 }), { opened, run } = stage
    await stage.look({ lon: PACK.center.lon, lat: PACK.center.lat }, { headingDeg: 0, pitchDeg: -90, rangeM: 200 })
    const { map: shown } = await run((t) => t.scene())
    assert.equal(shown.id, map.id)
    assert.deepEqual(shown.tiles, map.tiles, `${map.id}: its tiles and sharpness`)
    assert.equal(shown.tilesPending, 0)
    if (map.tiles.length === 0) assert.deepEqual(opened.tiles, [], 'the plain map asks for nothing')
    else {
      for (const [i, asked] of levels(map, opened.tiles).entries()) {
        assert.ok(asked.length > 4, `${map.id}: ${asked.length} tiles asked for`)
        assert.equal(Math.max(...asked), map.tiles[i]!.maxZoom, `${map.id}: up close it goes to its sharpest level and no further`)
      }
    }
    check.sample(2)

    const { drawnSurface: wants } = map
    for (const heightM of [800, 1400, 1600, 2900, 3100]) {
      await stage.place({ ...PACK.center, heightM, headingDeg: 0, pitchDeg: -90, rollDeg: 0 })
      const is = wants === 'always' || (wants !== 'never' && heightM < wants.belowM)
      const { said, there } = await run((t) => ({ said: t.scene().map.drawnSurface, there: t.placed('runway').filter((one) => one.shown).length }))
      assert.equal(said, is, `${map.id}: drawn surface from ${heightM} m`)
      assert.equal(there > 0, is, `${map.id}: runways filled from ${heightM} m`)
    }
    check.sample()

    if (!await stage.page.locator('#blk-credits [data-credit=map]').isVisible()) await stage.page.locator('#btnCredits').click({ timeout: 5000 })
    const credit = stage.page.locator('#blk-credits [data-credit=map]')
    assert.ok((await credit.innerText({ timeout: 5000 })).includes(map.credit), `${map.id}: "${map.credit}" is credited`)
    const link = await credit.evaluate((el) => (el.closest('a') ?? el.querySelector('a'))?.href)
    assert.equal(link, map.creditUrl, `${map.id}: and links to its own address`)
    check.sample()

    // The aircraft know nothing of it.
    const seen = await run((t) => ({ ids: t.ids(), drawn: t.ids().map((id) => { const a = t.aircraft(id)!; return [id, a.lat.toFixed(6), a.lon.toFixed(6), a.onSurface] }) }))
    const counts: string[] = []
    for (const id of ['arr', 'dep', 'gnd', 'air']) counts.push((await stage.page.locator(`#n-${id}`).textContent({ timeout: 5000 }))!.trim())
    assert.ok(seen.ids.length > 100, `${seen.ids.length} aircraft`)
    await stage.clean()
    runs.push({ ids: seen.ids, counts, drawn: seen.drawn, root: Object.fromEntries(Object.entries(filesIn(server.root)).filter(([path]) => /^(visuals|plugins)\//.test(path) && !path.startsWith(join('plugins/visuals/map', INVENTED.id)))) })
    await stage.page.context().close()
    await server.close()
    check.sample(2)
  }
  for (const [i, other] of runs.slice(1).entries()) {
    const name = setups[i + 1]![0].id
    assert.deepEqual(other.ids, runs[0]!.ids, `${name}: the same aircraft`)
    assert.deepEqual(other.counts, runs[0]!.counts, `${name}: the same counts`)
    assert.deepEqual(other.drawn, runs[0]!.drawn, `${name}: at the same places`)
    assert.deepEqual(other.root, runs[0]!.root, `${name}: no file outside the new folder is different`)
  }
})

acceptance('VIEW-18', 'an unknown map stops the start and names the ones there are', { browser: true, samples: 2 }, async (check) => {
  for (const map of ['no-such-map', '../map/usgs']) {
    let said = ''
    try { const server = await startServer({ heldClock: true, settings: { map } }); check.after(server.close) } catch (error) { said = error instanceof Error ? error.message : String(error) }
    assert.notEqual(said, '', `the map "${map}" is refused at the start`)
    for (const word of [map, 'minnesota-2025', 'usgs', 'plain']) assert.ok(said.includes(word), `the message names ${word}: ${said}`)
    check.sample()
  }
})
