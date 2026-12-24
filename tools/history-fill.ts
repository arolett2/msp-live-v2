// Fills history with made-up traffic, to try replays and flight search before anything real is recorded: a quiet hour,
// then a rush, ending now. Every frame is marked simulated, so the page badges any replay of it.
//
//   npm run history:fill -- [--hours 4] [--dir <folder>] [--force]
//
// If one of the hours already has a file it changes nothing: that may be a real record. --force replaces those files.
// Airport, folder and size limit come from the settings, as for the server. The server must not run meanwhile.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { AircraftId, AirportPack, Clock, HistoryIndex, Ms } from '@msp-live/model'
import { createHistoryStore, createMemoryStorage, hourFileOf, loadConfig, loadPack, openStorage, recordScenario, systemClock, writeSafely } from '@msp-live/server'
import type { Storage } from '@msp-live/server'
import type { CreateScenario } from '@msp-live/source-kit'
import { createScenario } from '../sources/simulator/index.ts'

const HOUR_MS = 3_600_000, FRAME_MS = 5000, WARM_MS = 600_000

// Both scenarios number their aircraft from the same start. Without this a parked jet of the quiet hour would jump into
// the air at the first frame of the rush.
const otherAircraft: CreateScenario = (...given) => {
  const scenario = createScenario(...given)
  return { ...scenario, batch(t) {
    const { positions = [], ...rest } = scenario.batch(t)
    return { ...rest, positions: positions.map((row) => ({ ...row, aircraftId: row.aircraftId.replace(/^icao:f0/, 'icao:f8') as AircraftId })) }
  } }
}

export type Filled = { written: string[]; index: ReturnType<ReturnType<typeof createHistoryStore>['index']> } | { taken: string[] }
// `hours`: at least 2 are made, for a quiet hour and a rush. `taken`: files that are in the way; nothing was changed.
export const fillHistory = async (options: { storage: Storage; clock: Clock; pack: AirportPack; maxMb: number; hours: number; force: boolean; log(line: string): void }): Promise<Filled> => {
  const { storage, clock, pack, maxMb, log } = options
  const to = Math.floor(clock.now() / FRAME_MS) * FRAME_MS, from = to - Math.round(Math.max(2, options.hours) * HOUR_MS / FRAME_MS) * FRAME_MS
  const hours = new Set<string>()
  for (let t: Ms = from; t < to; t += HOUR_MS) hours.add(hourFileOf(t))
  hours.add(hourFileOf(to))
  const taken = storage.list().map(({ name }) => name).filter((name) => hours.has(name)).sort()
  if (taken.length > 0 && !options.force) return { taken }
  log(`Making ${(to - from) / HOUR_MS} hours of simulated traffic at ${pack.name}. This takes a while.`)

  // Made apart from the folder, so what is there stays until all of the new is ready.
  const made = createMemoryStorage(), store = createHistoryStore({ pack, clock, storage: made, maxMb, log })
  const shape = { pack, everyMs: FRAME_MS }
  await recordScenario(store, { ...shape, createScenario: otherAircraft, name: 'thin', from, to: from + HOUR_MS - FRAME_MS, warmMs: 0 })
  await recordScenario(store, { ...shape, createScenario, name: 'rush', from: from + HOUR_MS, to, warmMs: WARM_MS })
  store.flush()
  for (const name of taken) if (!made.read(name)) storage.remove(name) // the size limit left no room for a new one
  const written = made.list().map(({ name }) => name).sort()
  for (const name of written) writeSafely(storage, name, made.read(name)!)
  // The limits of age and size hold for the whole folder.
  const whole = createHistoryStore({ pack, clock, storage, maxMb, log })
  whole.flush()
  return { written, index: whole.index() }
}

const sum = (buckets: HistoryIndex['buckets'], what: 'arrivals' | 'departures'): number => buckets.reduce((total, bucket) => total + bucket[what], 0)

async function main(): Promise<void> {
  const root = fileURLToPath(new URL('..', import.meta.url)), { env } = process
  const { values } = parseArgs({ options: { hours: { type: 'string', default: '4' }, dir: { type: 'string' }, force: { type: 'boolean', default: false } } })
  const hours = Number(values.hours)
  if (!/^\d+(\.\d+)?$/.test(values.hours) || hours <= 0 || hours > 24) throw new Error(`--hours must be a number above 0 and at most 24, not "${values.hours}".`)
  if (values.dir === '') throw new Error('--dir needs a folder.')

  const settings = resolve(root, env['CONFIG_PATH'] || 'config.json')
  const { config } = loadConfig(env['CONFIG_PATH'] || existsSync(settings) ? readFileSync(settings, 'utf8') : undefined, env)
  const pack = loadPack(join(root, 'airports', config.airport)), dir = values.dir ? resolve(values.dir) : resolve(root, config.history.dir)
  const filled = await fillHistory({ storage: openStorage(dir), clock: systemClock(), pack, maxMb: config.history.maxMb, hours, force: values.force, log: console.log })
  if ('taken' in filled) throw new Error(`Nothing was changed. These hours already have a file in ${dir}, which may be a real record:\n${filled.taken.map((name) => `  ${name}`).join('\n')}\nUse another folder with --dir, or replace them with --force.`)
  const { frames, buckets } = filled.index
  console.log(`Wrote ${filled.written.length} files to ${dir}. It now holds ${frames} frames, ${sum(buckets, 'arrivals')} arrivals and ${sum(buckets, 'departures')} departures.`)
}

if (import.meta.main) try { await main() } catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
