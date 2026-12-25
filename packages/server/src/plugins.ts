// Finding sources and packs on disk, and checking the settings that belong to a source.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkPack, isSafeLink } from '@msp-live/model'
import type { AirportPack, Config, ConfigField, ConfigValues, Kind, Source } from '@msp-live/model'
import type { CreateScenario } from '@msp-live/source-kit'
import { StartupError } from './config.ts'
import type { Env } from './config.ts'

export interface FoundSource {
  folder: string                       // for messages in the terminal only
  source: Source
  createScenario?: CreateScenario      // a named export beside the default one; only made-up traffic has it
}

// Imports index.ts from every folder directly inside each directory; a folder without one is passed over, and so is a
// missing directory. Throws StartupError for a module that does not load or has no valid default export.
export async function findSources(dirs: string[]): Promise<FoundSource[]> {
  const found: FoundSource[] = []
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir).sort()) {
      const folder = join(dir, name), file = join(folder, 'index.ts')
      if (!existsSync(file)) continue
      let module: { default?: unknown; createScenario?: CreateScenario }
      try { module = await import(pathToFileURL(file).href) } catch (error) {
        throw new StartupError(`The source in ${folder} does not load: ${error instanceof Error ? error.message : String(error)}`)
      }
      const problem = declarationProblem(module.default)
      if (problem) throw new StartupError(`The source in ${folder} cannot be used: ${problem}.`)
      found.push({ folder, source: module.default as Source, ...(module.createScenario ? { createScenario: module.createScenario } : {}) })
    }
  }
  return found
}

const KINDS: Record<Kind, true> = { positions: true, schedule: true, route: true, weather: true, bulletins: true, links: true }
const USES = ['any', 'non-commercial', 'personal', 'unconfirmed']
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isNumber = (value: unknown, min: number): boolean => typeof value === 'number' && Number.isFinite(value) && value >= min
const optional = (value: unknown, ok: (value: unknown) => boolean): boolean => value === undefined || ok(value)

// The type checker never sees a plugin that somebody drops in, and a missing limit would mean no limit.
function declarationProblem(source: unknown): string | undefined {
  if (!isObject(source)) return 'it has no default export made by defineSource'
  // Aircraft ids are made from it, and allow no other letters.
  if (typeof source.id !== 'string' || !/^[a-z0-9-]+$/.test(source.id)) return '"id" must be small letters, digits and "-"'
  if (source.interfaceVersion !== 1) return undefined // may look different; configureSources refuses it
  if (!isText(source.name)) return '"name" must be a text'
  if (!Array.isArray(source.provides) || source.provides.length === 0 || !source.provides.every((kind) => typeof kind === 'string' && Object.hasOwn(KINDS, kind))) return `"provides" must list some of ${Object.keys(KINDS).join(', ')}`
  const { limits, terms, cache, config } = source
  if (!isObject(limits) || !isNumber(limits.minRequestGapMs, 0) || !isNumber(limits.maxConcurrent, 1) || !isNumber(limits.timeoutMs, 1) || !optional(limits.perDay, (n) => isNumber(n, 0))) return '"limits" must have minRequestGapMs, maxConcurrent and timeoutMs, and may have perDay, all numbers'
  if (!isObject(terms) || typeof terms.attribution !== 'string' || !USES.includes(terms.use as string) || typeof terms.mayRecord !== 'boolean' || typeof terms.mayRedistribute !== 'boolean') return `"terms" must have attribution, use (${USES.join(', ')}), mayRecord and mayRedistribute`
  if (!optional(config, isObject)) return '"config" must be a group of fields'
  for (const [name, field] of Object.entries(config ?? {})) {
    if (!isObject(field) || !Object.hasOwn(NEEDS, field.type as string) || (field.type === 'secret' && !isText(field.env))) return `the setting "${name}" must have a type: ${Object.keys(NEEDS).join(', ')}, and a secret its "env"`
  }
  switch (source.mode) {
    case 'poll': return typeof source.poll === 'function' && isNumber(source.intervalMs, 1) && optional(source.idleIntervalMs, (n) => isNumber(n, 1)) && optional(source.staleAfterMs, (n) => isNumber(n, 0)) ? undefined : 'a "poll" source needs poll() and intervalMs'
    case 'stream': return typeof source.stream === 'function' ? undefined : 'a "stream" source needs stream()'
    case 'lookup': return typeof source.lookup === 'function' && isObject(cache) && [cache.foundMs, cache.unknownMs, cache.errorMs].every((n) => isNumber(n, 0)) ? undefined : 'a "lookup" source needs lookup() and cache times'
    default: return '"mode" must be poll, stream or lookup'
  }
}

// A source with its settings worked out: ready to run, or off.
export interface ConfiguredSource {
  source: Source
  enabled: boolean                     // default true; false for `use: 'unconfirmed'`, a simulated source, or a missing required setting
  standby: boolean                     // default: the source's `standby` config field default, else false
  partial: boolean                     // default: the source's `partial` config field default, else false
  config: ConfigValues                 // one object for the life of the app; a plugin may key its memory on it
  secrets: string[]                    // values to remove from logs
}

// Throws StartupError, naming the source and setting: duplicate id; another interfaceVersion; an unknown source id in
// `sources` or `priority`; an unknown setting; a wrong type; `enabled: true` with a required setting missing; a
// simulated source enabled beside a real one that provides positions.
export function configureSources(found: FoundSource[], config: Config, env: Env): ConfiguredSource[] {
  const byId = new Map<string, FoundSource>()
  for (const one of found) {
    const { id, interfaceVersion } = one.source, twin = byId.get(id)
    if (twin) throw new StartupError(`Two sources have the id "${id}": ${twin.folder} and ${one.folder}.`)
    if (interfaceVersion !== 1) throw new StartupError(`The source "${id}" is made for interface version ${String(interfaceVersion)}. This server has version 1.`)
    byId.set(id, one)
  }
  const mustExist = (id: string, where: string): void => {
    if (!byId.has(id)) throw new StartupError(`The setting "${where}" names "${id}", and there is no such source. There are: ${[...byId.keys()].join(', ') || 'none'}.`)
  }
  for (const id of Object.keys(config.sources)) mustExist(id, 'sources')
  for (const [kind, ids] of Object.entries(config.priority)) for (const id of ids) mustExist(id, `priority.${kind}`)

  const sources = found.map(({ source }) => configure(source, Object.hasOwn(config.sources, source.id) ? config.sources[source.id]! : {}, env))
  const positions = sources.filter(givesPositions)
  const real = positions.filter(({ source }) => !source.simulated).map(({ source }) => `"${source.id}"`)
  const madeUp = positions.find(({ source }) => source.simulated)
  if (madeUp && real.length > 0) throw new StartupError(`"${madeUp.source.id}" makes up its traffic and cannot run beside real positions. Set "enabled": false for ${real.join(' and ')}, or for "${madeUp.source.id}".`)
  return sources
}

const givesPositions = ({ source, enabled }: ConfiguredSource): boolean => enabled && (source.provides as Kind[]).includes('positions')
// Made-up and real positions never run together, so one source is enough to know.
export const isMadeUp = (sources: ConfiguredSource[]): boolean => sources.some((one) => givesPositions(one) && one.source.simulated)

const NEEDS: Record<ConfigField['type'], string> = {
  string: 'a text that is not empty', url: 'an http or https address without a password', number: 'a number', boolean: 'true or false', secret: 'left out',
}
function fits(type: ConfigField['type'], value: unknown): boolean {
  switch (type) {
    case 'string': return isText(value)
    case 'url': return typeof value === 'string' && isSafeLink(value)
    case 'number': return isNumber(value, -Infinity)
    case 'boolean': return typeof value === 'boolean'
    case 'secret': return false
  }
}
// These belong to the core and are there for every source; loadConfig has checked that they are true or false.
const CORE_SETTINGS = ['enabled', 'standby', 'partial']

// Messages never repeat a value: it may be a secret in the wrong place.
function configure(source: Source, settings: Config['sources'][string], env: Env): ConfiguredSource {
  const fields = source.config ?? {}, config: ConfigValues = {}, secrets: string[] = []
  for (const [name, value] of Object.entries(settings)) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined, path = `sources.${source.id}.${name}`
    if (field?.type === 'secret') throw new StartupError(`The setting "${path}" is a secret and may not be in the settings file. Put it in the environment variable ${field.env}.`)
    if (field && !fits(field.type, value)) throw new StartupError(`The setting "${path}" must be ${NEEDS[field.type]}.`)
    if (!field && !CORE_SETTINGS.includes(name)) throw new StartupError(`Unknown setting "${path}". Known here: ${[...new Set([...CORE_SETTINGS, ...Object.keys(fields)])].join(', ')}.`)
  }
  for (const [name, field] of Object.entries(fields)) {
    const value = field.type === 'secret' ? env[field.env]?.trim() || undefined : Object.hasOwn(settings, name) ? settings[name] : field.default
    if (value === undefined) continue
    config[name] = value
    if (field.type === 'secret') secrets.push(String(value))
  }
  // How much a provider allows can depend on the key, so a source may let the settings give its daily limit.
  const { perDay } = config, { limits } = source
  if (typeof perDay === 'number') {
    if (!Number.isInteger(perDay) || perDay < 1) throw new StartupError(`The setting "sources.${source.id}.perDay" must be a whole number from 1 up.`)
    const noKey = Object.entries(fields).flatMap(([name, field]) => (field.type === 'secret' && config[name] === undefined ? [field.env] : []))
    if (settings.enabled !== false && noKey.length > 0 && limits.perDay !== undefined && perDay > limits.perDay) throw new StartupError(`The setting "sources.${source.id}.perDay" is more than the ${limits.perDay} requests a day that are allowed without a key. Put the key in the environment variable ${noKey.join(' and ')}.`)
    source = { ...source, limits: { ...limits, perDay } }
  }
  const byDefault = (name: 'standby' | 'partial'): boolean => settings[name] ?? config[name] === true
  const lacking = missing(source, config)
  if (settings.enabled && lacking.length > 0) throw new StartupError(`The source "${source.id}" is enabled but has no ${lacking.join(' and no ')}.`)
  return {
    source, config, secrets, standby: byDefault('standby'), partial: byDefault('partial'),
    enabled: settings.enabled ?? (source.terms.use !== 'unconfirmed' && !source.simulated && lacking.length === 0),
  }
}
const missing = (source: Source, config: ConfigValues): string[] => Object.entries(source.config ?? {})
  .filter(([name, field]) => field.required && config[name] === undefined)
  .map(([name, field]) => field.type === 'secret' ? `"${name}" (the environment variable ${field.env})` : `"${name}" (a setting)`)

// For the terminal; undefined when it is on.
export function whyOff({ source, enabled, config }: ConfiguredSource, settings: Config['sources']): string | undefined {
  if (enabled) return undefined
  if (settings[source.id]?.enabled === false) return 'switched off in the settings'
  const lacking = missing(source, config)
  if (lacking.length > 0) return `it has no ${lacking.join(' and no ')}`
  if (source.simulated) return 'it makes up its traffic; npm start -- --simulate <scenario> shows it'
  return 'its terms of use are not confirmed; "enabled": true in its settings switches it on'
}

// All *.json files in the folder joined into one pack. A top-level field may appear in one file only. Throws StartupError.
export const loadPack = (dir: string): AirportPack => {
  const name = basename(dir)
  let files: string[]
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort() } catch (error) {
    throw new StartupError(`There is no airport "${name}" (${(error as NodeJS.ErrnoException).code}).`)
  }
  if (files.length === 0) throw new StartupError(`The airport "${name}" has no .json files.`)
  const joined: Record<string, unknown> = {}, from: Record<string, string> = {}
  for (const file of files) {
    let part: unknown
    try { part = JSON.parse(readFileSync(join(dir, file), 'utf8')) } catch (error) {
      throw new StartupError(`${name}/${file} cannot be read: ${(error as Error).message}`)
    }
    if (typeof part !== 'object' || part === null || Array.isArray(part)) throw new StartupError(`${name}/${file} must hold a JSON object.`)
    for (const [field, value] of Object.entries(part)) {
      if (Object.hasOwn(from, field)) throw new StartupError(`"${field}" is in both ${name}/${from[field]} and ${name}/${file}.`)
      from[field] = file
      joined[field] = value
    }
  }
  const { value: pack, problems } = checkPack(joined)
  if (!pack) {
    const lines = problems.map((p) => `  ${p.path} ${p.message}`)
    throw new StartupError(`The airport "${name}" cannot be used:\n${lines.slice(0, 20).join('\n')}${lines.length > 20 ? `\n  and ${lines.length - 20} more` : ''}`)
  }
  const unlicensed = files.filter((file) => !pack.licences.some((l) => l.file === file))
  if (unlicensed.length > 0) throw new StartupError(`The airport "${name}" gives no origin and licence for ${unlicensed.join(', ')}.`)
  return pack
}
