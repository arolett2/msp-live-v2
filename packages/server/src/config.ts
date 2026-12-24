// Settings: defaults, then config.json, then environment variables. Pure; start.ts reads the file.
import type { Config, Kind } from '@msp-live/model'

export type Env = Readonly<Record<string, string | undefined>>

// A problem the person starting the server can fix. main.ts prints the message without a stack and exits with 1.
export class StartupError extends Error { override name = 'StartupError' }

export const DEFAULT_CONFIG: Config = {
  airport: 'kmsp',
  server: { port: 5500, bind: '127.0.0.1', allowedHosts: [] },
  sources: {},
  priority: {},
  history: { enabled: true, dir: 'data/history', maxMb: 150, recordWhenIdle: true },
}

export interface LoadedConfig { config: Config; devMode: boolean }

type Check = (value: unknown, path: string) => void

const rule = (needs: string, ok: (value: unknown) => boolean): Check => (value, path) => {
  if (!ok(value)) throw new StartupError(`The setting "${path}" must be ${needs}.`)
}
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isPort = (value: unknown): boolean => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 65_535

const text = rule('a text that is not empty', isText)
const texts = rule('a list of texts', (value) => Array.isArray(value) && value.every(isText))
const yesNo = rule('true or false', (value) => typeof value === 'boolean')
const ms = rule('a number of at least 0', (value) => isNumber(value) && value >= 0)
// It becomes a folder name, so it may not lead anywhere else.
const id = rule('the name of a folder: letters, digits, "-" and "_"', (value) => typeof value === 'string' && /^[a-z0-9_-]+$/i.test(value))

function entries(value: unknown, path: string): [string, unknown][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new StartupError(`${path === '' ? 'The settings file' : `The setting "${path}"`} must be a group of settings in { }.`)
  return Object.entries(value)
}
const section = (fields: Record<string, Check>): Check => (value, path) => {
  for (const [name, inner] of entries(value, path)) {
    const full = path === '' ? name : `${path}.${name}`
    if (!Object.hasOwn(fields, name)) throw new StartupError(`Unknown setting "${full}". Known here: ${Object.keys(fields).join(', ')}.`)
    fields[name]!(inner, full)
  }
}

const KINDS: Record<Kind, Check> = { positions: texts, schedule: texts, route: texts, weather: texts, bulletins: texts, links: texts }
const plainValue = rule('a text, a number, true or false', (value) => typeof value === 'string' || typeof value === 'boolean' || isNumber(value))

// Which sources there are, and what settings each has, is checked by configureSources.
const sources: Check = (value, path) => {
  for (const [source, settings] of entries(value, path)) {
    for (const [name, inner] of entries(settings, `${path}.${source}`)) {
      const check = ['enabled', 'standby', 'partial'].includes(name) ? yesNo : plainValue
      check(inner, `${path}.${source}.${name}`)
    }
  }
}

const settings = section({
  airport: id,
  server: section({ port: rule('a whole number from 0 to 65535', isPort), bind: text, allowedHosts: texts }),
  sources,
  priority: section(KINDS),
  history: section({ enabled: yesNo, dir: text, maxMb: rule('a number above 0', (value) => isNumber(value) && value > 0), recordWhenIdle: yesNo }),
  map: text,                           // which maps there are is known later, and then named: visuals.ts
  merge: section({ switchAfterMs: ms, preferAfterMs: ms, jumpExcessM: ms, removeAfterMs: ms, holdMaxMs: ms }),
})

function parse(fileText: string): Partial<Config> {
  let value: unknown
  try { value = JSON.parse(fileText.replace(/^\uFEFF/, '')) } catch (error) { // some editors put a byte order mark first
    throw new StartupError(`The settings file is not valid JSON: ${(error as Error).message}`)
  }
  settings(value, '')
  return value as Partial<Config>
}

// `fileText`: the settings file, or undefined for none. A missing section or field takes its default. Throws
// StartupError for bad JSON, an unknown setting (named by its path), a wrong type or a bad environment value.
// PORT, BIND, ALLOWED_HOSTS (comma-separated), HISTORY=0, HISTORY_DIR, HISTORY_MAX_MB, RECORD=0, DEV_MODE=1.
export function loadConfig(fileText: string | undefined, env: Env): LoadedConfig {
  const file = fileText === undefined ? {} : parse(fileText)
  const config: Config = structuredClone({
    ...DEFAULT_CONFIG, ...file,
    server: { ...DEFAULT_CONFIG.server, ...file.server },
    history: { ...DEFAULT_CONFIG.history, ...file.history },
  })

  // An empty variable counts as not set, as in the old app.
  const read = <T>(name: string, needs: string, convert: (value: string) => T | undefined): T | undefined => {
    const value = env[name]?.trim()
    if (!value) return undefined
    const converted = convert(value)
    if (converted === undefined) throw new StartupError(`The environment variable ${name} must be ${needs}, not "${value}".`)
    return converted
  }
  const onOff = (name: string): boolean | undefined => read(name, '0 or 1', (value) => value === '1' ? true : value === '0' ? false : undefined)
  const same = (value: string): string => value

  config.server.port = read('PORT', 'a whole number from 0 to 65535', (value) => /^\d+$/.test(value) && isPort(Number(value)) ? Number(value) : undefined) ?? config.server.port
  config.server.bind = read('BIND', 'an address', same) ?? config.server.bind
  config.server.allowedHosts = read('ALLOWED_HOSTS', 'names', (value) => value.split(',').map((host) => host.trim()).filter(Boolean)) ?? config.server.allowedHosts
  config.history.enabled = onOff('HISTORY') ?? config.history.enabled
  config.history.dir = read('HISTORY_DIR', 'a folder', same) ?? config.history.dir
  config.history.maxMb = read('HISTORY_MAX_MB', 'a number above 0', (value) => /^\d*\.?\d+$/.test(value) && Number(value) > 0 ? Number(value) : undefined) ?? config.history.maxMb
  config.history.recordWhenIdle = onOff('RECORD') ?? config.history.recordWhenIdle
  return { config, devMode: onOff('DEV_MODE') ?? false }
}
