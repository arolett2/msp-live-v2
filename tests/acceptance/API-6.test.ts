// API-6: "First and repeat page load; a day-long stream in simulated time. Size limits in section 8; server memory growth
// under 50 MB." And P-J02: "Compressed files, ETags, one-day cache for Cesium", whose cases come from the old app's
// scripts/server-test.mjs. The page's own sizes are due with the page, in step 5; what the page really loads, Cesium's
// workers and the models included, is measured in API-6.browser.test.ts.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import type { AircraftId, PositionReport, VisualsReply } from '@msp-live/model'
import { createApp, createVirtualClock, loadConfig, openStorage, start } from '@msp-live/server'
import type { VisualsDir } from '@msp-live/server'
import { acceptance, builtPages, controlledSource, createFakeFetch, createTestApp, repositoryRoot, routeSource, scenarioSource, temporaryFolder, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { createScenario } from '../../sources/simulator/index.ts'
import { addModel, askHttp, messagesIn, openHttpStream, tinyGlb, until } from '../fixtures/api.ts'
import type { HttpReply } from '../fixtures/api.ts'
import { loadPage } from '../fixtures/page-load.ts'
import { HOUR, MIN, SEC, START, move } from '../fixtures/resolving.ts'

const PACK = testPack('testfield'), CESIUM = join(repositoryRoot, 'node_modules/cesium/Build/Cesium')

// A server for files alone, on a port of its own. createTestApp has no way to say where Cesium is.
async function serveFiles(check: Check, pagesDir: string, visuals: VisualsDir[] = [{ dir: join(repositoryRoot, 'visuals'), origin: 'public' }], cesiumDir = CESIUM): Promise<number> {
  const clock = createVirtualClock(START), { config } = loadConfig('{"airport":"testfield","history":{"enabled":false}}', { PORT: '0' })
  const app = createApp({ config, devMode: false, epoch: 'e1', pack: PACK, sources: [], clock, fetch: createFakeFetch(clock).fetch, visuals, pagesDir, cesiumDir, log: () => {} })
  check.after(() => app.close())
  return (await app.listen()).port
}
const plainBody = (reply: HttpReply): Buffer => {
  const encoding = reply.headers['content-encoding']
  return encoding === 'br' ? brotliDecompressSync(reply.body) : encoding === 'gzip' ? gunzipSync(reply.body) : reply.body
}
const vary = (reply: HttpReply): boolean => /accept-encoding/i.test(reply.headers.vary ?? '')

acceptance('API-6', 'files are compressed, checked by ETag, and Cesium is kept for a day', { samples: 24, timeoutMs: 60_000 }, async (check) => {
  const dir = temporaryFolder('api-6'), pages = join(dir, 'pages'), script = Buffer.from(Array.from({ length: 4000 }, (_, i) => `export const value${i} = ${i * 7919 % 1000} // ünïcode\n`).join(''))
  const picture = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256))
  mkdirSync(pages)
  const files: Record<string, Buffer | string> = { 'index.html': `<!doctype html>${'<p>text</p>'.repeat(400)}`, 'main.js': script, 'style.css': 'body { color: red }\n'.repeat(200), 'small.css': 'a{}', 'picture.png': picture, 'font.woff2': picture, 'data.json': JSON.stringify([...script]), 'icon.svg': `<svg xmlns="http://www.w3.org/2000/svg">${'<g/>'.repeat(500)}</svg>` }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(pages, name), content)
  const visuals = join(dir, 'visuals'), folder = addModel(visuals), glb = tinyGlb()
  const port = await serveFiles(check, pages, [{ dir: visuals, origin: 'private' }, { dir: join(repositoryRoot, 'visuals'), origin: 'public' }])
  const get = (path: string, encoding?: string, more: Record<string, string> = {}): Promise<HttpReply> => askHttp(port, path, { headers: { ...(encoding === undefined ? {} : { 'accept-encoding': encoding }), ...more } })
  const modelUrl = async (): Promise<string> => `${(JSON.parse(plainBody(await get('/api/v1/visuals')).toString()) as VisualsReply).aircraft[0]!.baseUrl}model.glb`

  await check.row('P-J02', async () => {
    // Smaller when the client can read it, and the same bytes in the end.
    for (const [path, content] of [['/main.js', script], ['/index.html', files['index.html']!], ['/style.css', files['style.css']!], ['/data.json', files['data.json']!], ['/icon.svg', files['icon.svg']!], [await modelUrl(), glb]] as const) {
      const br = await get(path, 'gzip, deflate, br'), gz = await get(path, 'gzip'), plain = await get(path), whole = Buffer.from(content)
      assert.deepEqual([br, gz, plain].map((r) => [r.status, r.headers['content-encoding']]), [[200, 'br'], [200, 'gzip'], [200, undefined]], path)
      assert.ok([br, gz, plain].every((r) => plainBody(r).equals(whole)), `${path} arrives byte for byte`)
      assert.ok(br.body.length < whole.length / 2 && gz.body.length < whole.length / 2, `${path}: ${whole.length} bytes became ${br.body.length} and ${gz.body.length}`)
      assert.ok([br, gz, plain].every(vary), `${path}: a cache must keep them apart`)
      // One version of the file, one tag.
      const tag = br.headers.etag
      assert.ok(tag && tag === gz.headers.etag && tag === plain.headers.etag, `${path}: ${tag}`)
      const again = await get(path, 'br', { 'if-none-match': tag })
      assert.deepEqual([again.status, again.body.length], [304, 0], `${path} again`)
      assert.equal((await get(path, 'br', { 'if-none-match': '"old"' })).status, 200, `${path} with another tag`); check.sample()
    }
    for (const path of ['/picture.png', '/font.woff2', '/small.css']) {
      const reply = await get(path, 'gzip, br')
      assert.deepEqual([reply.status, reply.headers['content-encoding']], [200, undefined], `${path} would not get smaller`)
      assert.ok(reply.headers.etag, path); check.sample()
    }
    // Cesium changes only with its package.
    const cesium = await get('/cesium/Cesium.js', 'br, gzip')
    assert.deepEqual([cesium.status, cesium.headers['content-encoding']], [200, 'br'])
    assert.match(cesium.headers['cache-control'] ?? '', /\bmax-age=86400\b/)
    assert.ok(cesium.body.length < 2_500_000, `${cesium.body.length} bytes`)
    assert.ok(plainBody(cesium).equals(readFileSync(join(CESIUM, 'Cesium.js')))); check.sample()
    const worker = readdirSync(join(CESIUM, 'Workers')).find((name) => name.endsWith('.js'))!
    const small = await get(`/cesium/Workers/${worker}`, 'br')
    assert.deepEqual([small.status, /\bmax-age=86400\b/.test(small.headers['cache-control'] ?? '')], [200, true], worker)
    assert.equal((await get('/cesium/Cesium.js', 'br', { 'if-none-match': cesium.headers.etag! })).status, 304); check.sample()
  })

  // Our own files are asked for again each time, so an edit shows at once.
  for (const path of ['/', '/main.js', '/style.css']) { assert.equal((await get(path)).headers['cache-control'], 'no-cache', path); check.sample() }
  for (const [path, type] of [['/', /^text\/html\b/], ['/main.js', /^(text|application)\/javascript\b/], ['/style.css', /^text\/css\b/], ['/picture.png', /^image\/png\b/], ['/data.json', /^application\/json\b/], ['/icon.svg', /^image\/svg\+xml\b/]] as const) {
    assert.match((await get(path)).headers['content-type'] ?? '', type, path); check.sample()
  }
  const before = await get('/main.js', 'br')
  writeFileSync(join(pages, 'main.js'), Buffer.from(script).fill('/', 0, 1)) // the same size
  const edited = await get('/main.js', 'br', { 'if-none-match': before.headers.etag! })
  assert.equal(edited.status, 200, 'an edit of the same size')
  assert.notEqual(edited.headers.etag, before.headers.etag)
  assert.equal(plainBody(edited)[0], '/'.charCodeAt(0)); check.sample()
  // A model is kept for ever, because its address changes with its folder.
  const url = await modelUrl(), kept = (await get(url)).headers['cache-control'] ?? ''
  assert.ok(Number(/\bmax-age=(\d+)/.exec(kept)?.[1]) >= 365 * 86_400 && !/no-cache|no-store|must-revalidate/.test(kept), kept)
  assert.equal((await get(url)).headers['content-type'], 'model/gltf-binary'); check.sample()
  writeFileSync(join(folder, 'model.glb'), tinyGlb(61))
  const restarted = await serveFiles(check, pages, [{ dir: visuals, origin: 'private' }, { dir: join(repositoryRoot, 'visuals'), origin: 'public' }])
  const { aircraft: [changed] } = JSON.parse(plainBody(await askHttp(restarted, '/api/v1/visuals')).toString()) as VisualsReply
  assert.notEqual(`${changed!.baseUrl}model.glb`, url, 'another model, another address'); check.sample()
  // Replies about traffic are never kept, and are compressed too.
  const data = await get('/api/v1/airport', 'gzip, br'), bare = await get('/api/v1/airport')
  assert.ok(data.headers['content-encoding'] && data.body.length < bare.body.length / 2)
  assert.deepEqual([data.headers['cache-control'], bare.headers['cache-control'], bare.headers['content-encoding'], data.headers.etag], ['no-store', 'no-store', undefined, undefined]); check.sample()
})

acceptance('API-6', 'npm start serves the Cesium that is installed', { samples: 1 }, async (check) => {
  const dir = temporaryFolder('api-6-start')
  mkdirSync(join(dir, 'pages')); writeFileSync(join(dir, 'pages', 'index.html'), 'x')
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ airport: 'testfield', history: { enabled: false, dir: join(dir, 'history') } }))
  const clock = createVirtualClock(START), quiet = controlledSource(() => ({ positions: [] }))
  const { url, close } = await start({ root: repositoryRoot, pagesDir: join(dir, 'pages'), sources: [quiet.source], epoch: 'e1', args: [], env: { PORT: '0', CONFIG_PATH: join(dir, 'config.json') }, clock, fetch: createFakeFetch(clock).fetch, log: () => {} })
  check.after(close)
  const reply = await askHttp(Number(new URL(url).port), '/cesium/Cesium.js', { headers: { 'accept-encoding': 'br' } })
  assert.deepEqual([reply.status, reply.headers['content-encoding']], [200, 'br'])
  assert.match(reply.headers['cache-control'] ?? '', /\bmax-age=86400\b/); check.sample()
})

acceptance('API-6', 'a stream over the network is compressed for the client that can read it, and each message comes at once', { samples: 2 }, async (check) => {
  const app = await createTestApp({ sources: [scenarioSource(createScenario('rush', 11, PACK, { startMs: START }))] })
  check.after(() => app.close())
  const watching = app.viewer()        // the first page to open makes the server ask at once, and that must be over
  await app.advance(5 * SEC)
  const { port } = await app.listen()
  let connected = 0
  const onOpen = (): void => { connected++ }
  // Time stands still meanwhile, so both begin with the same snapshot.
  const packed = askHttp(port, '/api/v1/stream', { headers: { 'accept-encoding': 'gzip' }, onOpen }), plain = askHttp(port, '/api/v1/stream', { onOpen })
  await until('both are connected', () => connected === 2)
  const live = await openHttpStream(port, { gzip: true })
  check.after(live.hangUp)
  assert.equal(live.response.headers['content-encoding'], 'gzip')
  await until('the snapshot, packed', () => messagesIn(live.text()).length === 1)
  // A packer that waits for more would keep the last messages back while nothing else happens.
  for (let i = 0; i < 3; i++) {
    await app.advance(2 * SEC)
    await until('the newest message, packed', () => messagesIn(live.text()).at(-1)?.seq === watching.messages.at(-1)!.seq)
  }
  check.sample()
  await app.advance(14 * SEC)
  await app.close()
  const [small, large] = await Promise.all([packed, plain])
  assert.equal(small.headers['content-encoding'], 'gzip')
  assert.equal(plainBody(small).toString(), large.body.toString())
  assert.ok(small.body.length < large.body.length / 3, `${small.body.length} of ${large.body.length} bytes`); check.sample()
})

// ---------------------------------------------------------------- a day

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void
const usedMb = async (): Promise<number> => {
  for (let i = 0; i < 3; i++) { await new Promise((resolve) => setImmediate(resolve)); collect() }
  const { heapUsed, external } = process.memoryUsage() // buffers are in `external`
  return (heapUsed + external) / 2 ** 20
}

// 24 aircraft at any time, each there for 3 minutes and never again: 11,520 in a day. Each sends 4 KB of text no other
// has, 45 MB in a day, so keeping what is gone, in any table, shows.
const HERE = 24, STAYS_MS = 3 * MIN, TEXT_BYTES = 4096
const FILLER = Array.from({ length: 8192 }, (_, i) => ((i * 7919 + 13) % 36).toString(36)).join('')
const visitor = (nth: number, now: number, hereMs: number): PositionReport => {
  const bearing = (nth * 137) % 360, id = nth.toString(16).padStart(6, '0')
  return {
    aircraftId: `icao:${id}`, observedAt: now, ...move(PACK.center, bearing, 15_000 + hereMs / 10), ground: 'air', altBaroFt: PACK.elevationMslFt + 6000, baroRateFpm: 0, groundSpeedKt: 200, trackDeg: bearing, method: 'adsb',
    callsign: `V${id.toUpperCase()}`, registration: `R${id}`, typeCode: 'A320', category: 'A3',
    // A new flat text each time, as from a parsed reply, not a piece of one long text.
    description: Buffer.from(`${id} ${FILLER.slice(nth % 3000, nth % 3000 + TEXT_BYTES - 7)}`).toString('latin1'),
  }
}
const visitors = (now: number): PositionReport[] => Array.from({ length: HERE }, (_, i) => {
  const shifted = now - START + (i * STAYS_MS) / HERE
  return visitor(HERE * Math.floor(shifted / STAYS_MS) + i, now, shifted % STAYS_MS)
})

acceptance('API-6', 'a stream open for a day: the server does not grow, in memory or on disk', { samples: 17_280, timeoutMs: 9 * MIN }, async (check) => {
  const dir = temporaryFolder('api-6-day')
  const app = await createTestApp({
    storage: openStorage(dir),
    // 10 s between polls keeps the test short; the server still looks at every flight each second.
    sources: [controlledSource((now) => ({ positions: visitors(now) }), { id: 'visitors', intervalMs: 10 * SEC, idleIntervalMs: 10 * SEC }).source, routeSource({}).source],
  })
  check.after(() => app.close())
  // Sinks that keep nothing but numbers, so that the test's own memory is not measured.
  let messages = 0, longestMs = 0, lastAt = app.clock.now(), bytes = 0, nextSeq: number | undefined, badSeq = 0
  app.openStream({
    send(text) {
      const seq = Number(/"seq":(\d+)/.exec(text)?.[1])
      if (nextSeq !== undefined && seq !== nextSeq) badSeq++
      nextSeq = seq + 1
      messages++; bytes += text.length
      longestMs = Math.max(longestMs, app.clock.now() - lastAt); lastAt = app.clock.now()
    },
    behindBytes: () => 0, close: () => {},
  })
  const measured: { hour: number; mb: number }[] = []
  let looked = 0
  await app.advance(10 * MIN)
  measured.push({ hour: 0, mb: await usedMb() })
  for (let minute = 10; minute < 24 * 60; minute++) {
    // Someone else opens the page for a moment and picks an aircraft, every minute of the day.
    const leave = app.openStream({ send: () => {}, behindBytes: () => 0, close: () => {} })
    const [picked] = visitors(app.clock.now())
    const { status } = await app.handle({ method: 'GET', target: `/api/v1/flights/${encodeURIComponent(picked!.aircraftId as AircraftId)}`, headers: { host: 'localhost' } })
    if (status === 200) looked++
    await app.advance(30 * SEC); leave(); await app.advance(30 * SEC)
    if ((minute + 1) % 240 === 0) measured.push({ hour: (minute + 1) / 60, mb: await usedMb() })
  }
  check.sample(messages)
  assert.equal(app.clock.now() - START, 24 * HOUR)
  assert.deepEqual([badSeq, looked >= 1300], [0, true], `${badSeq} gaps, ${looked} looks`)
  assert.ok(longestMs <= 5 * SEC, `${longestMs} ms without a message`)
  assert.ok(app.flights().length >= HERE && app.flights().length <= HERE * 1.5, `${app.flights().length} aircraft at the end`)
  assert.ok(bytes > 50 * 2 ** 20, 'the stream had something to say')
  const [first] = measured, seen = measured.map(({ hour, mb }) => `${hour} h: ${mb.toFixed(1)} MB`).join(', ')
  for (const { mb } of measured) assert.ok(mb - first!.mb < 50, `grew by ${(mb - first!.mb).toFixed(1)} MB (${seen})`)
  // History keeps its last 3 hours in memory. After those are full, nothing has a reason to grow.
  const full = measured.find(({ hour }) => hour === 4)!, last = measured.at(-1)!
  assert.ok(last.mb - full.mb < 15, `still growing after 4 h: ${seen}`)
  const stored = readdirSync(dir).map((name) => statSync(join(dir, name)).size)
  assert.ok(stored.length > 0 && stored.length <= 30 && stored.reduce((a, b) => a + b, 0) <= 150 * 2 ** 20, `${stored.length} files`)
})

// ---------------------------------------------------------------- the page, from step 5

acceptance('API-6', 'a first load of each page is at most 3.5 MB, a repeat 0.1 MB: what the page names itself', { step: 5, samples: 2, timeoutMs: 180_000 }, async (check) => {
  const pages = await builtPages(), port = await serveFiles(check, pages)
  for (const page of ['/', '/ground.html', '/models.html']) {
    if (page === '/ground.html' && !existsSync(join(pages, page))) continue // ground.html comes with step 6, and is then measured
    const { first, again, addresses } = await loadPage(port, page)
    assert.ok(addresses.some((path) => path.endsWith('.js')) && first > 1000, `${page} has scripts: ${addresses.join(' ')}`)
    assert.ok(first <= 3.5e6, `${page}: ${first} bytes the first time`)
    assert.ok(again <= 0.1e6, `${page}: ${again} bytes the second time`)
    check.sample()
  }
})
