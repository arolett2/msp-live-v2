// The rules of tools/verify.ts, without running anything: do the lists agree, and what do the results mean?
import { basename } from 'node:path'
import type { Command, TestEntry } from '../tests/registry.ts'
import type { FileRun } from './acceptance-run.ts'

export interface ParityRow { id: string; test: string; private: boolean }

// '| P-A01 | what it does | old code | SRC-2 | P |': the test is the last but one, because section F has a column more.
export function parityRows(markdown: string): ParityRow[] {
  return markdown.split('\n').filter((line) => /^\| P-/.test(line)).map((line) => {
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    return { id: cells[0]!, test: cells.at(-2) ?? '', private: cells.at(-1) === 'P' }
  })
}

// The IDs in the tables of SPEC.md section 12.
export function specIds(markdown: string): string[] {
  const section = markdown.split(/^## /m).find((text) => text.startsWith('12. ')) ?? ''
  return [...section.matchAll(/^\| ([A-Z]+-\d+P?) /gm)].map((match) => match[1]!)
}

export interface Lists {
  tests: TestEntry[]
  pageRows: Record<string, number>
  lateRows: Record<string, number>
  noMutant: string[]
  spec: string[]
  parity: ParityRow[]
}

const repeated = (ids: string[]): string[] => [...new Set(ids.filter((id, at) => ids.indexOf(id) !== at))]

// `files`: every test file, by its path.
export function registryProblems({ tests, pageRows, lateRows, noMutant, spec, parity }: Lists, files: Record<string, string>): string[] {
  const problems: string[] = []
  const registered = new Map(tests.map((test) => [test.id, test]))
  const rows = new Map(parity.map((row) => [row.id, row]))
  if (spec.length === 0) problems.push('no test IDs found in SPEC.md section 12')
  if (parity.length === 0) problems.push('no rows found in spec/PARITY.md')
  for (const id of repeated(tests.map((test) => test.id))) problems.push(`${id} is in the registry twice`)
  for (const id of repeated(spec)) problems.push(`${id} is in SPEC.md twice`)
  for (const id of repeated(parity.map((row) => row.id))) problems.push(`${id} is in PARITY.md twice`)
  for (const id of spec) if (!registered.has(id)) problems.push(`${id} is in SPEC.md but not in the registry`)
  for (const id of registered.keys()) if (!spec.includes(id)) problems.push(`${id} is in the registry but not in SPEC.md`)
  for (const id of noMutant) if (!registered.has(id)) problems.push(`${id} in NO_MUTANT is not in the registry`)
  for (const row of parity) if (!registered.has(row.test)) problems.push(`${row.id} names the test '${row.test}', which is not in the registry`)
  for (const id of [...Object.keys(pageRows), ...Object.keys(lateRows)]) if (!rows.has(id)) problems.push(`${id} in the registry is not in PARITY.md`)

  for (const [path, text] of Object.entries(files)) {
    const match = /^(.+?)(\.browser)?\.test\.ts$/.exec(basename(path))
    if (!match || !registered.has(match[1]!)) { problems.push(`${path} is not named after a test in the registry`); continue }
    for (const [, id] of text.matchAll(/\brow\(\s*['"`](P-\w+)/g)) {
      if (!rows.has(id!)) problems.push(`${path} proves ${id}, which is not in PARITY.md`)
      else if (id! in pageRows && !match[2]) problems.push(`${path} proves ${id}, which the page shows: it belongs in a browser test`)
    }
  }
  return problems
}

// ---------------------------------------------------------------- which rows are due, and which are proven

export const PRIVATE_ROWS_TEST = 'PAR-2P' // proves every row marked P once more, with the private plugins

export interface DueRow { id: string; test: string; browser: boolean }
export function dueRows(lists: Lists, command: Command, through: number): DueRow[] {
  const entry = (id: string): TestEntry => lists.tests.find((test) => test.id === id)!
  const due = lists.parity.flatMap((row) => {
    const test = entry(row.test)
    const step = lists.lateRows[row.id] ?? lists.pageRows[row.id] ?? test.step
    return test.command === command && step <= through ? [{ id: row.id, test: row.test, browser: test.browser || row.id in lists.pageRows }] : []
  })
  const again = entry(PRIVATE_ROWS_TEST)
  if (again.command === command && again.step <= through) {
    due.push(...lists.parity.filter((row) => row.private).map((row) => ({ id: row.id, test: again.id, browser: again.browser })))
  }
  return due
}

export const isProven = (row: DueRow, runs: FileRun[]): boolean => runs.some((run) =>
  run.parts.some((part) => part.id === row.test && (part.browser || !row.browser) && part.rows.includes(row.id)))

// ---------------------------------------------------------------- one line for each ID

export interface Line { id: string; status: 'PASS' | 'FAIL' | 'NOT RUN' | 'not due'; note: string; ms?: number }

// `needs`: a precondition that is missing. `runs`: the runs of its files that exist.
// `missing`: a file that must exist and does not.
export function judge(test: TestEntry, { runs, missing, needs, noChromium }: { runs: FileRun[]; missing?: string | undefined; needs?: string | undefined; noChromium?: boolean }): Line {
  const { id } = test
  const ms = runs.reduce((sum, run) => sum + run.ms, 0)
  const fail = (note: string): Line => ({ id, status: 'FAIL', note: oneLine(note), ms })
  if (needs !== undefined) return { id, status: 'NOT RUN', note: `needs ${needs}` }

  const all = runs.flatMap((run) => run.parts.filter((part) => part.id === id))
  const parts = all.filter((part) => part.outcome !== 'not-due'), later = all.length - parts.length
  for (const part of parts) if (part.outcome !== 'pass') return fail(part.message || part.outcome)
  for (const run of runs) {
    if (run.crash !== undefined) return fail(run.crash)
    if (run.blocked.length > 0) return fail(`tried to connect to ${[...new Set(run.blocked)].join(', ')}`)
  }
  if (missing !== undefined) return fail(`missing ${missing}`)
  const waiting = noChromium && runs.some((run) => run.planned.some((part) => part.browser && part.due))
  if (waiting) return { id, status: 'NOT RUN', note: 'needs Chromium', ms }
  // A part in the test's main file, not only one for a row the page shows.
  if (!parts.some((part) => part.browser === test.browser)) return fail('missing: no part of it is due')
  const samples = parts.reduce((sum, part) => sum + part.samples, 0)
  const leftOut = parts.flatMap(({ claim }) => LEFT_OUT.exec(claim)?.[1] ?? []).map((what) => `; ${what}`).join('')
  return { id, status: 'PASS', note: `${samples} samples${later > 0 ? `, ${later} part${later === 1 ? '' : 's'} not due` : ''}${leftOut}`, ms }
}
// PUB-1 and PUB-2 pass on a computer without the private patterns or OLD_APP, and say in brackets at the end of a claim
// what they did NOT look at. A pass must not hide that.
const LEFT_OUT = /\(([^()]*\bNOT\b[^()]*)\)$/

export const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 200 ? `${line.slice(0, 197)}...` : line
}

export function format({ id, status, note, ms }: Line): string {
  const text = `${status} ${id}  ${note}`
  return status === 'PASS' && ms !== undefined ? `${text}  ${(ms / 1000).toFixed(1)} s` : text
}

// ---------------------------------------------------------------- what a deliberate fault did

export interface Verdict { status: 'CAUGHT' | 'MISSED' | 'INVALID'; why: string }

// Caught only by the test's own assertion. A fault that crashes the program, or makes it hang, proves nothing about the
// test. 'MISSED' means that everything passed.
export function caught(runs: FileRun[]): Verdict {
  const parts = runs.flatMap((run) => run.parts.filter((part) => part.outcome !== 'not-due'))
  const broken = parts.find((part) => part.outcome === 'error' || part.outcome === 'timeout')
  const asserted = parts.find((part) => part.outcome === 'assertion')
  const crash = runs.find((run) => run.crash !== undefined)?.crash
  const blocked = runs.flatMap((run) => run.blocked)
  if (parts.length === 0 && crash === undefined) return { status: 'INVALID', why: 'its test has no part to run' }
  if (broken) return { status: 'INVALID', why: oneLine(`${broken.outcome}, not an assertion: ${broken.message}`) }
  if (crash !== undefined) return { status: 'INVALID', why: oneLine(crash) }
  if (asserted) return { status: 'CAUGHT', why: oneLine(asserted.message || 'an assertion') }
  if (blocked.length > 0) return { status: 'INVALID', why: `tried to connect to ${blocked.join(', ')}` }
  return { status: 'MISSED', why: 'every part passed with the fault in place' }
}
