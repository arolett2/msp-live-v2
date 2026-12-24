// The tests of the tests: puts each deliberate fault of tests/mutants/ into a copy of the current commit, and sees
// whether its test notices. docs/ARCHITECTURE.md, "Mutants". node tools/mutants.ts [--only ID,ID] [--through N]
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { LAST_STEP, NO_MUTANT, TESTS } from '../tests/registry.ts'
import { runProgram, runTestFile, stopAll, testEnvironment, testFile } from './acceptance-run.ts'
import type { FileRun } from './acceptance-run.ts'
import { caught, oneLine } from './verify-rules.ts'
import type { Verdict } from './verify-rules.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const commit = git('rev-parse', 'HEAD')
const mainFolder = join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), '..')

const { values } = parseArgs({ options: { only: { type: 'string' }, through: { type: 'string', default: String(LAST_STEP) } } })
if (!/^\d$/.test(values.through)) throw new Error(`--through needs a step from 0 to ${LAST_STEP}, not '${values.through}'`)
const all = TESTS.filter((test) => test.command === 'verify' && !NO_MUTANT.includes(test.id) && test.step <= Number(values.through)).map((test) => test.id)
const ids = values.only?.split(',').map((id) => id.trim()) ?? all
for (const id of ids) if (!all.includes(id)) throw new Error(`${id} has no deliberate fault: it is private, exempt, not due yet or not in the registry`)
if (git('status', '--porcelain')) console.log('There are uncommitted changes. They are not tested: this uses the last commit.')

function remove(id: string): void {
  const folder = join(mainFolder, '.work', `mutant-${id}`), branch = `task/mutant-${id}`
  rmSync(folder, { recursive: true, force: true })
  git('worktree', 'prune')
  if (git('branch', '--list', branch)) git('branch', '-D', branch)
}

async function runBoth(folder: string, id: string, stage: string): Promise<FileRun[]> {
  const runs: FileRun[] = []
  for (const browser of [false, true]) {
    const file = testFile(folder, id, browser)
    if (file) runs.push(await runTestFile(file, { root: folder, logs: join(root, 'test-results', 'mutants', stage), env: { MSP_THROUGH: values.through } }))
  }
  return runs
}

async function tryMutant(id: string): Promise<Verdict> {
  const invalid = (why: string): Verdict => ({ status: 'INVALID', why: oneLine(why) })
  remove(id)                           // what an interrupted run left
  try {
    const folder = execFileSync(join(root, 'tools/dev/worktree.sh'), [`mutant-${id}`, commit], { cwd: root, encoding: 'utf8' }).trim()
    const patch = join(folder, 'tests/mutants', `${id}.patch`)
    if (!existsSync(patch)) return invalid(`no tests/mutants/${id}.patch`)
    const before = caught(await runBoth(folder, id, 'without'))
    if (before.status !== 'MISSED') return invalid(`fails without the fault: ${before.why}`)

    const gitEnv = { cwd: folder, env: process.env }
    // --index also stages the change, because some tests look at the tracked files.
    const applied = await runProgram('git', ['apply', '--index', patch], gitEnv)
    if (applied.code !== 0) return invalid(`the patch does not apply: ${applied.output}`)
    const types = await runProgram(process.execPath, ['node_modules/typescript/bin/tsc', '-p', '.'], { cwd: folder, env: testEnvironment(folder, {}) })
    if (types.code !== 0) return invalid(`the faulty code does not compile: ${types.output}`)
    return caught(await runBoth(folder, id, 'with'))
  } finally { remove(id) }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { stopAll(); process.exit(1) })
const count = { CAUGHT: 0, MISSED: 0, INVALID: 0 }
for (const id of ids) {
  const { status, why } = await tryMutant(id)
  count[status]++
  console.log(`${status} ${id}  ${why}`)
}
console.log(`\n${count.CAUGHT} caught, ${count.MISSED} missed, ${count.INVALID} invalid`)
process.exitCode = count.CAUGHT === ids.length ? 0 : 1
