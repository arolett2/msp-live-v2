// Finding sources and packs on disk, and checking the settings that belong to a source.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Config, ConfigValues, Source } from '@msp-live/model'
import type { CreateScenario } from '@msp-live/source-kit'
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

// All *.json files in the folder joined into one pack. A top-level field may appear in one file only.
export const loadPack = (dir: string): AirportPack => notBuilt('loadPack')
