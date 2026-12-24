// PUB-4: "Fresh clone in an empty folder with no plugins/ or OLD_APP, following only the README. Running on simulated traffic
// within 5 minutes; verify passes."
//
// `npm run verify:install` runs this. Only `npm ci` may use the internet, and a test process may not, so the work is divided
// (docs/DECISIONS.md, 54). First tools/clean-clone.ts, in no guarded process:
//   1. makes a new empty folder outside this repository, and clones the current commit of this one into it;
//   2. follows the README of that clone: it takes the first block of commands that has `npm ci` in it, which goes
//        git clone <address>            the address is replaced by this repository's folder
//        cd <folder>
//        npm ci
//        npm start -- --simulate rush
//      one command a line, `#` for remarks, and runs each up to the start command, without OLD_APP in the environment;
//   3. writes a JSON file, a CleanClone as below, whose path this test gets in MSP_CLEAN_CLONE. It removes the clone when
//      the test has ended.
// All the rest is done here, behind the network guard: what is in the clone, the start, the page, and `npm run verify`,
// which takes as long as it takes in any copy. tools/verify.ts must give this file more than its usual 10 minutes.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { acceptance, repositoryRoot, temporaryFolder } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { launchBrowser, openPage } from '../harness/browser.ts'
import { click, shown, text } from '../fixtures/page.ts'
import { LAST_STEP, TESTS } from '../registry.ts'

interface CleanClone {
  folder: string                       // the clone, the only thing in its parent folder
  steps: { command: string; ms: number; code: number | null }[] // what was run, as the README has it, `cd` left out
}
const MIN = 60_000

const cleanClone = (): CleanClone => {
  const { MSP_CLEAN_CLONE: file } = process.env
  assert.ok(file && existsSync(file), 'there is no clean clone: `npm run verify:install` makes one with tools/clean-clone.ts and runs this test on it')
  const given = JSON.parse(readFileSync(file, 'utf8')) as Partial<CleanClone>
  assert.ok(typeof given.folder === 'string' && existsSync(given.folder) && Array.isArray(given.steps), 'the clone is there')
  return { folder: realpathSync(given.folder), steps: given.steps }
}

/** The first block of commands that has `npm ci` in it. */
function commandsIn(readme: string): string[] {
  const blocks = [...readme.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map(([, body]) => body!.split('\n').map((line) => line.replace(/\s+#.*$|^#.*$/, '').replace(/^\$\s+/, '').trim()).filter(Boolean))
  return blocks.find((lines) => lines.includes('npm ci')) ?? []
}
const START = 'npm start -- --simulate rush'
function planOf(readme: string): { before: string[]; problems: string[] } {
  const lines = commandsIn(readme), at = lines.indexOf(START), before = lines.slice(0, at === -1 ? undefined : at), problems: string[] = []
  if (lines.length === 0) problems.push('the README has no block of commands with npm ci')
  else if (at === -1) problems.push(`the README does not start it with "${START}"`)
  if (!/^git clone \S+( \S+)?$/.test(before[0] ?? '')) problems.push('it begins with git clone')
  if (!/^cd [\w.-]+$/.test(before[1] ?? '')) problems.push('then cd into the folder')
  if (before[2] !== 'npm ci' || before.length !== 3) problems.push('then npm ci, and nothing more before the start')
  if (!/\bNode(\.js)?\b[^\n]{0,30}\b24\b/i.test(readme)) problems.push('it says which Node is needed')
  if (!/npm run verify(?![:\w])/.test(readme)) problems.push('it says how to run the tests')
  return { before, problems }
}

// ---------------------------------------------------------------- running something in the clone

interface Run { printed(): string; code(): number | null | undefined; ended: Promise<void> }
// What a new user's shell has, and nothing of this one's: no OLD_APP, no setting of the app. HOME is kept because Chromium is there.
function run(check: Check, folder: string, command: string, more: Record<string, string> = {}): Run {
  const kept = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'PLAYWRIGHT_BROWSERS_PATH'].flatMap((name) => process.env[name] === undefined ? [] : [[name, process.env[name]!]]))
  const child = spawn('/bin/sh', ['-c', command], { cwd: folder, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...kept, NO_COLOR: '1', npm_config_update_notifier: 'false', ...more } })
  let printed = '', code: number | null | undefined
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { printed = (printed + String(part)).slice(-2_000_000) })
  child.on('error', (error) => { printed += String(error); code = null })
  const ended = new Promise<void>((resolve) => { child.once('close', (status) => { code ??= status; resolve() }) })
  const end = (signal: NodeJS.Signals): void => { try { if (child.pid !== undefined) process.kill(-child.pid, signal) } catch { /* the group that was started here has ended */ } }
  check.after(async () => {
    if (code !== undefined) return
    end('SIGINT')
    const timer = setTimeout(() => end('SIGKILL'), 6000)
    await ended.finally(() => clearTimeout(timer))
  })
  return { printed: () => printed, code: () => code, ended }
}
const eventually = async <T>(what: string, read: () => Promise<T> | T, good: (value: T) => boolean, withinMs: number): Promise<T> => {
  let got = await read()
  for (const end = Date.now() + withinMs; !good(got) && Date.now() < end; got = await read()) await new Promise((resolve) => setTimeout(resolve, 200))
  assert.ok(good(got), `${what}: ${JSON.stringify(got)?.slice(-1500)}`)
  return got
}

// ---------------------------------------------------------------- the parts

acceptance('PUB-4', 'a clone of this commit, made and installed by the words of its README alone', { browser: true, samples: 6 }, (check) => {
  const { folder, steps } = cleanClone(), git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30_000 }).trim()
  assert.ok(!`${folder}${sep}`.startsWith(`${realpathSync(repositoryRoot).replace(/\/$/, '')}${sep}`), 'it is outside this repository')
  assert.deepEqual(readdirSync(dirname(folder)), [folder.slice(dirname(folder).length + 1)], 'the folder was empty'); check.sample()
  assert.equal(realpathSync(git(folder, 'rev-parse', '--show-toplevel')), folder, 'it is a repository of its own')
  assert.ok(lstatSync(join(folder, '.git')).isDirectory(), 'and no worktree')
  assert.equal(git(folder, 'rev-parse', 'HEAD'), git(repositoryRoot, 'rev-parse', 'HEAD'), 'the same commit')
  assert.equal(git(folder, 'status', '--porcelain'), '', 'nothing was changed in it, by hand or by the installation'); check.sample()
  for (const name of ['plugins', 'config.json', 'data', '.env']) assert.ok(!existsSync(join(folder, name)), `no ${name}`)
  check.sample()

  const { before, problems } = planOf(readFileSync(join(folder, 'README.md'), 'utf8'))
  assert.deepEqual(problems, [], 'the README says all that is needed'); check.sample()
  assert.deepEqual(steps.map(({ command, code }) => `${command}: ${code}`), before.filter((line) => !line.startsWith('cd ')).map((line) => `${line}: 0`), 'and just that was done'); check.sample()

  // Its own packages, not somebody else's through a link.
  for (const name of ['cesium', 'esbuild', '@msp-live/model', '@msp-live/viewer']) assert.ok(realpathSync(join(folder, 'node_modules', name)).startsWith(folder + sep), `${name} is in the clone`)
  assert.ok(lstatSync(join(folder, 'node_modules')).isDirectory() && existsSync(join(folder, 'node_modules/.package-lock.json')), 'installed by npm'); check.sample()
})

acceptance('PUB-4', 'simulated traffic on the page within 5 minutes of the first command', { browser: true, samples: 4, timeoutMs: 6 * MIN }, async (check) => {
  const { folder, steps } = cleanClone(), took = steps.reduce((sum, { ms }) => sum + ms, 0)
  assert.ok(steps.length >= 2 && steps.every(({ ms }) => Number.isFinite(ms) && ms > 0), 'the time of each step is known')
  const browser = await launchBrowser()
  check.after(() => browser.close())
  const left = 5 * MIN - took, began = Date.now()
  assert.ok(left > 0, `the clone and npm ci alone took ${Math.round(took / 1000)} s`)
  const rest = (): number => Math.max(0, left - (Date.now() - began))
  // The one difference from the README: any free port, because the usual one may be taken here.
  const app = run(check, folder, START, { PORT: '0' })
  const address = () => /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+/.exec(app.printed())?.[0]
  await eventually('it prints its address', () => [address(), app.code(), app.printed()] as const, ([url, code]) => url !== undefined || code !== undefined, rest())
  const url = address()
  assert.ok(url, `it prints its address: ${app.printed().slice(-1500)}`); check.sample()
  const { page, blocked, consoleErrors } = await openPage(browser, url)
  await eventually('the welcome', () => shown(page, '#help'), (it) => it, rest())
  await click(page, '#helpOk')
  const rows = await eventually('aircraft in the list', () => page.locator('#acList .row').count(), (n) => n > 20, rest())
  const ms = took + Date.now() - began
  assert.ok(rows > 20 && ms < 5 * MIN, `${rows} aircraft after ${Math.round(ms / 1000)} s`); check.sample()
  assert.equal(await text(page, '#simChip'), 'SIMULATED TRAFFIC'); check.sample()
  assert.deepEqual([blocked, consoleErrors, app.code()], [[], [], undefined], 'nothing outside this computer is asked for, nothing breaks, and it goes on running'); check.sample()
  console.log(`from the first command to ${rows} aircraft: ${Math.round(ms / 1000)} s`)
})

acceptance('PUB-4', 'npm run verify passes there, with nothing left out', { browser: true, samples: 50, timeoutMs: 120 * MIN }, async (check) => {
  const { folder } = cleanClone(), blocked = join(temporaryFolder('pub-4'), 'results.jsonl')
  // Its own tests of the network guard are blocked on purpose; those must not count against this one.
  const verify = run(check, folder, 'npm run verify', { MSP_RESULTS: blocked })
  await verify.ended
  assert.equal(verify.code(), 0, `verify in the clone: ${verify.printed().slice(-1500)}`)
  assert.match(verify.printed(), new RegExp(`^verify --through ${LAST_STEP}: PASSED$`, 'm'))
  const result = JSON.parse(readFileSync(join(folder, 'test-results/verify.json'), 'utf8')) as { command: string; through: number; only?: string[]; passed: boolean; lines: { id: string; status: string }[]; rows: { id: string; proven: boolean }[] }
  assert.deepEqual([result.command, result.through, result.only, result.passed], ['verify', LAST_STEP, undefined, true])
  const status = new Map(result.lines.map(({ id, status }) => [id, status]))
  for (const { id } of TESTS.filter(({ command }) => command === 'verify')) { assert.equal(status.get(id), 'PASS', id); check.sample() }
  assert.ok(result.rows.length > 0 && result.rows.every(({ proven }) => proven), 'every parity row is proven')
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: folder, encoding: 'utf8', timeout: 30_000 }), '', 'it leaves nothing behind')
  assert.ok(!existsSync(join(folder, 'plugins')) && !existsSync(join(folder, 'data')), 'no private folder appeared, and no history')
})

// The reading of the README, on invented ones: a slip in it must not go through as a README that says nothing.
acceptance('PUB-4', 'a README that leaves a step out is noticed', { browser: true, samples: 8 }, (check) => {
  const readme = (block: string, words = 'You need Node 24 or newer. Test it with `npm run verify`.') => `# App\n${words}\n\n\`\`\`sh\nnpm run model:add\n\`\`\`\n\n\`\`\`sh\n${block}\n\`\`\`\n`
  const whole = `git clone https://code.example/app.git\ncd app\nnpm ci            # once\n${START}`
  assert.deepEqual(planOf(readme(whole)), { before: ['git clone https://code.example/app.git', 'cd app', 'npm ci'], problems: [] }); check.sample()
  for (const [text, problem] of [
    [readme(whole.replace('npm ci', 'npm install')), /no block/], [readme(whole.replace(START, 'npm start')), /does not start/], [readme(whole.replace('cd app\n', '')), /then cd/], [readme(whole.replace(/^git.*\n/, '')), /git clone/],
    [readme(whole.replace('npm ci', 'npm ci\nnpm run build')), /nothing more/], [readme(whole, 'You need Node. `npm run verify`'), /which Node/], [readme(whole, 'You need Node.js 24. `npm run verify:mutants`'), /run the tests/],
  ] as const) { assert.match(planOf(text).problems.join('; '), problem, text); check.sample() }
})
