// What verify.ts and mutants.ts share: running one test file on its own, and reading what its parts reported.
import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PartResult, PlannedPart, ResultLine } from '../tests/harness/acceptance.ts'

export const TEST_FOLDERS = ['tests/acceptance', 'plugins/tests'] // the second holds PAR-2P, which names private plugins

// The files of one ID that exist, relative to the repository.
export function testFile(root: string, id: string, browser: boolean): string | undefined {
  return TEST_FOLDERS.map((folder) => join(folder, `${id}${browser ? '.browser' : ''}.test.ts`)).find((file) => existsSync(join(root, file)))
}

export interface FileRun {
  file: string
  planned: PlannedPart[]
  parts: PartResult[]
  crash?: string                       // the process did not end well, or its parts did not all report
  blocked: string[]                    // outgoing connections it tried
  ms: number
}

export interface RunOptions {
  root: string
  logs: string                         // a folder for the output of each file
  env?: Record<string, string>
  timeoutMs?: number
}

// Each child leads its own process group, so that a server or browser it started goes with it.
const running = new Set<ChildProcess>()
function killGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return
  try { process.kill(-pid, signal) } catch { /* the group has ended */ }
}
// A test may start something in a group of its own, as PUB-4 does with a whole `verify`. Those are found through their
// parents, which works only until the parent has ended.
function killTree(roots: ChildProcess[], signal: NodeJS.Signals): void {
  let list = ''
  try { list = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' }) } catch { /* some small Linux systems have no ps: then only the groups that are known */ }
  const processes = list.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number))
  const pids = new Set(roots.flatMap(({ pid }) => pid ?? [])), groups = new Set(pids)
  for (const parent of pids) for (const [pid, ppid, pgid] of processes) if (ppid === parent) { pids.add(pid!); groups.add(pgid!) }
  for (const group of groups) killGroup(group, signal)
}
export function stopAll(): void { killTree([...running], 'SIGKILL') }

// A program to its end, its output in one text. `code` is null when it was stopped or could not start.
export function runProgram(
  command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs?: number },
): Promise<{ code: number | null; output: string; late: boolean; ms: number }> {
  return new Promise((resolve) => {
    const began = performance.now()
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    running.add(child)
    let output = '', late = false, code: number | null = null
    child.stdout.setEncoding('utf8').on('data', (text: string) => { output += text })
    child.stderr.setEncoding('utf8').on('data', (text: string) => { output += text })
    const timers: NodeJS.Timeout[] = []
    if (options.timeoutMs !== undefined) timers.push(setTimeout(() => {
      late = true
      killTree([child], 'SIGTERM')     // lets Playwright close its browser
      timers.push(setTimeout(() => killTree([child], 'SIGKILL'), 5000))
    }, options.timeoutMs))
    child.on('error', (error) => { output += String(error) })
    // 'close' waits for everyone who holds the output, so whatever the program left behind is ended first.
    child.on('exit', (status) => { code = status; killGroup(child.pid, 'SIGKILL') })
    child.on('close', () => {
      timers.forEach(clearTimeout)
      running.delete(child)
      resolve({ code, output, late, ms: performance.now() - began })
    })
  })
}

// The environment for a test process: nothing in it from a test run that this one may itself be part of.
export function testEnvironment(root: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra }
  for (const name of ['NODE_TEST_CONTEXT', 'MSP_RESULTS', 'MSP_THROUGH', 'MSP_NO_CHROMIUM']) if (!(name in extra)) delete env[name]
  return { ...env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} ${guard(root)}`.trim() }
}
const guard = (root: string): string => `--import=${pathToFileURL(join(root, 'tests/harness/no-network.ts')).href}`

export function readResults(file: string): Pick<FileRun, 'planned' | 'parts' | 'blocked'> {
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as ResultLine) : []
  return {
    planned: lines.filter((line) => 'planned' in line),
    parts: lines.filter((line) => 'outcome' in line),
    blocked: lines.filter((line) => 'blocked' in line).map((line) => line.blocked),
  }
}

// How long one file may take. PUB-4 runs the whole of `verify` in its clone, and gives that part 120 minutes alone.
// PERF-1 looks at 156 views for up to 20 s each, and its own limit is 58 minutes.
// CAM-1 to CAM-9 draw whole films frame by frame. That is minutes for each part, and three times that on a busy computer.
const FILE_LIMIT_MIN: Record<string, number> = { 'PUB-4': 140, 'PERF-1': 75, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`CAM-${n}`, 40])) }
export const fileTimeoutMs = (file: string): number => (FILE_LIMIT_MIN[basename(file).replace(/(\.browser)?\.test\.ts$/, '')] ?? 10) * 60_000

export async function runTestFile(file: string, { root, logs, env = {}, timeoutMs = fileTimeoutMs(file) }: RunOptions): Promise<FileRun> {
  const name = basename(file, '.test.ts')
  mkdirSync(logs, { recursive: true })
  const results = join(logs, `${name}.jsonl`)
  rmSync(results, { force: true })
  const { code, output, late, ms } = await runProgram(process.execPath, [guard(root), '--test', '--test-reporter=spec', file],
    { cwd: root, env: testEnvironment(root, { ...env, MSP_RESULTS: results }), timeoutMs })
  writeFileSync(join(logs, `${name}.log`), output)
  const read = readResults(results)

  const reported = read.parts.length
  // Without Chromium a browser part that is due is only planned.
  const expected = read.planned.filter((part) => !(env.MSP_NO_CHROMIUM && part.browser && part.due)).length
  let crash: string | undefined
  if (late) crash = `stopped after ${timeoutMs / 1000} s`
  else if (read.planned.length === 0) crash = `ended without results: ${lastLines(output)}`
  else if (reported < expected) crash = `${expected - reported} of ${expected} parts did not finish: ${lastLines(output)}`
  // A failed part makes the exit code 1 as well; its own message says more.
  else if (code !== 0 && read.blocked.length === 0 && read.parts.every(({ outcome }) => outcome === 'pass' || outcome === 'not-due')) {
    crash = `the process ended with ${code}: ${lastLines(output)}`
  }
  return { file, ...read, ...(crash !== undefined && { crash }), ms }
}

// The first line that names an error, else the last line.
function lastLines(output: string): string {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.find((line) => /^(\w*Error\b|.*\[ERR_)/.test(line)) ?? lines.at(-1) ?? 'no output'
}
