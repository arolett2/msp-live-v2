import { notBuilt } from '@msp-live/model'

export interface AcceptanceOptions {
  samples: number                      // the least number of things that must have been checked; at least 1
  step?: number                        // when this part falls due, if later than its test
  browser?: true                       // needs Chromium; the part is then in <id>.browser.test.ts
  timeoutMs?: number                   // real time; default 30 s, or 120 s in a browser test
}
export interface Check {
  sample(count?: number): void         // call it beside each comparison that counts
  // The assertion for one parity row. It fails the part when it throws, and counts the row as proven when it does not.
  row(parityId: string, assertion: () => void | Promise<void>): Promise<void>
  after(cleanup: () => void | Promise<void>): void // runs last-in first-out, also after a failure
}
// One part of one test. The file is tests/acceptance/<id>.test.ts, or <id>.browser.test.ts for the parts that need
// Chromium, and holds only that ID's parts. A part in the wrong file throws.
export const acceptance = (id: string, claim: string, options: AcceptanceOptions, run: (check: Check) => void | Promise<void>): void => notBuilt('acceptance')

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
