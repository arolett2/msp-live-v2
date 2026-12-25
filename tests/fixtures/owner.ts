// PAR-2P: the server with the owner's settings and private plugins, on saved or invented replies. What the plugins read
// and link to is not written in this repository: the parts themselves are in plugins/tests/private-rows.ts, in the owner's
// own repository, and get everything they need from here as `kit`. So that file imports nothing of ours but types, and one copy
// of it serves the main folder and every worktree.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Ms, PositionReport } from '@msp-live/model'
import { createSkippableClock, start, systemClock } from '@msp-live/server'
import type { TestServer } from '../harness/browser.ts'
import { builtPages, createFakeFetch, oldAppFile, repositoryRoot, temporaryFolder } from '../harness/index.ts'
import type { Check, FakeFetch } from '../harness/index.ts'
import * as ground from './ground.ts'
import * as page from './page.ts'
import { rowOf } from './readsb.ts'
import * as flights from './resolving.ts'

const PARTS = join('tests', 'private-rows.ts')
/** plugins/ of this folder, or of the main one when this is a worktree: git does not copy it. */
export const privateFolder = (): string | undefined => {
  const git = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: repositoryRoot, encoding: 'utf8' }).trim()
  return [repositoryRoot, dirname(resolve(repositoryRoot, git))].map((root) => join(root, 'plugins')).find((folder) => existsSync(join(folder, PARTS)))
}

export interface OwnerServer extends TestServer { web: FakeFetch }
export interface OwnerOptions {
  startMs?: Ms                         // default START
  traffic(now: Ms): PositionReport[]
  answers(web: FakeFetch): void        // a rule for every address the private plugins ask. One without a rule fails the test
}
/** As `CONFIG_PATH=plugins/owner.config.json npm start`, but on a free port, with its clock held and history in a temporary folder. */
const serveOwner = async (check: Check, { startMs = flights.START, traffic, answers }: OwnerOptions): Promise<OwnerServer> => {
  const plugins = privateFolder(), root = temporaryFolder('owner'), historyDir = join(root, 'history')
  assert.ok(plugins, `there is no plugins/${PARTS}`)
  for (const name of ['airports', 'sources', 'node_modules']) symlinkSync(join(repositoryRoot, name), join(root, name))
  cpSync(join(repositoryRoot, 'visuals'), join(root, 'visuals'), { recursive: true })
  cpSync(plugins, join(root, 'plugins'), { recursive: true, filter: (from) => !['.git', 'tests', 'test', 'compare'].includes(basename(from)) })
  const real = systemClock(), beganAt = real.now(), clock = createSkippableClock({ now: () => startMs + real.now() - beganAt, setTimer: real.setTimer })
  clock.hold(true)
  const web = createFakeFetch(clock)
  web.on(/^https:\/\/(opendata\.adsb\.fi|api\.adsb\.lol)\//, ({ url }) => {
    const now = clock.now(), rows = traffic(now).map((report) => ({ ...rowOf(report), seen_pos: (now - report.observedAt) / 1000 }))
    return { body: { now, [url.includes('adsb.fi') ? 'aircraft' : 'ac']: rows } }
  })
  web.on(/^https:\/\/aviationweather\.gov\//, { body: [] })
  web.on(/^https:\/\/vrs-standing-data\.adsb\.lol\//, { status: 404, body: 'no such file' })
  web.on(/^https:\/\/api\.adsbdb\.com\//, { status: 404, body: { response: 'unknown callsign' } })
  answers(web)
  const started = await start({
    root, pagesDir: await builtPages(), epoch: 'e1', args: [], clock, fetch: web.fetch, log: () => {},
    env: { CONFIG_PATH: 'plugins/owner.config.json', PORT: '0', HISTORY_DIR: historyDir, DEV_MODE: '1' },
  })
  check.after(started.close)
  const { host, origin } = new URL(started.url)
  const reply = await started.app.handle({ method: 'POST', target: '/api/v1/dev/clock', headers: { host, origin }, body: JSON.stringify({ advanceMs: 0, hold: true }) })
  assert.equal(reply.status, 200, String(reply.body))
  return { ...started, root, historyDir, web }
}

export const kit = { serveOwner, oldAppFile, page, ground, flights }
export type Kit = typeof kit
export interface PrivatePart { claim: string; samples: number; timeoutMs?: number; run(check: Check, kit: Kit): Promise<void> }
export const privateParts = async (): Promise<PrivatePart[]> => {
  const folder = privateFolder()
  if (!folder) return []
  return (await import(pathToFileURL(join(folder, PARTS)).href) as { parts: PrivatePart[] }).parts
}
