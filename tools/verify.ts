// Runs the acceptance tests that are due and says what each one showed. docs/ARCHITECTURE.md, "tools/verify.ts".
// node tools/verify.ts [--command verify|verify:private|verify:perf|verify:install] [--through N] [--only ID,ID] [--except ID,ID] [--part 2/4]
import { execFileSync } from 'node:child_process'
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { LAST_STEP, LATE_ROWS, NO_MUTANT, PAGE_ROWS, TESTS } from '../tests/registry.ts'
import type { Command } from '../tests/registry.ts'
import { TEST_FOLDERS, readResults, runProgram, runTestFile, stopAll, testEnvironment, testFile } from './acceptance-run.ts'
import type { FileRun } from './acceptance-run.ts'
import { makeCleanClone } from './clean-clone.ts'
import { dueRows, format, isProven, judge, oneLine, parityRows, registryProblems, specIds } from './verify-rules.ts'
import type { Line } from './verify-rules.ts'
import { takeTurn } from './dev/take-turns.ts'

const COMMANDS: Command[] = ['verify', 'verify:private', 'verify:perf', 'verify:install']
const root = fileURLToPath(new URL('../', import.meta.url))

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { stopAll(); process.exit(1) })

// ---- what was asked
function options(): { command: Command; through: number; only: string[] | undefined; whole: boolean } {
  let values
  try {
    ({ values } = parseArgs({ options: { command: { type: 'string' }, through: { type: 'string' }, only: { type: 'string' }, except: { type: 'string' }, part: { type: 'string' } } }))
  } catch (error) { stop((error as Error).message) }
  const command = COMMANDS.find((name) => name === (values.command ?? 'verify')) ?? stop(`unknown command ${values.command}; there are ${COMMANDS.join(', ')}`)
  if (values.through !== undefined && !/^\d$/.test(values.through)) stop(`--through needs a step from 0 to ${LAST_STEP}, not '${values.through}'`)
  const [named, except] = [values.only, values.except].map((list) => list?.split(',').map((id) => id.trim()))
  for (const id of [...named ?? [], ...except ?? []]) {
    const test = TESTS.find((entry) => entry.id === id) ?? stop(`${id || 'an empty ID'} is not in tests/registry.ts`)
    if (test.command !== command) stop(`${id} belongs to ${test.command}: add --command ${test.command}`)
  }
  // Several computers can share the tests: of four, the second takes the 2nd, 6th, 10th and so on.
  const [, part, parts] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(values.part ?? '1/1')?.map(Number) ?? []
  if (part === undefined || parts === undefined || part > parts) stop(`--part needs a part such as 2/4, not '${values.part}'`)
  let only = named
  if (except || parts > 1) {
    only = (named ?? TESTS.filter((test) => test.command === command).map(({ id }) => id))
      .filter((id) => !except?.includes(id)).filter((_, i) => i % parts === part - 1)
    if (only.length === 0) stop('there is nothing to run')
  }
  return { command, through: Number(values.through ?? LAST_STEP), only, whole: !named && parts === 1 }
}
const { command, through, only, whole } = options()
if (whole) await takeTurn(root, console.log)

// ---- 1. the lists, the types and the unit tests
const lists = {
  tests: TESTS, pageRows: PAGE_ROWS, lateRows: LATE_ROWS, noMutant: NO_MUTANT,
  spec: specIds(readFileSync(join(root, 'SPEC.md'), 'utf8')),
  parity: parityRows(readFileSync(join(root, 'spec/PARITY.md'), 'utf8')),
}
const files = Object.fromEntries(globSync(TEST_FOLDERS.map((folder) => `${folder}/*.test.ts`), { cwd: root })
  .map((file) => [file, readFileSync(join(root, file), 'utf8')]))
const disagreements = registryProblems(lists, files)
if (disagreements.length > 0) stop(`The registry is wrong; nothing was run.\n${disagreements.join('\n')}`)

const logs = join(root, 'test-results', command)
mkdirSync(logs, { recursive: true })
const lines: Line[] = []
const say = (line: Line): void => { lines.push(line); console.log(format(line)) }

// A tool that is not an acceptance test. What it printed is shown when it fails.
// `said` picks what to show of it when it passes; without that it did not pass.
async function tool(id: string, args: string[], results: string, said?: RegExp): Promise<void> {
  writeFileSync(results, '')
  const { code, output, ms } = await runProgram(process.execPath, args, { cwd: root, env: testEnvironment(root, { MSP_RESULTS: results }) })
  const { blocked } = readResults(results)
  const note = said ? said.exec(output)?.[0] : 'all'
  if (code !== 0) console.log(output.trimEnd())
  if (code !== 0) say({ id, status: 'FAIL', note: `ended with ${code}`, ms })
  else if (blocked.length > 0) say({ id, status: 'FAIL', note: `tried to connect to ${blocked.join(', ')}`, ms })
  else if (note === undefined) say({ id, status: 'FAIL', note: 'did not say what it ran', ms })
  else say({ id, status: 'PASS', note, ms })
}
await tool('typecheck', ['node_modules/typescript/bin/tsc', '-p', '.'], join(logs, 'typecheck.jsonl'))
if (!only) await tool('unit tests', ['tools/dev/unit.ts'], join(logs, 'unit.jsonl'), /^[1-9]\d* tests? in \d+ files?$/m)

// ---- 2. each due ID, its files in processes of their own
const mine = TESTS.filter((test) => test.command === command && (!only || only.includes(test.id)))
const due = mine.filter((test) => test.step <= through)
const rows = dueRows(lists, command, through).filter((row) => !only || only.includes(row.test))

function missingPrecondition(): string | undefined {
  if (command !== 'verify:private' && command !== 'verify:perf') return undefined
  const { OLD_APP } = process.env
  if (!OLD_APP || !existsSync(join(OLD_APP, 'package.json'))) return 'OLD_APP'
  if (!existsSync(join(OLD_APP, 'node_modules'))) return 'OLD_APP with its packages installed'
  const { DISPLAY, WAYLAND_DISPLAY, SSH_CONNECTION } = process.env
  const noScreen = SSH_CONNECTION || (process.platform === 'linux' && !DISPLAY && !WAYLAND_DISPLAY)
  return command === 'verify:perf' && noScreen ? 'a visible window' : undefined
}
const needs = missingPrecondition()
const { chromium } = await import('playwright')
const noChromium = !existsSync(chromium.executablePath())

// Runs at most `limit` at once, in order, and gives a promise for each.
function pool(limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let free = limit
  const waiting: (() => void)[] = []
  return async (work) => {
    if (free > 0) free--
    else await new Promise<void>((resolve) => { waiting.push(resolve) })
    try { return await work() } finally {
      const next = waiting.shift()
      if (next) next()
      else free++
    }
  }
}
const processors = command === 'verify:perf' ? 1 : availableParallelism() // speed is measured on an idle computer

// The clone that PUB-4 looks at. It is made here because `npm ci` needs the internet, which no test process may have.
async function cleanClone(): Promise<{ file?: string; problem?: string }> {
  const parent = mkdtempSync(join(tmpdir(), 'msp-live-clone-'))
  process.on('exit', () => { rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }) // also after Ctrl-C
  if (execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })) console.log('There are uncommitted changes. They are not tested: the clone has the last commit.')
  try {
    const clone = await makeCleanClone(root, parent), file = join(logs, 'clean-clone.json')
    writeFileSync(file, `${JSON.stringify(clone, null, 2)}\n`)
    console.log(clone.steps.map(({ command, ms }) => `${command}: ${(ms / 1000).toFixed(1)} s`).join('\n'))
    return { file }
  } catch (error) { return { problem: (error as Error).message } }
}
const clone = command === 'verify:install' && due.some((test) => !(test.browser && noChromium)) ? await cleanClone() : {}
const env = { MSP_THROUGH: String(through), ...(noChromium && { MSP_NO_CHROMIUM: '1' }), ...(clone.file !== undefined && { MSP_CLEAN_CLONE: clone.file }) }
function runFiles(browser: boolean, limit: number, after: Promise<unknown>): Map<string, Promise<FileRun>> {
  const inTurn = pool(limit)
  const runs = new Map<string, Promise<FileRun>>()
  for (const { id } of needs === undefined && clone.problem === undefined ? due : []) {
    const file = testFile(root, id, browser)
    if (file) runs.set(id, inTurn(async () => { await after; return runTestFile(file, { root, logs, env }) }))
  }
  return runs
}
const inNode = runFiles(false, processors, Promise.resolve())
const inBrowser = runFiles(true, Math.max(1, Math.floor(processors / 4)), Promise.all(inNode.values()))

const allRuns: FileRun[] = []
for (const test of mine) {
  if (test.step > through) { say({ id: test.id, status: 'not due', note: `step ${test.step}` }); continue }
  if (clone.problem !== undefined) { console.log(clone.problem); say({ id: test.id, status: 'FAIL', note: `no clean clone: ${oneLine(clone.problem)}` }); continue }
  const runs = (await Promise.all([inNode.get(test.id), inBrowser.get(test.id)])).filter((run) => run !== undefined)
  allRuns.push(...runs)
  const wanted = [test.browser, ...rows.filter((row) => row.test === test.id).map((row) => row.browser)]
  const absent = wanted.find((browser) => testFile(root, test.id, browser) === undefined)
  const missing = absent === undefined ? undefined : `${test.id}${absent ? '.browser' : ''}.test.ts`
  say(judge(test, { runs, missing, needs, noChromium }))
}

// ---- 3. parity rows, totals
const unproven = rows.filter((row) => !isProven(row, allRuns))
for (const { id, test } of unproven) console.log(`NOT PROVEN ${id}  by ${test}`)

const count = (status: Line['status']): number => lines.filter((line) => line.status === status).length
const passed = unproven.length === 0 && count('FAIL') === 0 && count('NOT RUN') === 0
console.log(`\n${count('PASS')} passed, ${count('FAIL')} failed, ${count('NOT RUN')} not run, ${count('not due')} not due. Parity rows: ${rows.length - unproven.length} of ${rows.length} due are proven.`)
if (count('FAIL') > 0) console.log(`What each test printed is in ${join('test-results', command)}/.`)
if (command === 'verify') {
  const others = COMMANDS.slice(1).map((name) => `${name} (${TESTS.filter((test) => test.command === name).map((test) => test.id).join(', ')})`)
  console.log(`Not listed here: ${others.join('; ')}.`)
}
writeFileSync(join(root, 'test-results', `${command}.json`),
  `${JSON.stringify({ command, through, ...(only && { only }), passed, lines, rows: rows.map((row) => ({ id: row.id, test: row.test, proven: !unproven.includes(row) })) }, null, 2)}\n`)
const verdict = passed ? 'PASSED' : 'FAILED'
console.log(only ? `Only ${only.join(', ')}: ${verdict}. This says nothing about a step.` : `${command} --through ${through}: ${verdict}`)
process.exitCode = passed ? 0 : 1
