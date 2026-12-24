// What the acceptance tests of step 4 leave out: the sides of the API that only its own code knows.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { after, test } from 'node:test'
import type { AirportReply, DevClockReply, FlightsReply, VisualsReply } from '@msp-live/model'
import { createApi, pageHeaders } from '@msp-live/server'
import type { ApiOptions } from '@msp-live/server'
import simulator from '../../../sources/simulator/index.ts'
import { addMap, addModel } from '../../../tests/fixtures/api.ts'
import { controlledSource, report } from '../../../tests/harness/sources.ts'
import { createTestApp } from '../../../tests/harness/test-app.ts'
import type { TestAppOptions } from '../../../tests/harness/test-app.ts'

const folders: string[] = []
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }) })
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'msp-api-')); folders.push(dir); return dir }
const plane = () => controlledSource((now) => ({ positions: [report({ aircraftId: 'icao:a00001', observedAt: now, callsign: 'TST1' })] }), { intervalMs: 1000 }).source
const simulated = (scenario: string): TestAppOptions => ({ sources: [simulator], devMode: true, settings: { sources: { simulator: { enabled: true, scenario } } } })

test('the clock of the server is moved by one request at a time, held, and let go', async () => {
  const app = await createTestApp({ sources: [plane()], devMode: true }), start = app.clock.now()
  const move = (body: object) => app.post<DevClockReply>('/api/v1/dev/clock', body)
  const replies = await Promise.all([move({ advanceMs: 1000 }), move({ advanceMs: 500 }), move({ advanceMs: 250 })])
  assert.deepEqual(replies.map(({ status, body }) => [status, body.serverNow - start]), [[200, 1000], [200, 1500], [200, 1750]])
  const held = async () => (await app.get<FlightsReply>('/api/v1/flights')).body.clockHeld
  assert.equal(await held(), undefined)
  await move({ advanceMs: 0, hold: true })
  assert.equal(await held(), true)
  const viewer = app.viewer()
  await move({ advanceMs: 1000 })      // says nothing of holding: as it was
  assert.equal(viewer.picture()?.clockHeld, true)
  await move({ advanceMs: 0, hold: false })
  assert.equal(await held(), undefined)
  assert.equal((await move({ advanceMs: 25 * 3_600_000 })).status, 400, 'over a day')
  await app.close()
})

test('another scenario: streams from both ways in go on, ended ones stay ended, and close ends each once', async () => {
  const app = await createTestApp(simulated('thin')), viewer = app.viewer(), gone = app.viewer()
  const reply = await app.handle({ method: 'GET', target: '/api/v1/stream', headers: { host: 'localhost' } })
  const sent: string[] = []
  let closed = 0
  class Sink { // as an object whose methods use each other
    send(text: string): void { this.keep(text) }
    keep(text: string): void { sent.push(text) }
    behindBytes(): number { return 0 }
    close(): void { closed++ }
  }
  reply.stream!(new Sink())
  gone.close()
  const before = gone.messages.length
  for (const [i, scenario] of ['arrival', 'departure'].entries()) {
    const count = sent.length
    assert.equal((await app.post('/api/v1/dev/scenario', { scenario })).status, 200)
    assert.match(sent[count]!, new RegExp(`id: e1-${i + 1}\\.0\\n.*"type":"snapshot".*"scenario":"${scenario}"`))
  }
  await app.advance(3000)
  assert.deepEqual([viewer.picture()?.epoch, viewer.picture()?.flights.size, gone.messages.length], ['e1-2', 1, before])
  await app.close()
  assert.deepEqual([closed, viewer.closed, gone.closed, app.clock.pendingTimers()], [1, true, false, 0])
})

test('a client that fell behind is not brought back by another scenario', async () => {
  const app = await createTestApp(simulated('thin')), slow = app.viewer()
  slow.behind(3 * 2 ** 20)
  await app.advance(1000)
  assert.equal(slow.closed, true)
  slow.behind(0)
  const count = slow.messages.length
  await app.post('/api/v1/dev/scenario', { scenario: 'arrival' })
  assert.equal(slow.messages.length, count)
  await app.close()
})

test('development mode sees a model and a map change, and keeps the map while its file is broken', async () => {
  const dir = folder()
  addMap(dir, 'plain'); addModel(dir)
  const app = await createTestApp({ devMode: true, visuals: [{ dir, origin: 'private' }] }), viewer = app.viewer()
  const version = viewer.picture()?.visualsVersion, map = async () => (await app.get<AirportReply>('/api/v1/airport')).body.map
  assert.ok(version)
  await app.advance(3000)
  assert.equal(viewer.picture()?.visualsVersion, version, 'nothing changed')
  addMap(dir, 'plain', { name: 'Another name' }); renameSync(join(dir, 'aircraft/sample-a321'), join(dir, 'aircraft/.hidden'))
  await app.advance(1000)
  assert.notEqual(viewer.picture()?.visualsVersion, version)
  assert.deepEqual((await app.get<VisualsReply>('/api/v1/visuals')).body.aircraft, [])
  assert.equal((await map()).name, 'Another name')
  assert.ok(!('origin' in await map()))
  writeFileSync(join(dir, 'map/plain/map.json'), '{')
  await app.advance(1000)
  assert.equal((await map()).name, 'Another name')
  assert.equal((await app.get<VisualsReply>('/api/v1/visuals')).body.problems.length, 1)
  await app.close()
})

test('of two maps with one name only the chosen one is in use', async () => {
  const own = folder(), other = folder()
  addMap(own, 'plain', { name: 'Mine' }); addMap(other, 'plain')
  const app = await createTestApp({ visuals: [{ dir: other, origin: 'public' }, { dir: own, origin: 'private' }] })
  const { maps } = (await app.get<VisualsReply>('/api/v1/visuals')).body
  assert.deepEqual(maps.map(({ name, inUse }) => [name, inUse]), [['Mine', true], ['Map plain', false]])
  assert.equal((await app.get<AirportReply>('/api/v1/airport')).body.map.name, 'Mine')
  await app.close()
})

test('a refused method says which are allowed, and a fault is told to the log without its message', async () => {
  const app = await createTestApp({ sources: [plane()], devMode: true })
  assert.equal((await app.post('/api/v1/flights', {})).headers['allow'], 'GET, HEAD')
  assert.equal((await app.get('/api/v1/dev/clock')).headers['allow'], 'POST')
  await app.close()

  const map = { mapVersion: 1, kind: 'map', id: 'x', name: 'x', tiles: [], drawnSurface: 'always', credit: 'x', use: 'open' } as const
  const faults: unknown[] = [], fault = new Error('made to fail')
  const options = { config: { server: { allowedHosts: [] } }, map, visuals: () => { throw fault } } as unknown as ApiOptions
  const reply = await createApi(options, (error) => { faults.push(error) })({ method: 'GET', target: '/api/v1/visuals', headers: { host: 'localhost' } })
  assert.deepEqual([reply.status, faults], [500, [fault]])
})

test('pages, folders without pages, and what is not a file', async () => {
  const pagesDir = folder()
  mkdirSync(join(pagesDir, 'js')); writeFileSync(join(pagesDir, 'index.html'), 'page'); writeFileSync(join(pagesDir, 'js', 'a b.js'), 'x')
  const app = await createTestApp({ pagesDir }), bare = await createTestApp({ pagesDir: join(pagesDir, 'not-built') })
  const status = async (target: string, of = app) => (await of.get(target)).status
  assert.deepEqual([await status('/'), await status('/?a=1'), await status('/js/a%20b.js'), await status('/js'), await status('/js/'), await status('//index.html'), await status(`/${'a'.repeat(300)}`), await status('/', bare)], [200, 200, 200, 404, 404, 404, 404, 404])
  assert.ok(!('content-security-policy' in (await app.get('/js/a%20b.js')).headers))
  await app.close(); await bare.close()
})

test('each tile host is allowed once', () => {
  const tile = (url: string) => ({ url: `${url}/{z}/{x}/{y}`, maxZoom: 9 })
  const policy = pageHeaders({ mapVersion: 1, kind: 'map', id: 'x', name: 'x', tiles: [tile('https://a.example/one'), tile('https://a.example/two')], drawnSurface: 'always', credit: 'x', use: 'open' })['content-security-policy']!
  assert.match(policy, /connect-src 'self' https:\/\/a\.example;/)
})

test('an empty name of a simulated history is refused, not answered with what was recorded', async () => {
  const app = await createTestApp({ sources: [plane()] })
  for (const path of ['history/index?simulation=', 'history/flights?simulation=', 'history?from=0&to=1&simulation=']) assert.equal((await app.get(`/api/v1/${path}`)).status, 400, path)
  await app.close()
})
