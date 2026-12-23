// Settings: defaults, then config.json, then environment variables. Pure; start.ts reads the file.
import { notBuilt } from '@msp-live/model'
import type { Config } from '@msp-live/model'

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

// `fileText`: the settings file, or undefined for none. A missing section or field takes its default. Throws
// StartupError for bad JSON, an unknown setting (named by its path), a wrong type or a bad environment value.
// PORT, BIND, ALLOWED_HOSTS (comma-separated), HISTORY=0, HISTORY_DIR, HISTORY_MAX_MB, RECORD=0, DEV_MODE=1.
export const loadConfig = (fileText: string | undefined, env: Env): LoadedConfig => notBuilt('loadConfig')
