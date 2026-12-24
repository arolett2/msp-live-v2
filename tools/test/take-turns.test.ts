import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const module = fileURLToPath(new URL('../dev/take-turns.ts', import.meta.url))

// Each run writes when it begins and ends, and works for 300 ms.
const run = (root: string, log: string): Promise<string> => new Promise((resolve, reject) => {
  const program = `const { takeTurn } = await import(${JSON.stringify(module)}); const { appendFileSync } = await import('node:fs')
    await takeTurn(${JSON.stringify(root)}, console.log, 20)
    appendFileSync(${JSON.stringify(log)}, 'begin\\n'); await new Promise((r) => setTimeout(r, 300)); appendFileSync(${JSON.stringify(log)}, 'end\\n')`
  const child = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] })
  let said = ''
  child.stdout.on('data', (data: Buffer) => { said += data })
  child.on('error', reject)
  child.on('close', (code) => code === 0 ? resolve(said) : reject(new Error(`ended with ${code}`)))
})

test('full runs in one repository take turns, also after one that was killed', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'take-turns-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', root])
  const log = join(root, 'log'), turn = join(root, '.git/verify-turn')
  writeFileSync(turn, '999999999') // no process has this number: its run was killed
  await run(root, log)
  const said = await Promise.all([run(root, log), run(root, log), run(root, log)])
  assert.equal(readFileSync(log, 'utf8'), 'begin\nend\n'.repeat(4))
  assert.ok(said.some((text) => /Another full run \(process \d+\) is under way/.test(text)), 'it says why it waits')
  assert.throws(() => readFileSync(turn), 'nothing is left behind')
})

test('outside a git repository nobody waits', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'take-turns-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.equal(await run(root, join(root, 'log')), '')
})

test('a folder inside a repository does not wait: a full run whose unit tests make a small one would wait for itself', { timeout: 20_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'take-turns-')), inside = join(root, 'test-results/tmp/repository-1')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', root])
  mkdirSync(inside, { recursive: true })
  writeFileSync(join(root, '.git/verify-turn'), String(process.pid)) // the run that this one is a part of
  assert.equal(await run(inside, join(root, 'log')), '')
})
