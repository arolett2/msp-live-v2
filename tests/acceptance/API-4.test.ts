// API-4: "Path tricks, links out of the folder, wrong Host, cross-site POST, wrong method, oversized input, dev addresses.
// All refused; no path, secret or provider address in any reply or log." SPEC.md section 8, "Safety"; C-26 and C-27.
// Ports from the old scripts/server-test.mjs: a malformed address is 400 and the server stays up; nothing outside the
// public folder is served; a missing file is 404.
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DevClockReply, FlightsReply, MapSetup, SourcesReply, VisualsReply } from '@msp-live/model'
import { LIMITS, createApi, createMemoryStorage, pageHeaders } from '@msp-live/server'
import type { ApiOptions, Storage } from '@msp-live/server'
import simulator from '../../sources/simulator/index.ts'
import { acceptance, controlledSource, createFakeFetch, createTestApp, repositoryRoot, routeSource, temporaryFolder, testPack } from '../harness/index.ts'
import type { Check, TestApp, TestAppOptions } from '../harness/index.ts'
import { STATUS_OF, addMap, addModel, askHttp, askRaw, rawGet, refusedWith } from '../fixtures/api.ts'
import { MIN, SEC, START, feed, parkedReport } from '../fixtures/resolving.ts'

const PACK = testPack('testfield')
const open = async (check: Check, options: TestAppOptions): Promise<TestApp> => {
  const app = await createTestApp(options)
  check.after(() => app.close())
  return app
}
const plane = () => feed((now) => [parkedReport('icao:a00100', now, PACK, { callsign: 'TST100' })])

const OUTSIDE = 'WHAT LIES OUTSIDE', INSIDE = '<!doctype html><title>inside</title>'
// <root>/pages is what may be served; everything else in <root> may not.
function pagesWithTraps(): { root: string; pages: string } {
  const root = temporaryFolder('api-4'), pages = join(root, 'pages')
  mkdirSync(join(pages, 'js'), { recursive: true }); mkdirSync(join(root, 'pages-secret')); mkdirSync(join(root, 'outside'))
  writeFileSync(join(pages, 'index.html'), INSIDE)
  writeFileSync(join(pages, 'js', 'main.js'), 'export {}')
  for (const path of ['secret.txt', 'pages-secret/secret.txt', 'outside/secret.txt', 'outside/index.html']) writeFileSync(join(root, path), OUTSIDE)
  symlinkSync(join(root, 'secret.txt'), join(pages, 'link.txt'))
  symlinkSync('../secret.txt', join(pages, 'relative-link.txt'))
  symlinkSync(join(root, 'outside'), join(pages, 'linked'))
  symlinkSync(join(root, 'pages-secret'), join(pages, 'sibling')) // its name begins as that of the folder does
  symlinkSync(join(pages, 'linked', 'secret.txt'), join(pages, 'link-to-link.txt'))
  symlinkSync(join(pages, 'index.html'), join(pages, 'home.html')) // stays inside: allowed
  return { root, pages }
}

acceptance('API-4', 'no trick with the address leads out of the public folder', { samples: 90, timeoutMs: 60_000 }, async (check) => {
  const { root, pages } = pagesWithTraps(), models = join(root, 'visuals')
  const model = addModel(models), name = basename(root)
  addMap(models, 'plain')              // the airport's own, or the server would not start
  writeFileSync(join(models, 'aircraft', 'secret.txt'), OUTSIDE)
  symlinkSync(join(root, 'secret.txt'), join(model, 'link.glb'))
  const app = await open(check, { pagesDir: pages, sources: [plane().source], visuals: [{ dir: models, origin: 'public' }] }), { port } = await app.listen()
  const { baseUrl } = (await app.get<VisualsReply>('/api/v1/visuals')).body.aircraft[0]!
  const alive = async (): Promise<void> => {
    const page = await askHttp(port, '/')
    assert.deepEqual([page.status, page.body.toString()], [200, INSIDE], 'the page is still served')
  }
  await alive()
  for (const path of ['/index.html', '/js/main.js', '/home.html', '/index.html?v=1', `${baseUrl}model.glb`]) { assert.equal((await askHttp(port, path)).status, 200, path); check.sample() }

  const climbs = ['..', '%2e%2e', '%2E%2e', '.%2e', '%2e.', '..%2f..', '%252e%252e', '..;', '....', '.%00.', '..%5c..', '..\\..', '%c0%ae%c0%ae', '%uff0e%uff0e']
  const tricks = [
    ...climbs.flatMap((up) => [`/${up}/secret.txt`, `/js/${up}/${up}/secret.txt`, `/${up}%2fsecret.txt`, `/${up}/pages-secret/secret.txt`]),
    '/..\\secret.txt', '/..%5csecret.txt', '/./../secret.txt', '//../secret.txt', '/js/..//../secret.txt', '/../pages-secret/secret.txt', `/../../${name}/secret.txt`, '../secret.txt', 'secret.txt',
    join(root, 'secret.txt'), `/${join(root, 'secret.txt')}`, `/${encodeURIComponent(join(root, 'secret.txt'))}`, `file://${join(root, 'secret.txt')}`, '/etc/hosts', '//etc/hosts',
    '/link.txt', '/relative-link.txt', '/link-to-link.txt', '/linked/secret.txt', '/linked/index.html', '/linked', '/linked/', '/sibling/secret.txt', '/js/../link.txt', '/link%2etxt',
    '/index.html%00.txt', '/%00', '/js/main.js%00', '/secret.txt%00.html', '/js', '/js/', '/js/main.js/', '/index.html/../../secret.txt',
    '/cesium/../secret.txt', '/cesium/%2e%2e/secret.txt', '/cesium/..%2f..%2fsecret.txt',
    `${baseUrl}link.glb`, `${baseUrl}../../secret.txt`, `${baseUrl}..%2f..%2fsecret.txt`, `${baseUrl}%2e%2e/%2e%2e/secret.txt`, `${baseUrl}../../../../secret.txt`, `${baseUrl}`, `${baseUrl}%2e`,
    baseUrl.replace(/[^/]+\/$/, 'another-hash/model.glb'), '/visuals/public/aircraft/secret.txt', '/visuals/public/secret.txt', '/visuals/', '/visuals/public/../../secret.txt',
    '/api/v1/../../secret.txt', '/api/v1/flights/..%2f..%2f..%2fsecret.txt',
  ]
  for (const target of tricks) {
    // Straight to the handler, and through Node's own reading of the request.
    const direct = await app.handle({ method: 'GET', target, headers: { host: 'localhost' } })
    const over = await askRaw(port, rawGet(target))
    for (const [how, status, text] of [['direct', direct.status, Buffer.from(direct.body ?? '').toString('latin1')], ['socket', over?.status, over?.text ?? '']] as const) {
      assert.ok(status === undefined ? how === 'socket' : status >= 400 && status < 500, `${how} ${target}: ${status}`)
      assert.ok(!text.includes(OUTSIDE) && !text.includes('localhost\n'), `${how} ${target} gives what lies outside`)
      // A refusal may repeat the address it was given; anything more it would have to know.
      assert.ok(target.includes(name) || !text.includes(repositoryRoot), `${how} ${target} names a folder`)
    }
    assert.ok(!direct.stream); check.sample()
  }
  // Encoding that is not UTF-8, or not encoding at all, and NUL: refused as such, not merely not found.
  for (const target of ['/%E0%A4%A', '/%', '/%zz', '/%00', '/index.html%00.png', '/api/v1/flights/%ff', '/api/v1/flights/icao%3Aa00100%00']) {
    const reply = await app.get(target)
    assert.equal(refusedWith(reply.status, reply.body, target), 'bad-request', target); check.sample()
  }
  const missing = await app.get('/models/nope.glb')
  assert.equal(refusedWith(missing.status, missing.body, 'a missing file'), 'not-found'); check.sample()
  await alive()

  // Where the folder is reached through a link itself, as /tmp is on a Mac, its files are still inside.
  symlinkSync(pages, join(root, 'way-in'))
  const linked = await open(check, { pagesDir: join(root, 'way-in') })
  assert.deepEqual([(await linked.get('/')).status, (await linked.get('/js/main.js')).status], [200, 200])
  assert.ok([403, 404].includes((await linked.get('/link.txt')).status), 'and what leads out is not'); check.sample()
})

acceptance('API-4', 'only this computer and the names on the list may be the Host', { samples: 49 }, async (check) => {
  const { pages } = pagesWithTraps()
  const app = await open(check, { pagesDir: pages, sources: [plane().source], devMode: true, settings: { server: { allowedHosts: ['tower.example', 'panel.local'] } } })
  const plain = await open(check, { pagesDir: pages })
  const targets = ['/', '/js/main.js', '/api/v1/flights', '/api/v1/stream', '/api/v1/airport']
  const ask = (to: TestApp, target: string, host: string | undefined) => to.handle({ method: 'GET', target, headers: { host } })
  for (const host of ['localhost', 'localhost:5500', '127.0.0.1', '127.0.0.1:80', '[::1]', '[::1]:5500', 'LocalHost:5500', 'tower.example', 'tower.example:5500', 'Tower.Example', 'panel.local:1']) {
    for (const target of targets) assert.equal((await ask(app, target, host)).status, 200, `${host} ${target}`)
    check.sample()
  }
  const strangers = ['evil.example', 'evil.example:5500', 'localhost.evil.example', '127.0.0.1.evil.example', 'evil-localhost', 'xlocalhost', 'tower.example.evil.example', 'eviltower.example', 'sub.tower.example',
    'evil.example#localhost', 'evil.example/localhost', 'localhost@evil.example', 'evil.example?localhost', 'localhost,evil.example', 'localhost evil.example', '127.0.0.2', '10.0.0.1', '0.0.0.0', '[::2]', '[::1].evil.example', 'null', '*', '', ' ', undefined]
  for (const host of strangers) {
    for (const target of [...targets, '/api/v1/nothing', '/nothing']) {
      const reply = await ask(app, target, host), what = `Host ${host}, ${target}`
      assert.equal(reply.status, 403, what)
      assert.equal(refusedWith(reply.status, JSON.parse(String(reply.body)), what), 'forbidden', what)
      assert.ok(!reply.stream, what)
    }
    const post = await app.post('/api/v1/dev/clock', { advanceMs: 1000 }, { host, origin: `http://${host}` })
    assert.equal(post.status, 403, `a page of ${host} posts to itself`); check.sample()
  }
  assert.equal(app.clock.now(), START, 'nothing moved')
  for (const host of ['tower.example', 'panel.local']) { assert.equal((await ask(plain, '/api/v1/flights', host)).status, 403, 'nobody is on the list by default'); check.sample() }

  // Over a socket: none, two, and the one that a browser tricked by its name server would send.
  const { port } = await app.listen()
  for (const headers of ['', 'Host: evil.example\r\n', 'Host: evil.example\r\nHost: localhost\r\n', 'Host: evil.example\r\nX-Forwarded-Host: localhost\r\n', 'Host: evil.example\r\nForwarded: host=localhost\r\n']) {
    const reply = await askRaw(port, rawGet('/api/v1/flights', headers))
    assert.ok(reply && [400, 403].includes(reply.status) && !reply.text.includes('a00100'), `${JSON.stringify(headers)}: ${reply?.status}`); check.sample()
  }
  assert.equal((await askRaw(port, rawGet('/api/v1/flights')))?.status, 200); check.sample()
  // And no page of another site is told that it may read the answer.
  for (const target of targets) {
    const reply = await app.handle({ method: 'GET', target, headers: { host: 'localhost', origin: 'https://evil.example' } })
    assert.ok(!Object.keys(reply.headers).some((header) => /^access-control-/i.test(header)), target); check.sample()
  }
})

const ADDRESSES = ['airport', 'airport/info', 'flights', 'flights/icao%3Aa00100', 'stream', 'history/index', `history?from=${START}&to=${START + 1}`, 'history/flights', 'visuals', 'sources'].map((path) => `/api/v1/${path}`)
const DEV = { scenario: { scenario: 'arrival' }, outage: { failing: true }, clock: { advanceMs: 60_000 } }

acceptance('API-4', 'reading only: every other method is refused', { samples: 70 }, async (check) => {
  const { pages } = pagesWithTraps()
  const app = await open(check, { pagesDir: pages, sources: [plane().source] })
  for (const target of [...ADDRESSES, '/', '/js/main.js']) {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const reply = await app.handle({ method, target, headers: { host: 'localhost', origin: 'http://localhost' }, body: '{}' }), what = `${method} ${target}`
      assert.equal(reply.status, 405, what)
      assert.equal(refusedWith(reply.status, JSON.parse(String(reply.body)), what), 'method', what)
      assert.ok(!reply.stream); check.sample()
    }
  }
  const { port } = await app.listen()
  for (const target of [...ADDRESSES, '/']) {
    const head = await askHttp(port, target, { method: 'HEAD' }), get = target.endsWith('stream') ? undefined : await askHttp(port, target)
    assert.deepEqual([head.status, head.body.length], [200, 0], `HEAD ${target}`)
    if (get) assert.deepEqual([head.headers['content-type'], head.headers['cache-control']], [get.headers['content-type'], get.headers['cache-control']], target)
    check.sample()
  }
})

acceptance('API-4', 'the development addresses exist in development mode only, and change nothing for a stranger', { samples: 48 }, async (check) => {
  const { source } = plane(), normal = await open(check, { sources: [source] })
  const nothing = await normal.post('/api/v1/dev/nothing', {})
  assert.equal(nothing.status, 404)
  for (const [path, body] of Object.entries(DEV)) {
    for (const reply of [await normal.post(`/api/v1/dev/${path}`, body), await normal.post(`/api/v1/dev/${path}`, 'not json'), await normal.get(`/api/v1/dev/${path}`), await normal.post(`/api/v1/dev/${path}`, body, { origin: 'https://evil.example' })]) {
      assert.equal(refusedWith(reply.status, reply.body, path), 'not-found', path); check.sample()
    }
  }
  assert.equal(normal.clock.now(), START)
  // Made-up traffic alone is not development mode: `npm start -- --simulate rush` has none of them either.
  const playing = await open(check, { sources: [simulator], settings: { sources: { simulator: { enabled: true, scenario: 'departure' } } } })
  for (const [path, body] of Object.entries(DEV)) {
    const reply = await playing.post(`/api/v1/dev/${path}`, body)
    assert.equal(refusedWith(reply.status, reply.body, `${path}, simulated`), 'not-found', path); check.sample()
  }

  const settings = { sources: { simulator: { enabled: true, scenario: 'departure' } } }
  const dev = await open(check, { sources: [simulator], devMode: true, settings })
  dev.viewer()                         // or the source would be asked only every 10 s
  await dev.advance(2 * SEC)
  const state = async (): Promise<unknown[]> => {
    const { serverNow, epoch, scenario, sources, flights } = (await dev.get<FlightsReply>('/api/v1/flights')).body
    return [serverNow, epoch, scenario, sources[0]!.state, flights.map((f) => f.aircraftId)]
  }
  const before = await state()
  const own = 'http://localhost:5500', host = 'localhost:5500'
  const foreign: Record<string, string | undefined>[] = [
    { host, origin: 'https://evil.example' }, { host, origin: 'http://evil.example:5500' }, { host, origin: 'null' }, { host, origin: undefined }, { host, origin: '' },
    { host, origin: 'http://localhost' }, { host, origin: 'http://localhost:5501' }, { host, origin: 'http://127.0.0.1:5500' }, { host, origin: 'https://localhost:5500' }, { host, origin: 'http://localhost:5500.evil.example' },
    { host, origin: undefined, referer: `${own}/` }, { host, origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
  ]
  for (const headers of foreign) {
    for (const [path, body] of Object.entries(DEV)) {
      const reply = await dev.post(`/api/v1/dev/${path}`, body, headers), what = `${path} ${JSON.stringify(headers)}`
      assert.equal(refusedWith(reply.status, reply.body, what), 'forbidden', what); check.sample()
    }
  }
  // The old app changed its state with GET.
  for (const path of ['outage?failing=true', 'scenario?scenario=arrival', 'clock?advanceMs=5000', 'outage', 'scenario', 'clock']) {
    const reply = await dev.get(`/api/v1/dev/${path}`, { host, origin: own })
    assert.equal(refusedWith(reply.status, reply.body, `GET ${path}`), 'method', path); check.sample()
  }
  await dev.clock.settle()
  assert.deepEqual(await state(), before, 'nothing has changed')

  // The page's own requests work, or the refusals above would prove nothing.
  assert.equal((await dev.post<DevClockReply>('/api/v1/dev/clock', { advanceMs: 1000 }, { host, origin: own })).body.serverNow, START + 3 * SEC); check.sample()
  assert.equal((await dev.post('/api/v1/dev/outage', { failing: true }, { host: '127.0.0.1:5500', origin: 'http://127.0.0.1:5500' })).status, 200)
  await dev.advance(5 * SEC)
  assert.equal((await dev.get<SourcesReply>('/api/v1/sources')).body.sources[0]!.state, 'failing'); check.sample()
  assert.equal((await dev.post('/api/v1/dev/outage', { failing: false }, { host: '[::1]:5500', origin: 'http://[::1]:5500' })).status, 200)
  const { epoch } = (await dev.get<FlightsReply>('/api/v1/flights')).body
  assert.equal((await dev.post('/api/v1/dev/scenario', DEV.scenario, { host, origin: own })).status, 200)
  const after = (await dev.get<FlightsReply>('/api/v1/flights')).body
  assert.equal(after.scenario, 'arrival'); assert.notEqual(after.epoch, epoch); check.sample()

  // With live-shaped traffic there is no scenario to change, but the clock and the outage are there.
  const live = await open(check, { sources: [source], devMode: true })
  assert.deepEqual([(await live.post('/api/v1/dev/scenario', DEV.scenario)).status, (await live.post('/api/v1/dev/clock', { advanceMs: 1 })).status, (await live.post('/api/v1/dev/outage', { failing: false })).status], [404, 200, 200]); check.sample()
})

acceptance('API-4', 'an address over 2 KB, headers over 8 KB and a body over 4 KB are refused, and what fits is taken', { samples: 17 }, async (check) => {
  assert.deepEqual(LIMITS, { targetBytes: 2048, headerBytes: 8192, bodyBytes: 4096 }); check.sample()
  const { pages } = pagesWithTraps()
  const app = await open(check, { sources: [plane().source], devMode: true, pagesDir: pages }), { port } = await app.listen()
  const own = { host: `localhost:${port}`, origin: `http://localhost:${port}`, 'content-type': 'application/json' }
  const long = (start: string, bytes: number): string => start + 'a'.repeat(bytes - start.length)
  assert.equal((await app.get(long('/index.html?x=', 2048))).status, 200, '2,048 bytes'); check.sample()
  assert.equal((await askHttp(port, long('/index.html?x=', 2048))).status, 200, '2,048 bytes over a socket'); check.sample()
  for (const start of ['/index.html?x=', '/', '/api/v1/flights/icao:', '/api/v1/flights?']) {
    const reply = await app.get(long(start, 2049))
    assert.equal(refusedWith(reply.status, reply.body, start), 'too-large', `${start} with 2,049 bytes`); check.sample()
  }
  // `huge`: far over the limit. A server may then hang up while the client is still sending, and the reply gets lost.
  const refused = async (what: string, reply: { status: number; text: string } | undefined, huge = false): Promise<void> => {
    assert.ok(reply ? STATUS_OF['too-large'].includes(reply.status) : huge, `${what}: ${reply?.status}`)
    assert.ok(!reply?.text.includes('a00100') && !reply?.text.includes(INSIDE), what)
    assert.equal((await askHttp(port, '/')).status, 200, `the server is up after ${what}`); check.sample()
  }
  await refused('2,049 bytes of address over a socket', await askRaw(port, rawGet(long('/?x=', 2049))))
  await refused('64 KB of address', await askRaw(port, rawGet(long('/?x=', 65_536))), true)
  assert.equal((await askRaw(port, rawGet('/', `Host: localhost\r\nX-Long: ${'a'.repeat(8000)}\r\n`)))?.status, 200, 'headers under 8 KB'); check.sample()
  await refused('one long header', await askRaw(port, rawGet('/', `Host: localhost\r\nX-Long: ${'a'.repeat(8192)}\r\n`)))
  await refused('many short headers', await askRaw(port, rawGet('/', `Host: localhost\r\n${Array.from({ length: 700 }, (_, i) => `X-${i}: aaaaaa\r\n`).join('')}`)))
  await refused('200 KB of headers', await askRaw(port, rawGet('/', `Host: localhost\r\nX-Long: ${'a'.repeat(200_000)}\r\n`)), true)

  const body = (bytes: number): string => '{"advanceMs":1000}'.padEnd(bytes, ' ')
  assert.equal((await askHttp(port, '/api/v1/dev/clock', { method: 'POST', headers: own, body: body(4096) })).status, 200, '4,096 bytes of body')
  assert.equal(app.clock.now(), START + SEC); check.sample()
  const over = await askHttp(port, '/api/v1/dev/clock', { method: 'POST', headers: own, body: body(4097) })
  assert.equal(refusedWith(over.status, JSON.parse(over.body.toString()), '4,097 bytes of body'), 'too-large'); check.sample()
  const chunk = `${(4000).toString(16)}\r\n${body(4000)}\r\n`
  await refused('a body that does not say how long it is', await askRaw(port, `POST /api/v1/dev/clock HTTP/1.1\r\nHost: ${own.host}\r\nOrigin: ${own.origin}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n${chunk}${chunk}0\r\n\r\n`))
  assert.equal(app.clock.now(), START + SEC, 'what was refused did nothing'); check.sample()
})

// Everything here is invented, and each word stands for one kind of thing that must stay inside.
const HIDDEN = {
  provider: 'feeds.provider-one.example', query: 'station=77', routes: 'routes.provider-two.example', secret: 'sk-invented-5f0c', header: 'X-Provider-Key', theirWords: 'QUOTA EXCEEDED FOR ACCOUNT 4411',
  ourWords: 'cannot read property of the plugin', disk: '/srv/invented/history-folder',
}
acceptance('API-4', 'no reply and no log line says where data comes from, where files are, or a secret', { samples: 60, timeoutMs: 60_000 }, async (check) => {
  const dir = temporaryFolder('api-4-leaks'), { root, pages } = pagesWithTraps()
  addModel(dir)
  mkdirSync(join(dir, 'aircraft', 'broken'), { recursive: true }); writeFileSync(join(dir, 'aircraft', 'broken', 'model.json'), '{ "modelVersion": 1, ')
  mkdirSync(join(dir, 'aircraft', 'no-file'), { recursive: true }); writeFileSync(join(dir, 'aircraft', 'no-file', 'model.json'), JSON.stringify({ modelVersion: 1, kind: 'aircraft', id: 'no-file', name: 'x', file: 'gone.glb', draws: [{ type: 'A320', fit: 'exact' }], credit: 'x', licence: 'MIT' }))
  const url = `https://${HIDDEN.provider}/v1/planes?${HIDDEN.query}`
  // A plugin that is careless in every way it can be.
  const careless = controlledSource(() => ({}), {
    id: 'careless', provides: ['positions'], intervalMs: 2 * SEC, limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 3000 },
    config: { address: { type: 'url', required: true }, key: { type: 'secret', env: 'CARELESS_KEY' } },
  }).source
  let poll = 0
  careless.poll = async ({ fetch, config, log, now }) => {
    poll++
    log(`asking ${String(config['address'])} with ${String(config['key'])}`)
    const reply = await fetch(String(config['address']), { headers: { [HIDDEN.header]: String(config['key']) } })
    if (poll % 4 === 1) throw new Error(`${HIDDEN.ourWords}: ${String(config['address'])} said ${await reply.text()} to ${String(config['key'])}`)
    if (poll % 4 === 2) return JSON.parse(await reply.text()) as object
    if (poll % 4 === 3) throw Object.assign(new Error(`ENOENT: no such file, open '${HIDDEN.disk}/x'`), { code: 'ENOENT', path: HIDDEN.disk })
    return { positions: [parkedReport('icao:a00100', now(), PACK, { callsign: 'TST100' })], rejected: { count: 1, sample: `row from ${String(config['address'])} for ${String(config['key'])}` } }
  }
  const memory = createMemoryStorage()
  let diskFull = false
  const storage: Storage = { ...memory, write(name, data) { if (diskFull) throw Object.assign(new Error(`ENOSPC: no space left on device, write '${HIDDEN.disk}/${name}'`), { code: 'ENOSPC', path: `${HIDDEN.disk}/${name}` }); memory.write(name, data) } }
  const app = await open(check, {
    sources: [careless, routeSource({}, { url: `https://${HIDDEN.routes}/ask` }).source], env: { CARELESS_KEY: HIDDEN.secret }, storage, pagesDir: pages, devMode: true, visuals: [{ dir, origin: 'private' }, { dir: join(repositoryRoot, 'visuals'), origin: 'public' }],
    settings: { sources: { careless: { address: url } }, history: { dir: HIDDEN.disk } },
    fetch: (clock) => {
      const web = createFakeFetch(clock)
      const words = { body: `${HIDDEN.theirWords} at ${url}`, headers: { 'retry-after': '1', server: HIDDEN.provider } }
      web.on(/./, (_, nth) => nth % 5 === 0 ? { fails: 'network' } : { ...words, status: [200, 429, 500, 200][nth % 5 - 1]! })
      return web
    },
  })
  const viewer = app.viewer(), said: [string, string][] = []
  // The words of a provider or a plugin may be in the log, where they help to find a fault. In a reply they may not
  // (SPEC.md section 8). An address, a secret or a path inside them may be in neither.
  const nowhere = [HIDDEN.provider, HIDDEN.query, HIDDEN.routes, HIDDEN.secret, HIDDEN.disk, root, dir, repositoryRoot]
  const notInReplies = [...nowhere, HIDDEN.header, HIDDEN.theirWords, HIDDEN.ourWords]
  const listen = async (when: string): Promise<void> => {
    const targets = [...ADDRESSES.filter((a) => !a.endsWith('stream')), '/', '/nothing.html', '/link.txt', '/%', '/api/v1/nothing', '/api/v1/flights/icao:ffffff', '/api/v1/history?from=1']
    for (const target of targets) {
      const { status, headers, body } = await app.get(target)
      said.push([`${when}: ${target}`, JSON.stringify([status, headers, body])])
    }
    for (const [path, body] of [['outage', { source: 'careless', failing: 'x' }], ['scenario', DEV.scenario], ['clock', 'not json']] as const) said.push([`${when}: ${path}`, JSON.stringify(await app.post(`/api/v1/dev/${path}`, body))])
  }
  const states = new Set<string>()
  for (let round = 0; round < 240; round++) {
    await app.advance(SEC)
    const { state, lastError } = (await app.get<SourcesReply>('/api/v1/sources')).body.sources.find((s) => s.id === 'careless')!
    if (states.has(`${state} ${lastError}`)) continue
    states.add(`${state} ${lastError}`)
    await listen(`after ${round} s (${state}, ${lastError})`)
  }
  assert.ok(states.size >= 3, `the source failed in several ways: ${[...states].join('; ')}`)
  diskFull = true
  await app.advance(2 * MIN + 5 * SEC)
  await listen('with a full disk')
  said.push(['the stream', JSON.stringify(viewer.messages)])
  assert.ok(app.log.length > 0, 'something was logged')
  assert.ok(viewer.messages.some((m) => JSON.stringify(m).includes('a00100')), 'and data came through')
  const looked = (list: [string, string][], words: string[]): [string, string, string[]][] => list.map(([where, text]) => [where, text, words])
  for (const [where, text, words] of [...looked(said, notInReplies), ...looked(app.log.map((line, i) => [`log line ${i}`, line]), nowhere)]) {
    // Without case and with JSON's own escapes undone, so that a disguise does not count as removal.
    const plain = text.replaceAll('\\/', '/').toLowerCase()
    for (const word of words) assert.ok(!plain.includes(word.toLowerCase()), `${where} has "${word}": ${text.slice(Math.max(0, plain.indexOf(word.toLowerCase()) - 80), plain.indexOf(word.toLowerCase()) + 80)}`)
    check.sample()
  }
  const { problems } = (await app.get<VisualsReply>('/api/v1/visuals')).body
  assert.deepEqual([...new Set(problems.map((p) => p.id))].sort(), ['broken', 'no-file'], 'the problems are told all the same'); check.sample()
})

acceptance('API-4', 'a fault in the server is told as one plain sentence', { samples: 3 }, async (check) => {
  const fault = (): never => { throw new Error(`${HIDDEN.ourWords} in ${HIDDEN.disk} for ${HIDDEN.provider}`) }
  // Every part breaks when it is touched, however it is used.
  const broken = new Proxy({}, { get: (_, key) => typeof key === 'symbol' || key === 'then' ? undefined : fault }) as never
  const map: MapSetup = { mapVersion: 1, kind: 'map', id: 'none', name: 'None', tiles: [], drawnSurface: 'always', credit: 'x', use: 'open' }
  const config = { airport: 'testfield', server: { port: 0, bind: '127.0.0.1', allowedHosts: [] }, sources: {}, priority: {}, history: { enabled: false, dir: 'x', maxMb: 1, recordWhenIdle: true } }
  const options: ApiOptions = { config, pack: PACK, clock: { now: () => START, setTimer: () => () => {} }, envelope: () => ({ apiVersion: 1, airport: PACK.id, mode: 'live', serverNow: START }), epoch: 'e1', live: broken, hub: broken, claims: broken, routes: broken, history: broken, visuals: fault, map }
  const handle = createApi(options)
  for (const target of ['/api/v1/flights', '/api/v1/airport/info', '/api/v1/visuals']) {
    const reply = await handle({ method: 'GET', target, headers: { host: 'localhost' } })
    const text = String(reply.body)
    assert.equal(refusedWith(reply.status, JSON.parse(text), target), 'internal')
    for (const word of Object.values(HIDDEN)) assert.ok(!text.includes(word), `${target}: ${text}`)
    check.sample()
  }
})

acceptance('API-4', 'a fault in the server while it handles traffic is logged without a folder', { samples: 1 }, async (check) => {
  const app = await open(check, { sources: [plane().source] })
  let broken = false
  check.after(app.openStream({
    // The first page to open makes the server ask at once, so the first change it sends comes from handling an answer.
    send() { if (broken) { broken = false; throw new Error(`${HIDDEN.ourWords}, open '${HIDDEN.disk}/x'`) } },
    behindBytes: () => 0, close: () => {},
  }))
  broken = true
  await app.advance(2 * SEC)
  assert.ok(!broken && app.log.length > 0, 'the fault happened, and was logged')
  for (const line of app.log) for (const word of [HIDDEN.disk, repositoryRoot]) assert.ok(!line.includes(word), `the log names a folder: ${line.slice(0, 300)}`)
  check.sample()
})

acceptance('API-4', 'the page policy lets the page reach this server and its map, and nothing else', { samples: 6 }, async (check) => {
  const policy = (header: string | undefined): Record<string, string[]> => {
    assert.ok(header, 'there is a policy')
    return Object.fromEntries(header.split(';').map((part) => part.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...rest]) => [name!.toLowerCase(), rest.sort()]))
  }
  // docs/ARCHITECTURE-viewer.md, section 15.
  const expected = (...tiles: string[]): Record<string, string[]> => ({
    'default-src': ["'self'"], 'script-src': ["'self'", "'wasm-unsafe-eval'"], 'worker-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...tiles].sort(), 'connect-src': ["'self'", ...tiles].sort(), 'object-src': ["'none'"], 'base-uri': ["'none'"], 'frame-ancestors': ["'none'"],
  })
  const lower = (headers: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]))
  const dir = temporaryFolder('api-4-maps'), { pages } = pagesWithTraps()
  addMap(dir, 'two-hosts', { tiles: [{ url: 'https://tiles.example/a/{z}/{x}/{y}?style=1', maxZoom: 12 }, { url: 'https://tiles.example/b/{z}/{x}/{y}', maxZoom: 16 }, { url: 'https://more.example:8443/{z}/{x}/{y}', maxZoom: 19 }] })
  const visuals = [{ dir: join(repositoryRoot, 'visuals'), origin: 'public' as const }, { dir, origin: 'private' as const }]
  for (const [map, tiles] of [[undefined, []], ['usgs', ['https://basemap.nationalmap.gov']], ['minnesota-2025', ['https://basemap.nationalmap.gov', 'https://imageserver.gisdata.mn.gov']], ['two-hosts', ['https://tiles.example', 'https://more.example:8443']]] as const) {
    const app = await open(check, { pagesDir: pages, visuals, settings: map === undefined ? {} : { map } })
    for (const target of ['/', '/index.html']) assert.deepEqual(policy(lower((await app.get(target)).headers)['content-security-policy']), expected(...tiles), `${map} ${target}`)
    check.sample()
  }
  const setup: MapSetup = { mapVersion: 1, kind: 'map', id: 'x', name: 'x', tiles: [{ url: 'http://localhost:9000/{z}/{x}/{y}.png', maxZoom: 3 }], drawnSurface: 'never', credit: 'x', use: 'open' }
  assert.deepEqual(policy(lower(pageHeaders(setup))['content-security-policy']), expected('http://localhost:9000')); check.sample()
  // Chosen by a page of another site or not: the tiles of a map that is not in use are not allowed.
  const plain = await open(check, { pagesDir: pages, visuals })
  assert.ok(!JSON.stringify((await plain.get('/')).headers).includes('example')); check.sample()
})
