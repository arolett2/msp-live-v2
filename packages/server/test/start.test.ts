import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { StartupError, createVirtualClock, readArgs, start } from '@msp-live/server'
import type { StartOptions } from '@msp-live/server'
import { addMap } from '../../../tests/fixtures/api.ts'
import { temporaryFolder } from '../../../tests/harness/folders.ts'

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const folders: string[] = []
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }) })

function project(settings?: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'msp-start-'))
  folders.push(root)
  for (const name of ['airports', 'visuals', 'node_modules']) symlinkSync(join(repository, name), join(root, name))
  if (settings !== undefined) writeFileSync(join(root, 'config.json'), JSON.stringify(settings))
  return root
}
const lines: string[] = []
const options = (root: string, change: Partial<StartOptions> = {}): StartOptions => ({
  root, epoch: 'e1', args: [], env: { PORT: '0' }, clock: createVirtualClock(1_000_000), fetch: async () => assert.fail('a request'), log: (line) => { lines.push(line) }, ...change,
})

test('starts from the settings file, answers and closes, twice if asked', async () => {
  const { url, app, close } = await start(options(project({ airport: 'testfield' })))
  assert.equal(lines.at(-1), `Testfield Live: ${url}`)
  assert.equal((await fetch(`${url}/api/v1/flights`)).status, 200)
  assert.equal((await fetch(url)).status, 404, 'there is no dist/ here')
  assert.equal((await fetch(`${url}/cesium/Cesium.js`, { method: 'HEAD' })).status, 200)
  assert.deepEqual([app.flights(), app.state().sources, app.state().positions], [[], [], { ok: false }])
  assert.equal(await app.listen(), await app.listen())
  await Promise.all([close(), close()])
  await assert.rejects(fetch(url))
  await assert.rejects(app.listen(), /after close/)
})

test('CONFIG_PATH names another file, from the project folder, and must exist', async () => {
  const root = project({ airport: 'kmsp' })
  writeFileSync(join(root, 'other.json'), '{"airport":"testfield"}')
  const { close } = await start(options(root, { env: { PORT: '0', CONFIG_PATH: 'other.json' } }))
  await close()
  assert.match(lines.at(-1)!, /^Testfield Live/)
  await assert.rejects(start(options(root, { env: { PORT: '0', CONFIG_PATH: 'missing.json' } })), (error) => error instanceof StartupError && /missing\.json/.test(error.message))
})

test('builds the pages before it listens, and does not listen when that fails', async () => {
  const root = project(), built: string[] = [], before = lines.length
  await assert.rejects(start(options(root, { buildPages: async (outDir) => { built.push(outDir); throw new Error('no build') } })), /no build/)
  assert.deepEqual(built, [join(root, 'dist')])
  assert.equal(lines.length, before)
})

test('a map whose terms are not confirmed is named', async () => {
  const root = project({ airport: 'testfield', map: 'mine', history: { enabled: false } }), log: string[] = []
  addMap(join(root, 'plugins/visuals'), 'mine', { use: 'unconfirmed' })
  await (await start(options(root, { log: (line) => { log.push(line) } }))).close()
  assert.ok(log.some((line) => /"mine".*not confirmed/.test(line)), log.join('\n'))
})

test('a map that is not there is named beside those that are, whatever its name looks like', async () => {
  for (const map of ['nowhere', '../map/mine']) {
    const root = project({ airport: 'testfield', map, history: { enabled: false } })
    addMap(join(root, 'plugins/visuals'), 'mine', { use: 'open' })
    await assert.rejects(start(options(root)), (error) => error instanceof StartupError && error.message.includes(`"${map}"`) && /There are: .*mine/.test(error.message))
  }
})

test('a port in use, an unknown airport and a bad setting are StartupErrors', async () => {
  const root = project(), first = await start(options(root))
  await assert.rejects(start(options(root, { env: { PORT: new URL(first.url).port } })), StartupError)
  await first.close()
  await assert.rejects(start(options(project({ airport: 'nowhere' }))), StartupError)
  await assert.rejects(start(options(project({ airprot: 'kmsp' }))), StartupError)
})

test('--simulate takes a known scenario and a whole seed', () => {
  assert.equal(readArgs([]), undefined)
  assert.deepEqual(readArgs(['--simulate', 'rush']), { scenario: 'rush', seed: 7 })
  assert.deepEqual(readArgs(['--simulate=thin', '--seed', '12']), { scenario: 'thin', seed: 12 })
  for (const [args, message] of [[['--simulate', 'storm'], /rush, thin/], [['--simulate'], /npm start/], [['--simulat', 'rush'], /npm start/], [['rush'], /npm start/],
    [['--seed', '1'], /needs --simulate/], [['--simulate', 'rush', '--seed', '1.5'], /--seed/], [['--simulate', 'rush', '--seed', ''], /--seed/]] as const) {
    assert.throws(() => readArgs([...args]), (error) => error instanceof StartupError && message.test(error.message), args.join(' '))
  }
})

// A source that asks nobody, as somebody would drop it in.
function addSource(root: string, folder: string, id: string, more = ''): void {
  mkdirSync(join(root, folder, id), { recursive: true })
  writeFileSync(join(root, folder, id, 'index.ts'), `export default { interfaceVersion: 1, id: '${id}', name: '${id}', provides: ['positions'], mode: 'poll', intervalMs: 1000, idleIntervalMs: 5000,
    limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 1000 }, terms: { attribution: '', use: 'any', mayRecord: true, mayRedistribute: true }, poll: async () => ({ positions: [] }), ${more} }`)
}
const states = (app: { state(): { sources: { id: string; state: string }[] } }) => Object.fromEntries(app.state().sources.map((s) => [s.id, s.state]))

test('runs the sources of both folders, and says after the address which are off and why', async () => {
  const root = project({ airport: 'testfield', history: { enabled: false }, sources: { third: { enabled: false } } }), clock = createVirtualClock(1_000_000), log: string[] = []
  addSource(root, 'sources', 'first'); addSource(root, 'plugins', 'second', `config: { address: { type: 'url', required: true } }`); addSource(root, 'plugins', 'third')
  const { app, close } = await start(options(root, { clock, log: (line) => { log.push(line) } }))
  await clock.settle()
  assert.deepEqual(states(app), { first: 'ok', second: 'off', third: 'off' })
  assert.equal(log.length, 3)
  assert.match(log[0]!, /http:/); assert.match(log[1]!, /"second".*address/); assert.match(log[2]!, /"third".*settings/)
  await close()
})

test('--simulate runs the simulator alone, whatever the settings say, and makes no folder', async () => {
  const root = project({ airport: 'testfield', sources: { real: { enabled: true, gone: 1 }, 'not-installed': { enabled: true }, simulator: { enabled: false, seed: 1 } }, priority: { positions: ['not-installed'] } })
  addSource(root, 'sources', 'real', 'limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 1000, perDay: 5 }')
  await assert.rejects(start(options(root, { args: ['--simulate', 'thin'] })), (error) => error instanceof StartupError && /is none/.test(error.message))
  symlinkSync(join(repository, 'sources/simulator'), join(root, 'sources/simulator'))
  const clock = createVirtualClock(1_000_000), { app, close } = await start(options(root, { clock, args: ['--simulate', 'thin'] }))
  await clock.settle()
  assert.deepEqual(states(app), { real: 'off', simulator: 'ok' })
  assert.match(lines.at(-1)!, /thin, seed 7/)
  await close()
  assert.equal(existsSync(join(root, 'data')), false)
})

test('the folder for history is made only when something will be written to it', async () => {
  for (const [settings, more, expected] of [[{}, '', true], [{ enabled: false }, '', false], [{ enabled: false }, 'limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 1000, perDay: 5 }', true]] as const) {
    const root = project({ airport: 'testfield', history: { dir: 'kept/here', ...settings } })
    addSource(root, 'sources', 'one', more)
    await (await start(options(root))).close()
    assert.equal(existsSync(join(root, 'kept', 'here')), expected, JSON.stringify([settings, more]))
  }
})

test('a folder for history that cannot be made is a StartupError', async () => {
  const root = project({ airport: 'testfield', history: { dir: 'config.json/inside' } })
  await assert.rejects(start(options(root)), (error) => error instanceof StartupError && /inside/.test(error.message))
})

// Only with --simulate or a mistake in the settings: anything else would ask the real providers.
function npmStart(env: Record<string, string>, args: string[] = [], root = repository) {
  const child = spawn(process.execPath, [join(root, 'packages/server/src/main.ts'), ...args], { env: { PATH: process.env['PATH'] ?? '', PORT: '0', ...env } })
  let out = '', err = ''
  child.stdout.on('data', (chunk: Buffer) => { out += chunk })
  child.stderr.on('data', (chunk: Buffer) => { err += chunk })
  const ended = new Promise<number | null>((resolve) => child.on('exit', resolve))
  const address = new Promise<string>((resolve) => child.stdout.on('data', () => { const url = /http:\S+/.exec(out)?.[0]; if (url) resolve(url) }))
  return { child, ended, address, out: () => out, err: () => err }
}

test('main.ts serves until it is told to end, and says a problem in one sentence', { timeout: 30_000 }, async () => {
  const settings = join(project({ airport: 'testfield' }), 'config.json')
  const good = npmStart({ CONFIG_PATH: settings }, ['--simulate', 'thin'])
  const url = await Promise.race([good.address, good.ended.then((code) => assert.fail(`ended with ${code}: ${good.err()}`))])
  assert.equal((await (await fetch(`${url}/api/v1/airport`)).json() as { scenario: string }).scenario, 'thin')
  good.child.kill('SIGTERM')
  assert.equal(await good.ended, 0)

  const bad = npmStart({ CONFIG_PATH: settings, PORT: 'x' })
  assert.equal(await bad.ended, 1)
  assert.match(bad.err(), /^The environment variable PORT .*\n$/)
})

test('a promise that a plugin leaves behind does not end the server', { timeout: 60_000 }, async (t) => {
  let answered = 0
  const provider = createServer((_, reply) => { answered++; reply.writeHead(500).end() })
  await new Promise<void>((done) => { provider.listen(0, '127.0.0.1', done) })
  t.after(() => { provider.closeAllConnections(); provider.close() })
  // main.ts finds the plugins beside itself, so a project of its own, inside the repository for the sake of the packages.
  const root = temporaryFolder('main')
  cpSync(join(repository, 'packages/server/src'), join(root, 'packages/server/src'), { recursive: true })
  for (const folder of ['airports', 'visuals']) symlinkSync(join(repository, folder), join(root, folder))
  writeFileSync(join(root, 'config.json'), JSON.stringify({ airport: 'testfield' })) // with history, so that it polls without a viewer
  mkdirSync(join(root, 'plugins/pages'), { recursive: true })
  // An ordinary paged poll: when the first page fails, nobody waits for the others. The last line is a plain mistake.
  writeFileSync(join(root, 'plugins/pages/index.ts'), `import { fetchJson } from '@msp-live/source-kit'
export default { interfaceVersion: 1, id: 'pages', name: 'pages', provides: ['positions'], mode: 'poll', intervalMs: 1000, idleIntervalMs: 1000,
  limits: { minRequestGapMs: 0, maxConcurrent: 3, timeoutMs: 20000 }, terms: { attribution: '', use: 'any', mayRecord: true, mayRedistribute: true },
  poll: async (ctx) => {
    const pages = [1, 2, 3].map((n) => fetchJson(ctx, 'http://127.0.0.1:${(provider.address() as AddressInfo).port}/' + n))
    void Promise.reject(new Error('key=hunter2'))
    for (const page of pages) await page
  } }`)
  const server = npmStart({}, [], root)
  t.after(() => { server.child.kill('SIGKILL') })
  const url = await Promise.race([server.address, server.ended.then((code) => assert.fail(`ended with ${code}: ${server.err()}`))])
  while (!server.out().includes('failure 2')) { // it was asked again, 5 s later
    assert.equal(server.child.exitCode, null, server.err())
    await new Promise((done) => setTimeout(done, 50))
  }
  assert.ok(answered >= 2)
  assert.equal((await fetch(`${url}/api/v1/sources`)).status, 200)
  assert.match(server.out(), /nobody waited for: Error at pages\/index\.ts:\d+$/m)
  assert.ok(!(server.out() + server.err()).includes(root), 'no folder is named')
  assert.ok(!(server.out() + server.err()).includes('hunter2'))
  server.child.kill('SIGTERM')
  assert.equal(await server.ended, 0)
})
