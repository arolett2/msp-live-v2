// PERF-1: what tools/perf.ts writes, and how it is judged. The tool measures; the test alone does the sums, from the raw
// times between frames, so that nothing the tool leaves out or rounds can make a slow page pass.
//   node tools/perf.ts --out <file.json>
import assert from 'node:assert/strict'

export const APPS = ['old', 'new'] as const, RUNS = 3, VIEW_MS = 10_000
export const SIZES = [{ width: 1440, height: 900 }, { width: 900, height: 650 }] // the two of the old scripts/perf-views.cjs
export const FPS_BELOW = 2, P95_LONGER_MS = 2 // SPEC section 12, PERF-1

/** One view in one app, for ten seconds or a little more, after it has settled. */
export interface SpeedRun {
  app: (typeof APPS)[number]
  run: number                          // 1 to 3
  size: { width: number; height: number } // of the page: window.innerWidth and innerHeight, read there
  view: string                         // the name in the airport pack
  startedAt: number; endedAt: number   // this computer's time
  frameMs: number[]                    // every time between two frames in between, from requestAnimationFrame: none left out
  trafficMs: number                    // how far into the rush the view began
  aircraft: number                     // how many the app was tracking when it began
  hidden: boolean                      // whether document.hidden was true at any moment
}
export interface SpeedReport {
  traffic: string                      // 'rush', the same feed for both apps
  userAgent: { old: string; new: string } // navigator.userAgent of each page
  renderer: { old: string; new: string }  // the graphics card, by WEBGL_debug_renderer_info
  errors: string[]                     // what a page threw, or could not load
  runs: SpeedRun[]
}

export interface Speed { fps: number; p95Ms: number }
export const speedOf = (frameMs: readonly number[]): Speed => {
  const sorted = [...frameMs].sort((a, b) => a - b), total = frameMs.reduce((sum, ms) => sum + ms, 0)
  return { fps: (1000 * frameMs.length) / total, p95Ms: sorted[Math.ceil(0.95 * sorted.length) - 1]! }
}
// Best of three: the highest mean rate and the shortest 95th percentile, each for itself.
export const bestOf = (runs: readonly Speed[]): Speed => ({ fps: Math.max(...runs.map(({ fps }) => fps)), p95Ms: Math.min(...runs.map(({ p95Ms }) => p95Ms)) })

/** Fails unless the report is a complete and fair measurement. */
export const checkReport = (report: SpeedReport, views: readonly string[]): void => {
  assert.equal(report.traffic, 'rush')
  assert.deepEqual(report.errors, [], 'neither page had an error')
  for (const app of APPS) {
    assert.doesNotMatch(report.userAgent[app], /headless/i, `${app}: in a visible window`)
    assert.ok(report.renderer[app] && !/swiftshader|llvmpipe|software|basic render/i.test(report.renderer[app]), `${app}: with a real graphics card, not ${report.renderer[app] || 'an unknown one'}`)
  }
  assert.equal(report.renderer.old, report.renderer.new, 'both with the same one')
  const key = ({ app, run, size, view }: Pick<SpeedRun, 'app' | 'run' | 'size' | 'view'>): string => `${size.width}x${size.height} ${view} ${app} ${run}`
  const wanted = SIZES.flatMap((size) => views.flatMap((view) => APPS.flatMap((app) => [1, 2, 3].map((run) => key({ app, run, size, view })))))
  assert.deepEqual(report.runs.map(key).sort(), wanted.sort(), 'every view, in both sizes, three times in each app')
  const byKey = new Map(report.runs.map((run) => [key(run), run]))
  for (const run of report.runs) {
    const what = key(run), took = run.endedAt - run.startedAt, total = run.frameMs.reduce((sum, ms) => sum + ms, 0)
    assert.ok(run.frameMs.every((ms) => Number.isFinite(ms) && ms >= 0) && run.frameMs.length > 10, `${what}: ${run.frameMs.length} frames`)
    assert.ok(took >= VIEW_MS && took <= 1.5 * VIEW_MS, `${what}: measured for ${took} ms`)
    // One frame at each end may be cut off.
    assert.ok(Math.abs(took - total) <= 100 + 2 * Math.max(...run.frameMs), `${what}: the frames add up to ${Math.round(total)} of ${took} ms`)
    assert.equal(run.hidden, false, `${what}: a hidden page draws less`)
    assert.ok(run.aircraft >= 100, `${what}: ${run.aircraft} aircraft are no rush`)
    if (run.app === 'old') continue
    const old = byKey.get(key({ ...run, app: 'old' }))!
    assert.ok(old.endedAt <= run.startedAt, `${what}: the old app first, and never both at once`)
    assert.ok(Math.abs(old.trafficMs - run.trafficMs) <= 5000, `${what}: the same part of the rush, not ${run.trafficMs} ms into it and ${old.trafficMs} ms`)
    assert.ok(Math.abs(old.aircraft - run.aircraft) <= 0.05 * old.aircraft, `${what}: as many aircraft, not ${run.aircraft} and ${old.aircraft}`)
  }
  const inTime = [...report.runs].sort((a, b) => a.startedAt - b.startedAt)
  for (const [i, run] of inTime.entries()) if (i > 0) assert.ok(run.startedAt >= inTime[i - 1]!.endedAt, `${key(run)}: one measurement at a time`)
}

/** One line for each size and view, and those where the new app is too slow. */
export const compareSpeed = (report: SpeedReport, views: readonly string[]): { lines: string[]; slower: string[] } => {
  const lines: string[] = [], slower: string[] = []
  for (const size of SIZES) for (const view of views) {
    const best = (app: SpeedRun['app']): Speed => bestOf(report.runs.filter((run) => run.app === app && run.view === view && run.size.width === size.width && run.size.height === size.height).map(({ frameMs }) => speedOf(frameMs)))
    const was = best('old'), is = best('new')
    const line = `${size.width}x${size.height} ${view}: ${was.fps.toFixed(1)} frames a second, now ${is.fps.toFixed(1)}; 95th percentile ${was.p95Ms.toFixed(1)} ms, now ${is.p95Ms.toFixed(1)}`
    lines.push(line)
    if (!(is.fps >= was.fps - FPS_BELOW && is.p95Ms <= was.p95Ms + P95_LONGER_MS)) slower.push(line)
  }
  return { lines, slower }
}
