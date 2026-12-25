import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileTimeoutMs, runProgram } from '../acceptance-run.ts'
import { smallRepository, runTool } from './small-repository.ts'

const PASSES = (id: string): string => `acceptance('${id}', 'passes', { samples: 1 }, (check) => { check.sample() })`

test('verify gives each ID its line and fails for everything that is not a pass', async () => {
  const ids = ['AAA-1', 'AAA-2', 'AAA-3', 'AAA-4', 'AAA-5', 'AAA-6', 'AAA-7', 'AAA-8', 'AAA-9']
  const file = (n: number): string => `tests/acceptance/AAA-${n}.test.ts`
  const root = smallRepository([...ids.map((id) => ({ id })), { id: 'BBB-1', step: 1 }, { id: 'CCC-1', command: 'verify:perf' }], {
    [file(1)]: `acceptance('AAA-1', 'passes', { samples: 3 }, async (check) => { check.sample(4); await check.row('P-A01', () => {}) })
      acceptance('AAA-1', 'is for later', { samples: 1, step: 1 }, () => { throw new Error('ran too early') })`,
    [file(2)]: `acceptance('AAA-2', 'checks nothing', { samples: 1 }, () => {})`,
    [file(3)]: `acceptance('AAA-3', 'is wrong', { samples: 1 }, (check) => { check.sample(); assert.equal(1, 2) })`,
    // AAA-4 has no file
    [file(5)]: `import { spawnSync } from 'node:child_process'
      acceptance('AAA-5', 'hides a connection', { samples: 1 }, (check) => {
        spawnSync(process.execPath, ['-e', "fetch('http://192.0.2.1/').catch(() => {})"], { env: {} }); check.sample() })`,
    [file(6)]: `${PASSES('AAA-6')}\nacceptance('AAA-6', 'leaves', { samples: 1 }, () => { process.exit(0) })`,
    [file(7)]: `acceptance('AAA-7', 'is all for later', { samples: 1, step: 1 }, () => {})`,
    [file(8)]: `acceptance('AAA-8', 'has a late error', { samples: 1 }, async (check) => {
      check.sample(); setTimeout(() => { throw new Error('nobody waited') }, 1); await new Promise((r) => setTimeout(r, 50)) })`,
    [file(9)]: PASSES('AAA-9'),
  }, { rows: '| P-A01 | what | where | AAA-1 | |\n| P-A02 | what | where | AAA-9 | |\n| P-A03 | what | where | BBB-1 | |\n' })
  const { code, output } = await runTool(root, 'tools/verify.ts', '--through', '0')
  const line = (id: string): string => output.split('\n').find((text) => text.includes(` ${id} `)) ?? ''

  assert.equal(code, 1)
  assert.match(line('typecheck'), /^PASS/, output)
  assert.match(line('unit'), /^PASS unit tests  1 test in 1 file  \d/)
  assert.match(line('AAA-1'), /^PASS AAA-1  4 samples, 1 part not due  \d+\.\d s$/)
  assert.match(line('AAA-2'), /^FAIL AAA-2  0 samples, 1 needed/)
  assert.match(line('AAA-3'), /^FAIL AAA-3  .*1 !== 2/)
  assert.match(line('AAA-4'), /^FAIL AAA-4  missing/)
  assert.match(line('AAA-5'), /^FAIL AAA-5  tried to connect to 192\.0\.2\.1:80/)
  assert.match(line('AAA-6'), /^FAIL AAA-6  1 of 2 parts did not finish/)
  assert.match(line('AAA-7'), /^FAIL AAA-7  missing/)
  assert.match(line('AAA-8'), /^FAIL AAA-8  the process ended with 1: .*nobody waited/)
  assert.match(line('AAA-9'), /^PASS/)
  assert.match(line('BBB-1'), /^not due BBB-1  step 1$/)
  assert.match(output, /^NOT PROVEN P-A02 /m)
  assert.doesNotMatch(output, /NOT PROVEN P-A0[13]/)
  assert.doesNotMatch(output, /^\S+( \S+)? CCC-1/m, 'it belongs to another command')
  assert.match(output, /verify:perf \(CCC-1\)/)
  assert.match(output, /4 passed, 7 failed, 0 not run, 1 not due/)
  assert.match(output.trimEnd(), /verify --through 0: FAILED$/, 'the verdict is the last line')
  assert.equal(JSON.parse(readFileSync(join(root, 'test-results/verify.json'), 'utf8')).passed, false)

  const one = await runTool(root, 'tools/verify.ts', '--only', 'AAA-1', '--through', '0')
  assert.equal(one.code, 0, one.output)
  assert.match(one.output, /This says nothing about a step/)
  assert.doesNotMatch(one.output, /AAA-2/)

  const shared = await runTool(root, 'tools/verify.ts', '--part', '2/3', '--through', '0')
  assert.deepEqual(shared.output.match(/^(?:PASS|FAIL|not due) [A-Z]+-\d/gm), ['FAIL AAA-2', 'FAIL AAA-5', 'FAIL AAA-8'], 'every third one, from the second')
  const rest = await runTool(root, 'tools/verify.ts', '--except', 'AAA-2,AAA-3', '--part', '2/3', '--through', '0')
  assert.deepEqual(rest.output.match(/^(?:PASS|FAIL|not due) [A-Z]+-\d/gm), ['FAIL AAA-4', 'FAIL AAA-7', 'not due BBB-1'], 'every third one of the others')
  assert.match(rest.output, /This says nothing about a step/)

  for (const [wrong, message] of [
    [['--part', '3/2'], /needs a part/], [['--part', '2'], /needs a part/], [['--only', 'AAA-1', '--part', '2/2'], /nothing to run/],
    [['--only', 'AAA-1', '--except', 'AAA-1'], /nothing to run/], [['--except', 'ZZZ-1'], /not in tests\/registry/],
    [['--only', 'CCC-1'], /belongs to verify:perf/], [['--only', 'ZZZ-1'], /not in tests\/registry/], [['--through', 'x'], /needs a step/],
    [['--command', 'verify:nothing'], /unknown command/], [['--trough', '1'], /trough/],
  ] as const) {
    const refused = await runTool(root, 'tools/verify.ts', ...wrong)
    assert.equal(refused.code, 1)
    assert.match(refused.output, message)
  }
})

test('a unit test that did not run is no pass', async () => {
  const plain = (code: string): Record<string, string> =>
    ({ 'tools/test/two.test.ts': `import assert from 'node:assert/strict'\nimport { test, suite } from 'node:test'\n${code}` })
  for (const [files, message] of [
    [plain("test('broken', { todo: true }, () => { assert.equal(1, 2) })"), /to do: broken/],
    [plain("test('later', { todo: true }, () => {})"), /to do: later/],
    [plain("test.skip('off', () => {})"), /skipped: off/],
    [plain("test('outer', async (t) => { await t.test('inner', { skip: true }, () => {}) })"), /skipped: inner/],
    [plain("suite('empty', () => {})"), /no test in it/],
    [plain('export {}'), /no test in it/],
    [plain("test('wrong', () => { assert.equal(1, 2) })"), /1 !== 2/],
  ] as const) {
    const { code, output } = await runTool(smallRepository([{ id: 'AAA-1' }], files), 'tools/dev/unit.ts')
    assert.equal(code, 1, output)
    assert.match(output, message)
  }
  const none = smallRepository([{ id: 'AAA-1' }], { 'tests/acceptance/AAA-1.test.ts': PASSES('AAA-1') }, { rows: '| P-A01 | what | where | AAA-1 | |\n' })
  rmSync(join(none, 'tools/test'), { recursive: true })
  const { code, output } = await runTool(none, 'tools/verify.ts', '--through', '0')
  assert.equal(code, 1)
  assert.match(output, /^FAIL unit tests/m)
  assert.match(output, /no unit tests/)
})

test('unit tests run behind the network guard without verify too', async () => {
  const root = smallRepository([{ id: 'AAA-1' }], { 'tools/test/two.test.ts': `import assert from 'node:assert/strict'
import { test } from 'node:test'
test('guarded', () => { assert.ok(process.env.NODE_OPTIONS?.includes(new URL('../../tests/harness/no-network.ts', import.meta.url).href)) })` })
  const { NODE_OPTIONS: _, NODE_TEST_CONTEXT: _context, ...env } = process.env
  const { code, output } = await runProgram(process.execPath, ['tools/dev/unit.ts'], { cwd: root, env })
  assert.equal(code, 0, output)
  assert.match(output, /^2 tests in 2 files$/m)
})

test('a test whose precondition is missing is not run, and that is no pass', async () => {
  const root = smallRepository([{ id: 'AAA-1' }, { id: 'CCC-1', command: 'verify:private' }], { 'tests/acceptance/CCC-1.test.ts': PASSES('CCC-1') })
  const { OLD_APP } = process.env
  delete process.env.OLD_APP
  try {
    const { code, output } = await runTool(root, 'tools/verify.ts', '--command', 'verify:private', '--through', '0')
    assert.match(output, /^NOT RUN CCC-1  needs OLD_APP$/m)
    assert.equal(code, 1)
  } finally { if (OLD_APP !== undefined) process.env.OLD_APP = OLD_APP }
})

test('a row the page shows needs its browser file, and lists that disagree stop everything', async () => {
  const files = { 'tests/acceptance/AAA-1.test.ts': PASSES('AAA-1') }
  const root = smallRepository([{ id: 'AAA-1' }], files, { pageRows: { 'P-A01': 1 } })
  const { code, output } = await runTool(root, 'tools/verify.ts', '--through', '1', '--only', 'AAA-1')
  assert.equal(code, 1)
  assert.match(output, /^FAIL AAA-1  missing AAA-1\.browser\.test\.ts$/m)

  const wrong = await runTool(smallRepository([{ id: 'AAA-1' }], files, { pageRows: { 'P-Z99': 1 } }), 'tools/verify.ts')
  assert.equal(wrong.code, 1)
  assert.match(wrong.output, /P-Z99/)
  assert.doesNotMatch(wrong.output, /PASS/)
})

test('the two long tests may take their time', () => {
  assert.deepEqual(['PUB-4.browser', 'PERF-1.browser', 'PUB-1', 'API-6.browser'].map((name) => fileTimeoutMs(`tests/acceptance/${name}.test.ts`) / 60_000), [140, 75, 10, 10])
})

test('a program that is stopped takes along what it started in a group of its own', async () => {
  const code = `const { pid } = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' }); console.log(pid); setTimeout(() => {}, 60000)`
  const { output, late } = await runProgram(process.execPath, ['-e', code], { cwd: '.', env: process.env, timeoutMs: 3000 })
  assert.ok(late)
  const pid = Number(output)
  assert.ok(pid > 1, output)
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.throws(() => process.kill(pid, 0), /ESRCH/)
})
