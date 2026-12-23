// What `npm start` does, with the real things passed in: reads settings, finds plugins, pack and visuals, starts the
// app and listens. main.ts and the tests that start a server "as a user would" call it.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { Clock, Config, Source } from '@msp-live/model'
import { SCENARIOS, isScenarioName } from '@msp-live/source-kit'
import type { ScenarioName } from '@msp-live/source-kit'
import { createApp } from './app.ts'
import type { App } from './app.ts'
import { createSkippableClock } from './clock.ts'
import type { SkippableClock } from './clock.ts'
import { StartupError, loadConfig } from './config.ts'
import type { Env } from './config.ts'
import { configureSources, findSources, isMadeUp, loadPack, whyOff } from './plugins.ts'
import type { FoundSource } from './plugins.ts'
import type { Fetch } from './scheduler.ts'
import { openStorage } from './storage.ts'
import type { Storage } from './storage.ts'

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

// The settings for --simulate: the one simulated source on, every other off, whatever the file says of them.
function simulatedOnly(config: Config, found: FoundSource[], simulate: { scenario: ScenarioName; seed: number }): Config {
  const [only, another] = found.filter(({ source }) => source.simulated)
  if (!only || another) throw new StartupError(`--simulate needs one source of made-up traffic, and there ${only ? 'are several' : 'is none'}.`)
  const { id } = only.source
  const sources = Object.fromEntries(found.map(({ source }) => [source.id, { enabled: false }]))
  return { ...config, priority: {}, sources: { ...sources, [id]: { ...config.sources[id], enabled: true, ...simulate } } }
}

function openHistory(dir: string): Storage {
  try { return openStorage(dir) } catch (error) {
    throw new StartupError(`The folder for history, ${dir}, cannot be used (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}).`)
  }
}

// Rejects with StartupError.
export async function start(options: StartOptions): Promise<Started> {
  const { root, env, log } = options
  const loaded = loadConfig(readSettings(root, env['CONFIG_PATH']), env), { devMode } = loaded
  const simulate = readArgs(options.args)
  const pack = loadPack(join(root, 'airports', loaded.config.airport))
  const inFolders = await findSources([join(root, 'sources'), join(root, 'plugins')])
  const found = options.sources?.map((source) => ({ folder: source.id, source })) ?? inFolders
  const config = simulate ? simulatedOnly(loaded.config, found, simulate) : loaded.config
  const sources = configureSources(found, config, env)
  const createScenario = inFolders.find((one) => one.createScenario)?.createScenario

  const madeUp = isMadeUp(sources)
  const devClock = 'hold' in options.clock ? options.clock : madeUp && devMode ? createSkippableClock(options.clock) : undefined
  // Opening it makes the folder, so only when something will be written there: history, or a count of requests.
  const writes = !madeUp && (config.history.enabled || sources.some(({ source, enabled }) => enabled && source.limits.perDay !== undefined))

  const pagesDir = options.pagesDir ?? join(root, 'dist')
  await options.buildPages?.(pagesDir)
  const app = createApp({
    config, devMode, epoch: options.epoch, pack, sources, clock: devClock ?? options.clock, fetch: options.fetch, pagesDir, cesiumDir: join(root, 'node_modules/cesium/Build/Cesium'), log,
    ...(devClock ? { devClock } : {}),
    ...(createScenario ? { createScenario } : {}),
    ...(writes ? { storage: openHistory(resolve(root, config.history.dir)) } : {}),
    visuals: [{ dir: join(root, 'visuals'), origin: 'public' }, { dir: join(root, 'plugins', 'visuals'), origin: 'private' }],
  })
  try {
    const { url } = await app.listen()
    log(`${pack.appName}: ${url}`)
    if (simulate) log(`All traffic is made up: ${simulate.scenario}, seed ${simulate.seed}. Every other source is off.`)
    else for (const source of sources) {
      const reason = whyOff(source, config.sources)
      if (reason) log(`Source "${source.source.id}" is off: ${reason}.`)
    }
    return { app, url, close: app.close }
  } catch (error) {
    await app.close()
    throw error
  }
}
