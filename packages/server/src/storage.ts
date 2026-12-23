// The one folder the server writes to. Small and synchronous, so a test can stop it at any operation.
import { notBuilt } from '@msp-live/model'
import type { Clock } from '@msp-live/model'

export interface Storage {             // names are plain file names; no subfolders
  list(): { name: string; bytes: number }[]
  read(name: string): Uint8Array | undefined // undefined: not there
  write(name: string, data: Uint8Array): void
  rename(from: string, to: string): void
  remove(name: string): void
}
export const openStorage = (dir: string): Storage => notBuilt('openStorage') // makes the folder; refuses names with a separator
export const createMemoryStorage = (): Storage => notBuilt('createMemoryStorage')

// write '<name>.tmp', then rename. The only way core writes a file.
export const writeSafely = (storage: Storage, name: string, data: Uint8Array): void => notBuilt('writeSafely')

// Requests made today (UTC) for each source. Saved before each request of a source that has a daily limit.
export interface RequestCounts { today(sourceId: string): number; add(sourceId: string, save: boolean): void }
export const createRequestCounts = (storage: Storage | undefined, clock: Clock): RequestCounts => notBuilt('createRequestCounts')
