// PERF-1: the new page draws as fast as the old one. Only the lead runs it: it needs a visible window and an idle computer.
// tools/perf.ts measures old, then new, on one feed; tests/fixtures/speed.ts says what it must write and does the sums.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { acceptance, temporaryFolder, testPack } from '../harness/index.ts'
import { APPS, RUNS, SIZES, VIEW_MS, checkReport, compareSpeed } from '../fixtures/speed.ts'
import type { SpeedReport } from '../fixtures/speed.ts'
import { runTool } from '../fixtures/tool.ts'
import { viewNames } from '../fixtures/pairs.ts'

const views = viewNames(testPack('kmsp')), measured = SIZES.length * views.length * APPS.length * RUNS
const LONGEST_MS = measured * (VIEW_MS + 10_000) + 5 * 60_000 // ten seconds to settle before each, and the starts

acceptance('PERF-1', 'old, then new, on the same rush: 13 views in two window sizes, best of three', { browser: true, samples: measured, timeoutMs: LONGEST_MS + 60_000 }, async (check) => {
  assert.equal(views.length, 13)
  const out = join(temporaryFolder('speed'), 'speed.json'), { code, output } = await runTool(check, ['tools/perf.ts', '--out', out], LONGEST_MS)
  assert.equal(code, 0, `tools/perf.ts: ${output}`)
  assert.ok(existsSync(out), `tools/perf.ts wrote nothing: ${output}`)
  const report = JSON.parse(readFileSync(out, 'utf8')) as SpeedReport
  checkReport(report, views)
  check.sample(report.runs.length)
  const { lines, slower } = compareSpeed(report, views)
  console.log(lines.join('\n'))
  assert.deepEqual(slower, [], 'at most 2 frames a second fewer, and a 95th percentile at most 2 ms longer')
})
