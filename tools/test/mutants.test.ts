import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { smallRepository, runTool } from './small-repository.ts'

const patch = (to: string): string => `diff --git a/code.ts b/code.ts
--- a/code.ts
+++ b/code.ts
@@ -1 +1 @@
-export const answer = (): number => 42
+${to}
`
const uses = (id: string, line: string): string => `import { answer } from '../../code.ts'
acceptance('${id}', 'the answer', { samples: 1 }, (check) => { check.sample(); ${line} })`
const checks = 'assert.equal(answer(), 42)'

test('a fault is caught, missed or invalid, and nothing is left behind', async () => {
  const wrong = patch('export const answer = (): number => 41')
  const cases: [id: string, line: string, patch: string | undefined, verdict: RegExp][] = [
    ['AAA-1', checks, wrong, /^CAUGHT AAA-1  .*41 !== 42/m],
    ['AAA-2', 'answer()', wrong, /^MISSED AAA-2 /m],
    ['AAA-4', checks, patch("export const answer = (): number => 'x'"), /^INVALID AAA-4  the faulty code does not compile/m],
    ['AAA-5', checks, wrong.replace('=> 42', '=> 43'), /^INVALID AAA-5  the patch does not apply/m],
    ['AAA-6', 'assert.fail("always")', wrong, /^INVALID AAA-6  fails without the fault: always/m],
    ['AAA-7', checks, undefined, /^INVALID AAA-7  no tests\/mutants\/AAA-7\.patch/m],
    // A test of the tracked files must see a file that a patch adds.
    ['AAA-8', `assert.equal(execFileSync('git', ['ls-files', 'extra.txt']).length, 0)`,
      'diff --git a/extra.txt b/extra.txt\nnew file mode 100644\n--- /dev/null\n+++ b/extra.txt\n@@ -0,0 +1 @@\n+extra\n', /^CAUGHT AAA-8 /m],
  ]
  const files: Record<string, string> = { 'code.ts': 'export const answer = (): number => 42\n' }
  for (const [id, line, text] of cases) {
    files[`tests/acceptance/${id}.test.ts`] = `import { execFileSync } from 'node:child_process'\nvoid execFileSync\n${uses(id, line)}`
    if (text !== undefined) files[`tests/mutants/${id}.patch`] = text
  }
  const root = smallRepository(cases.map(([id]) => ({ id })), files)
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'all')

  const { code, output } = await runTool(root, 'tools/mutants.ts')
  for (const [, , , verdict] of cases) assert.match(output, verdict)
  assert.match(output, /2 caught, 1 missed, 4 invalid/)
  assert.equal(code, 1)
  assert.deepEqual(existsSync(join(root, '.work')) ? readdirSync(join(root, '.work')) : [], [])
  assert.equal(git('branch', '--list', 'task/*'), '')
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1)

  const one = await runTool(root, 'tools/mutants.ts', '--only', 'AAA-1')
  assert.equal(one.code, 0, one.output)
})
