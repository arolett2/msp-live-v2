import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repositoryRoot } from '../../tests/harness/folders.ts'
import type { PartResult } from '../../tests/harness/acceptance.ts'
import { LATE_ROWS, NO_MUTANT, PAGE_ROWS, TESTS } from '../../tests/registry.ts'
import type { TestEntry } from '../../tests/registry.ts'
import type { FileRun } from '../acceptance-run.ts'
import { caught, dueRows, isProven, judge, parityRows, registryProblems, specIds } from '../verify-rules.ts'
import type { Lists } from '../verify-rules.ts'

const read = (path: string): string => readFileSync(join(repositoryRoot, path), 'utf8')
const real: Lists = {
  tests: TESTS, pageRows: PAGE_ROWS, lateRows: LATE_ROWS, noMutant: NO_MUTANT,
  spec: specIds(read('SPEC.md')), parity: parityRows(read('spec/PARITY.md')),
}
const part = (values: Partial<PartResult>): PartResult =>
  ({ id: 'ENG-2', claim: '', outcome: 'pass', samples: 1, needed: 1, browser: false, rows: [], ms: 1, ...values })
const run = (parts: PartResult[], more: Partial<FileRun> = {}): FileRun => ({ file: '', planned: [], parts, blocked: [], ms: 1000, ...more })
const entry = (id: string): TestEntry => TESTS.find((candidate) => candidate.id === id)!

test('the real lists agree, and each kind of disagreement is found', () => {
  assert.deepEqual(registryProblems(real, {}), [])
  assert.equal(real.spec.length, TESTS.length)
  const without = <T>(list: T[], at: number): T[] => list.filter((_, index) => index !== at)
  const wrong: [Partial<Lists>, Record<string, string>, RegExp][] = [
    [{ tests: without(TESTS, 0) }, {}, /PUB-3 is in SPEC\.md but not/],
    [{ spec: without(real.spec, 0) }, {}, /SRC-1 is in the registry but not/],
    [{ tests: [...TESTS, TESTS[0]!] }, {}, /PUB-3 is in the registry twice/],
    [{ pageRows: { 'P-Z01': 5 } }, {}, /P-Z01 in the registry/],
    [{ lateRows: { 'P-Z02': 5 } }, {}, /P-Z02 in the registry/],
    [{ parity: [...real.parity, { id: 'P-Z03', test: 'SRC-99', private: false }] }, {}, /P-Z03 names the test 'SRC-99'/],
    [{}, { 'tests/acceptance/SRC2.test.ts': '' }, /not named after a test/],
    [{}, { 'tests/acceptance/ENG-2.test.ts': "check.row('P-B03', f)" }, /P-B03, which the page shows/],
    [{}, { 'tests/acceptance/ENG-2.test.ts': "check.row('P-B99', f)" }, /P-B99, which is not in/],
  ]
  for (const [change, files, message] of wrong) assert.match(registryProblems({ ...real, ...change }, files).join('\n'), message)
  assert.deepEqual(registryProblems(real, { 'tests/acceptance/ENG-2.browser.test.ts': "check.row('P-B03', f)" }), [])
})

test('rows fall due with their test, their page or their control, and private ones once more', () => {
  const due = (command: 'verify' | 'verify:private', through: number): string[] => dueRows(real, command, through).map((row) => row.id)
  assert.deepEqual(due('verify', 0), [])
  assert.ok(due('verify', 1).includes('P-A01'))
  assert.ok(!due('verify', 4).includes('P-B03') && due('verify', 5).includes('P-B03'), 'page row')
  assert.ok(!due('verify', 5).includes('P-F06') && due('verify', 7).includes('P-F06'), 'late row')
  assert.equal(due('verify', 9).length, real.parity.length)
  assert.deepEqual(due('verify:private', 7), [])
  assert.deepEqual(due('verify:private', 8), real.parity.filter((row) => row.private).map((row) => row.id))
  assert.ok(real.parity.some((row) => row.private))
})

test('a row is proven only in its own test, and a page row only in a browser', () => {
  const page = { id: 'P-B03', test: 'ENG-2', browser: true }
  assert.equal(isProven(page, [run([part({ rows: ['P-B03'] })])]), false)
  assert.equal(isProven(page, [run([part({ rows: ['P-B03'], browser: true })])]), true)
  assert.equal(isProven(page, [run([part({ rows: ['P-B03'], browser: true, id: 'ENG-1' })])]), false)
})

test('an ID passes only when every due part passed and nothing else went wrong', () => {
  const line = (runs: FileRun[], more = {}): string => { const { status, note } = judge(entry('ENG-2'), { runs, ...more }); return `${status} ${note}` }
  assert.equal(line([run([part({ samples: 2 }), part({ samples: 3 })])]), 'PASS 5 samples')
  assert.equal(line([run([part({}), part({ outcome: 'timeout', message: 'too\n slow' })])]), 'FAIL too slow')
  assert.equal(line([run([part({})], { crash: 'gone' })]), 'FAIL gone')
  assert.match(line([run([part({})], { blocked: ['a:1'] })]), /^FAIL tried to connect to a:1/)
  assert.match(line([run([part({ browser: true })])]), /^FAIL missing/, 'only a page part')
  assert.match(line([run([part({ id: 'ENG-1' })])]), /^FAIL missing/)
  assert.match(line([]), /^FAIL missing/)
  const planned = [{ planned: 'ENG-2', browser: true, due: true }]
  assert.equal(line([run([part({})]), run([], { planned })], { noChromium: true }), 'NOT RUN needs Chromium')
  assert.equal(line([run([part({ outcome: 'error', message: 'x' })]), run([], { planned })], { noChromium: true }), 'FAIL x')
  assert.equal(line([run([part({})]), run([], { planned: [{ ...planned[0]!, due: false }] })], { noChromium: true }), 'PASS 1 samples')
})

test('a pass says what was not looked at', () => {
  const note = (claim: string): string => judge(entry('PUB-1'), { runs: [run([part({ id: 'PUB-1', claim }), part({ id: 'PUB-1', claim: 'all of it (really)' })])] }).note
  assert.equal(note('no key and the private patterns'), '2 samples')
  // The words of the tests themselves: with other words this would show nothing.
  for (const [id, name] of [['PUB-1', 'ABSENT'], ['PUB-2', 'NOT_COMPARED']] as const) {
    const words = new RegExp(`^const ${name} = '(.+)'$`, 'm').exec(read(`tests/acceptance/${id}.test.ts`))?.[1]
    assert.ok(words, id)
    assert.equal(note(`no key (${words})`), `2 samples; ${words}`)
  }
})

test('a fault is caught only by an assertion', () => {
  const status = (parts: PartResult[], more: Partial<FileRun> = {}): string => caught([run(parts, more)]).status
  assert.equal(status([part({}), part({ outcome: 'assertion' })]), 'CAUGHT')
  assert.equal(status([part({})]), 'MISSED')
  assert.equal(status([part({ outcome: 'assertion' }), part({ outcome: 'error' })]), 'INVALID')
  assert.equal(status([part({ outcome: 'timeout' })]), 'INVALID')
  assert.equal(status([part({ outcome: 'assertion' })], { crash: 'gone' }), 'INVALID')
  assert.equal(status([]), 'INVALID')
  assert.equal(status([part({ outcome: 'not-due' })]), 'INVALID')
})
