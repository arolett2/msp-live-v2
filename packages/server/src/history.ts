// The last 24 hours: frames and movements, in hourly files, with 3 hours in memory. Ports server/history.mjs.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Clock, Envelope, HistoryIndex, Movement, Ms, RecordedFrame } from '@msp-live/model'
import type { Storage } from './storage.ts'

export const HISTORY = {
  frameMs: 5_000, memoryMs: 3 * 3_600_000, keepMs: 24 * 3_600_000, rangeMs: 30 * 60_000, bucketMs: 10 * 60_000,
  frameGapMs: 4_000, withoutStorageMb: 40, saveMs: 60_000, reportMaxAgeMs: 30_000, playableArrivalMs: 50_000, playableDepartureMs: 20_000,
} as const

export interface HistoryStore {
  offer(frame: () => RecordedFrame): boolean // never two within 4 s, nor more than one per 5 s plus one; calls `frame` only when one is due
  add(frame: RecordedFrame): void      // always, in time order; for simulated history and the tools
  addMovements(movements: Movement[]): void // same id: the newer replaces the older
  range(from: Ms, to: Ms): RecordedFrame[] // no length limit; the API sets it
  movements(): Movement[]              // newest first, clipped to what is still recorded
  index(): Omit<HistoryIndex, keyof Envelope>
  flush(): void                        // writes what changed, then removes what is too old or too much
}
// No storage: the older hours are kept compressed in memory instead, under the same 24 h and at most `withoutStorageMb`.
export const createHistoryStore = (options: { pack: AirportPack; clock: Clock; storage?: Storage; maxMb: number; log(line: string): void }): HistoryStore => notBuilt('createHistoryStore')

export const isPlayable = (movement: Movement): boolean => notBuilt('isPlayable')

// True for names this app writes: hour files, saved state, request counts and their temporary files. The size limit
// counts them all; only hour files and leftover temporary files are ever removed.
export const isOwnFile = (name: string): boolean => notBuilt('isOwnFile')
