// Finding sources and packs on disk, and checking the settings that belong to a source.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { checkPack, notBuilt } from '@msp-live/model'
import type { AirportPack, Config, ConfigValues, Source } from '@msp-live/model'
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
export const findSources = (dirs: string[]): Promise<FoundSource[]> => notBuilt('findSources')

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
export const configureSources = (found: FoundSource[], config: Config, env: Env): ConfiguredSource[] => notBuilt('configureSources')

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
