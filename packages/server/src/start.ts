// What `npm start` does, with the real things passed in: reads settings, finds plugins, pack and visuals, starts the
// app and listens. main.ts and the tests that start a server "as a user would" call it.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { notBuilt } from '@msp-live/model'
import type { Clock, Source } from '@msp-live/model'
import { SCENARIOS, isScenarioName } from '@msp-live/source-kit'
import type { ScenarioName } from '@msp-live/source-kit'
import { createApp } from './app.ts'
import type { App } from './app.ts'
import type { SkippableClock } from './clock.ts'
import { StartupError, loadConfig } from './config.ts'
import type { Env } from './config.ts'
import { configureSources, loadPack } from './plugins.ts'
import type { Fetch } from './scheduler.ts'

export interface StartOptions {
  root: string                         // the project folder: airports/, sources/, plugins/, visuals/
  pagesDir?: string                    // default <root>/dist
  buildPages?(outDir: string): Promise<void> // buildViewer; run before listening. Absent: pagesDir is used as it is
  sources?: Source[]                   // tests: used in place of those found in sources/ and plugins/
  epoch: string
  args: string[]                       // ['--simulate', 'rush', '--seed', '7']
  env: Env
  clock: Clock | SkippableClock        // a skippable one is also the devClock, whatever the traffic. A plain one is made skippable for a simulated run in development mode
  fetch: Fetch
  log(line: string): void
}
export interface Started { app: App; url: string; close(): Promise<void> }

// '--simulate rush --seed 7'. Undefined without --simulate.
export function readArgs(args: string[]): { scenario: ScenarioName; seed: number } | undefined {
  let values: { simulate?: string; seed?: string }
  try {
    values = parseArgs({ args, options: { simulate: { type: 'string' }, seed: { type: 'string' } } }).values
  } catch (error) {
    throw new StartupError(`${(error as Error).message}\nUse: npm start -- [--simulate <scenario> [--seed <number>]]`)
  }
  const { simulate, seed = '7' } = values
  if (simulate === undefined) {
    if (values.seed !== undefined) throw new StartupError('--seed needs --simulate <scenario>.')
    return undefined
  }
  if (!isScenarioName(simulate)) throw new StartupError(`There is no scenario "${simulate}". There are: ${SCENARIOS.join(', ')}.`)
  if (!/^\d+$/.test(seed) || !Number.isSafeInteger(Number(seed))) throw new StartupError(`--seed must be a whole number, not "${seed}".`)
  return { scenario: simulate, seed: Number(seed) }
}

function readSettings(root: string, chosen: string | undefined): string | undefined {
  const file = chosen ? resolve(root, chosen) : join(root, 'config.json')
  if (!chosen && !existsSync(file)) return undefined // the usual case: everything has a default
  try { return readFileSync(file, 'utf8') } catch (error) {
    throw new StartupError(`The settings file ${file} cannot be read (${(error as NodeJS.ErrnoException).code}).`)
  }
}

// Rejects with StartupError.
export async function start(options: StartOptions): Promise<Started> {
  const { root, env, clock } = options
  const { config, devMode } = loadConfig(readSettings(root, env['CONFIG_PATH']), env)
  const simulated = readArgs(options.args)
  const pack = loadPack(join(root, 'airports', config.airport))
  // Step 1 adds: sources from the folders, --simulate, storage, and a plain clock made skippable for it.
  if (simulated) notBuilt('--simulate')
  const sources = options.sources?.length ? configureSources(options.sources.map((source) => ({ folder: source.id, source })), config, env) : []

  const pagesDir = options.pagesDir ?? join(root, 'dist')
  await options.buildPages?.(pagesDir)
  const app = createApp({
    config, devMode, epoch: options.epoch, pack, sources, clock, fetch: options.fetch, pagesDir, log: options.log,
    ...('advance' in clock ? { devClock: clock } : {}),
    visuals: [{ dir: join(root, 'visuals'), origin: 'public' }, { dir: join(root, 'plugins', 'visuals'), origin: 'private' }],
  })
  try {
    const { url } = await app.listen()
    options.log(`${pack.appName}: ${url}`)
    return { app, url, close: app.close }
  } catch (error) {
    await app.close()
    throw error
  }
}
