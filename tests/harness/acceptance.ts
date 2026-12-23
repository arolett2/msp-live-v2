import { AssertionError } from 'node:assert'
import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'
import { after, test } from 'node:test'
import { TESTS } from '../registry.ts'

export interface AcceptanceOptions {
  samples: number                      // the least number of things that must have been checked; at least 1
  step?: number                        // when this part falls due, if later than its test; at most 9
  browser?: true                       // needs Chromium; the part is then in <id>.browser.test.ts
  timeoutMs?: number                   // real time; default 30 s, or 120 s in a browser test
}
export interface Check {
  sample(count?: number): void         // call it beside each comparison that counts
  // The assertion for one parity row. It fails the part when it throws, and counts the row as proven when it does not.
  row(parityId: string, assertion: () => void | Promise<void>): Promise<void>
  after(cleanup: () => void | Promise<void>): void // runs last-in first-out, also after a failure
}

// One line of the results file each part writes, for tools/verify.ts.
export interface PartResult {
  id: string
  claim: string
  outcome: 'pass' | 'assertion' | 'error' | 'timeout' | 'not-due' // 'assertion': an AssertionError; 'error': any other
  message?: string
  samples: number; needed: number
  browser: boolean
  rows: string[]                       // parity rows proven
  ms: number
}
// Written when the file is loaded, before any part runs. A part that was planned and has no result did not finish.
export interface PlannedPart { planned: string; browser: boolean; due: boolean }
// no-network.ts adds the third kind.
export type ResultLine = PartResult | PlannedPart | { blocked: string }

export const LAST_STEP = 9
const CLEANUP_MS = 10_000
const write = (line: ResultLine): void => {
  const { MSP_RESULTS } = process.env
  if (MSP_RESULTS) appendFileSync(MSP_RESULTS, `${JSON.stringify(line)}\n`)
}

class TimeoutError extends Error {}
async function within(ms: number, what: string, work: () => unknown): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimeoutError(`${what} did not finish in ${ms / 1000} s`)), ms) })
  try { await Promise.race([(async () => work())(), late]) } finally { clearTimeout(timer) }
}

let onProblem: ((error: unknown) => void) | undefined // of the part that is running
// Fails the running part, for a fault that the code under test may catch, such as a request to an unknown address. In a
// plain unit test it fails that test, as an uncaught exception.
export function failPart(error: Error): void {
  if (onProblem) onProblem(error)
  else queueMicrotask(() => { throw error })
}

let timedOut = false
// What a timed-out part left running would keep the process, and so the whole run, waiting.
after(() => { if (timedOut) setTimeout(() => process.exit(1), 1000).unref() })

// One part of one test. The file is tests/acceptance/<id>.test.ts, or <id>.browser.test.ts for the parts that need
// Chromium, and holds only that ID's parts. A part in the wrong file throws.
export const acceptance = (id: string, claim: string, options: AcceptanceOptions, run: (check: Check) => void | Promise<void>): void => {
  const browser = options.browser ?? false
  const entry = TESTS.find((test) => test.id === id)
  if (!entry) throw new Error(`${id} is not in tests/registry.ts`)
  const file = `${id}${browser ? '.browser' : ''}.test.ts`
  if (basename(process.argv[1] ?? '') !== file) throw new Error(`this part of ${id} belongs in ${file}`)
  const { samples: needed } = options
  if (!Number.isInteger(needed) || needed < 1) throw new Error(`${id}: samples must be at least 1`)

  // A part that falls due too late, or at NaN, would never run, and its ID would pass without it.
  const step = options.step ?? entry.step
  if (!Number.isInteger(step) || step < entry.step || step > LAST_STEP) throw new Error(`${id}: step must be a whole number from ${entry.step} to ${LAST_STEP}, not ${step}`)

  const due = step <= Number(process.env.MSP_THROUGH ?? LAST_STEP)
  write({ planned: id, browser, due })
  if (!due) {
    test(`${id} ${claim}`, { skip: `due in step ${step}` })
    write({ id, claim, outcome: 'not-due', samples: 0, needed, browser, rows: [], ms: 0 })
    return
  }
  // tools/verify.ts sets this when there is no Chromium. It needs the plan, to say what was not run.
  if (browser && process.env.MSP_NO_CHROMIUM) return

  test(`${id} ${claim}`, async () => {
    const began = performance.now()
    const problems: unknown[] = []
    const rows: string[] = []
    const asserting: Promise<void>[] = []
    const cleanups: (() => void | Promise<void>)[] = []
    let samples = 0
    let ended = false
    onProblem = (error) => { problems.push(error) }

    const check: Check = {
      sample(count = 1) {
        if (!Number.isInteger(count) || count < 0) throw new Error(`${count} is not a number of samples`)
        samples += count
      },
      row(parityId, assertion) {
        const done = (async () => { await assertion(); rows.push(parityId) })()
        asserting.push(done)
        done.catch(() => {}) // reported below, also when the test forgot to wait for it
        return done
      },
      after(cleanup) {
        // A part that timed out goes on running, and what it opens then must be closed too.
        if (ended) void (async () => cleanup())().catch(() => {})
        else cleanups.push(cleanup)
      },
    }

    try {
      await within(options.timeoutMs ?? (browser ? 120_000 : 30_000), 'the test', async () => {
        await run(check)
        for (const row of await Promise.allSettled(asserting)) if (row.status === 'rejected') throw row.reason
      })
    } catch (error) { problems.unshift(error) }
    if (problems.length === 0 && samples < needed) problems.push(new Error(`${samples} samples, ${needed} needed`))
    ended = true
    for (const cleanup of cleanups.reverse()) {
      try { await within(CLEANUP_MS, 'a cleanup', cleanup) } catch (error) { problems.push(error) }
    }
    onProblem = undefined

    const result: PartResult = { id, claim, outcome: 'pass', samples, needed, browser, rows, ms: Math.round(performance.now() - began) }
    timedOut ||= problems.some((problem) => problem instanceof TimeoutError)
    if (problems.length > 0) {
      const [first] = problems
      result.outcome = first instanceof AssertionError ? 'assertion' : first instanceof TimeoutError ? 'timeout' : 'error'
      result.message = first instanceof Error ? first.message : String(first)
    }
    write(result)
    if (problems.length > 1) throw new AggregateError(problems, problems.map(String).join('\n'))
    if (problems.length > 0) throw problems[0]
  })
}
