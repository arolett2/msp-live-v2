// VIEW-17: started as a user would, from a copy with nothing but the files of the repository and its packages: no plugins/,
// no settings, no keys. Real time, no development mode: only the page itself is looked at.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from 'playwright'
import { acceptance, repositoryRoot, temporaryFolder } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { launchBrowser, openPage } from '../harness/browser.ts'
import type { TestPage } from '../harness/browser.ts'
import { attribute, click, doing, shown, text } from '../fixtures/page.ts'

// What `git clone` and `npm ci` give. The packages of this repository are linked inside the copy, the others to the installed ones.
const fresh = (): string => {
  const root = realpathSync(temporaryFolder('as-a-user'))
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repositoryRoot, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter((file) => file && !/^(tests|docs)\//.test(file) && existsSync(join(repositoryRoot, file)))
  for (const file of files) { mkdirSync(dirname(join(root, file)), { recursive: true }); cpSync(join(repositoryRoot, file), join(root, file)) }
  const installed = join(repositoryRoot, 'node_modules'), modules = join(root, 'node_modules')
  mkdirSync(join(modules, '@msp-live'), { recursive: true })
  for (const name of readdirSync(installed)) if (name !== '@msp-live' && name !== '.cache') symlinkSync(realpathSync(join(installed, name)), join(modules, name))
  const own = realpathSync(repositoryRoot)
  for (const name of readdirSync(join(installed, '@msp-live'))) {
    const at = realpathSync(join(installed, '@msp-live', name)), inside = /(?:packages|sources|plugins)\/.+$/.exec(at)?.[0]
    assert.ok(inside, `${at.replace(own, '')} is a package of this repository`)
    if (existsSync(join(root, inside))) symlinkSync(join(root, inside), join(modules, '@msp-live', name))
  }
  assert.ok(!existsSync(join(root, 'plugins')) || readdirSync(join(root, 'plugins')).every((name) => !existsSync(join(root, 'plugins', name, 'plugin.json'))), 'no plugin is in the copy')
  return root
}
// Runs an npm script until the test ends. Port 0: any that is free. No other setting reaches it from this computer.
const run = (check: Check, root: string, args: string[]): { printed(): string; address(): Promise<string>; ended(): number | null } => {
  const env: NodeJS.ProcessEnv = { PATH: process.env['PATH'], HOME: root, PORT: '0', TMPDIR: process.env['TMPDIR'] ?? '/tmp', NO_COLOR: '1', npm_config_update_notifier: 'false', npm_config_cache: join(root, '.npm') }
  const child = spawn('npm', args, { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }), gone = new Promise<void>((resolve) => { child.once('close', () => resolve()) })
  let printed = '', failed: Error | undefined
  child.on('error', (error) => { failed = error })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { printed += String(part) })
  const end = (signal: NodeJS.Signals): void => { try { if (child.pid !== undefined) process.kill(-child.pid, signal) } catch { /* it has ended */ } } // the group that was started here
  check.after(async () => {
    end('SIGINT')
    const timer = setTimeout(() => end('SIGKILL'), 5000)
    await gone.finally(() => clearTimeout(timer))
  })
  return {
    printed: () => printed, ended: () => child.exitCode,
    async address() {
      const found = () => /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+/.exec(printed)?.[0]
      for (let waited = 0; waited < 60_000 && !found() && child.exitCode === null && !failed; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100))
      assert.ok(found(), `npm ${args.join(' ')} prints its address: ${String(failed ?? '')} ${printed.slice(-1500)}`)
      return found()!
    },
  }
}
const eventually = async <T>(what: string, read: () => Promise<T>, good: (value: T) => boolean, withinMs = 45_000): Promise<T> => {
  let got = await read()
  for (const end = Date.now() + withinMs; !good(got) && Date.now() < end; got = await read()) await new Promise((resolve) => setTimeout(resolve, 200))
  assert.ok(good(got), `${what}: ${JSON.stringify(got)}`)
  return got
}
const count = (page: Page): Promise<number> => page.locator('#acList .row').count()
const clean = ({ blocked, page }: TestPage, errors: string[]): void => { assert.deepEqual([blocked, errors, page.isClosed()], [[], [], false], 'nothing outside this computer is asked for, and nothing breaks') }
const NEEDS = /\b(api[ _-]?key|token|password|sign in|log in|account)\b/i

acceptance('VIEW-17', 'npm start -- --simulate rush', { browser: true, samples: 9, timeoutMs: 200_000 }, async (check) => {
  const root = fresh(), app = run(check, root, ['start', '--', '--simulate', 'rush']), browser = await launchBrowser()
  check.after(() => browser.close())
  await check.row('P-J01', async () => {
    const url = await app.address()
    assert.ok(/simulat|made up/i.test(app.printed()), `it says that the traffic is made up: ${app.printed()}`)
    assert.ok(!NEEDS.test(app.printed()), `it asks for nothing: ${app.printed()}`); check.sample(2)
    for (const [path, type] of [['/', 'text/html'], ['/ground.html', 'text/html'], ['/api/v1/airport', 'application/json']] as const) {
      const reply = await doing(path, fetch(url + path, { signal: AbortSignal.timeout(10_000) }), 11_000)
      assert.deepEqual([reply.status, reply.headers.get('content-type')?.startsWith(type)], [200, true], path); await reply.arrayBuffer(); check.sample()
    }
    const opened = await openPage(browser, url), { page } = opened, errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    if (await eventually('the page starts', () => shown(page, '#help'), (it) => it)) await click(page, '#helpOk')
    const rows = await eventually('traffic in the list', () => count(page), (n) => n > 20)
    assert.ok(rows > 20); assert.equal(await text(page, '#simChip'), 'SIMULATED TRAFFIC'); check.sample(2)
    const status = () => text(page, '#statusText'), one = await eventually('it is updated', status, (words) => /^Simulated · updated \d/.test(words ?? ''))
    await eventually('and again', async () => [await status(), app.ended()] as const, ([words, ended]) => ended === null && words !== one && /^Simulated · updated \d/.test(words ?? '')); check.sample()
    assert.equal(await page.evaluate(() => 'viewerTest' in globalThis), false, 'not in development mode')
    clean(opened, errors); check.sample()
  })
})

acceptance('VIEW-17', 'npm run demo:flights: recorded flights on invented data', { browser: true, samples: 9, timeoutMs: 200_000 }, async (check) => {
  const root = fresh(), before = readdirSync(root).sort(), app = run(check, root, ['run', 'demo:flights']), browser = await launchBrowser()
  check.after(() => browser.close())
  await check.row('P-J04', async () => {
    const url = await app.address(), linksOf = () => [...app.printed().matchAll(/https?:\/\/\S+#flight=\S+/g)].map(([link]) => link)
    const links = await eventually('a link for each flight', async () => linksOf(), (it) => it.length >= 2)
    assert.ok(links.every((link) => new URL(link).origin === new URL(url).origin)); assert.ok(!NEEDS.test(app.printed()), app.printed()); check.sample(2)
    const names: string[] = [], directions: string[] = []
    for (const link of links.slice(0, 2)) {
      const id = new URLSearchParams(new URL(link).hash.slice(1)).get('flight')!, opened = await openPage(browser, new URL(link).origin, { path: `/${new URL(link).hash}` }), { page } = opened, errors: string[] = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await eventually(`${id} plays`, async () => [await attribute(page, '#clip', 'data-movement'), await shown(page, '#timeline')], ([movement, there]) => movement === id && there === true)
      const at = async () => Number(await attribute(page, '#timeline', 'data-at')), start = await at()
      await eventually('it moves', at, (now) => now > start); check.sample()
      assert.ok((await count(page)) > 0, 'with its aircraft'); check.sample()
      names.push((/^[A-Z]{3}\d+/.exec((await text(page, '#clipName')) ?? '') ?? [''])[0]); directions.push(id.includes('.arrival') ? 'arrival' : 'departure')
      assert.ok(!/^Live · /.test((await text(page, '#statusText')) ?? ''))
      clean(opened, errors); check.sample()
      await page.context().close()
    }
    // One callsign, two flights: what the old demo showed.
    assert.deepEqual([directions.sort(), new Set(names).size, names[0] !== ''], [['arrival', 'departure'], 1, true]); check.sample()
    assert.deepEqual(readdirSync(root).sort().filter((name) => !['.npm', 'dist', 'data', 'test-results'].includes(name)), before, 'it leaves nothing beside the files'); assert.ok(!existsSync(join(root, 'data')), 'and records nothing')
  })
})
