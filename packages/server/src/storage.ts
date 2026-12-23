// The one folder the server writes to. Small and synchronous, so a test can stop it at any operation.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Clock } from '@msp-live/model'

export interface Storage {             // names are plain file names; no subfolders
  list(): { name: string; bytes: number }[]
  read(name: string): Uint8Array | undefined // undefined: not there
  write(name: string, data: Uint8Array): void
  rename(from: string, to: string): void
  remove(name: string): void
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'
function checked(name: string): string {
  if (!/^[^/\\\0]+$/.test(name) || name === '.' || name === '..') throw new Error(`not a plain file name: ${JSON.stringify(name)}`)
  return name
}

// Makes the folder; refuses names with a separator.
export function openStorage(dir: string): Storage {
  mkdirSync(dir, { recursive: true })
  const path = (name: string): string => join(dir, checked(name))
  return {
    list: () => readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => ({ name, bytes: statSync(path(name)).size })),
    read(name) {
      try { return readFileSync(path(name)) } catch (error) {
        if (isMissing(error)) return undefined
        throw error
      }
    },
    write: (name, data) => { writeFileSync(path(name), data) },
    rename: (from, to) => { renameSync(path(from), path(to)) },
    remove: (name) => { rmSync(path(name), { force: true }) },
  }
}

// Behaves as a folder does: what is written and read are copies, and only a file that is there can be renamed.
export function createMemoryStorage(): Storage {
  const files = new Map<string, Uint8Array>()
  return {
    list: () => [...files].map(([name, data]) => ({ name, bytes: data.length })),
    read: (name) => files.get(checked(name))?.slice(),
    write: (name, data) => { files.set(checked(name), new Uint8Array(data)) },
    rename(from, to) {
      const data = files.get(checked(from))
      if (!data) throw new Error(`there is no file ${from}`)
      files.delete(from)
      files.set(checked(to), data)
    },
    remove: (name) => { files.delete(checked(name)) },
  }
}

// write '<name>.tmp', then rename. The only way core writes a file.
export function writeSafely(storage: Storage, name: string, data: Uint8Array): void {
  storage.write(`${name}.tmp`, data)
  storage.rename(`${name}.tmp`, name)
}

// Requests made today (UTC) for each source. Saved before each request of a source that has a daily limit.
// add() throws when it cannot save: a request that is not on disk would be forgotten by a restart.
export interface RequestCounts { today(sourceId: string): number; add(sourceId: string, save: boolean): void }

const COUNTS_FILE = 'request-counts.json'
// Not only today's: a computer clock that is a day wrong for a minute must find the count again when it is put right. The
// days used last are kept, whatever their dates, because a wrong clock can say anything.
const DAYS_KEPT = 8
type Days = Map<string, Map<string, number>> // the one used last at the end

function readCounts(data: Uint8Array | undefined): Days {
  try {
    const days = Object.entries(JSON.parse(new TextDecoder().decode(data)) as Record<string, object>)
    return new Map(days.map(([day, counts]) => [day, new Map(Object.entries(counts).filter(([, n]) => Number.isSafeInteger(n) && n > 0))]))
  } catch { return new Map() }         // none yet, or not ours: nothing is known to have been asked
}

export function createRequestCounts(storage: Storage | undefined, clock: Clock): RequestCounts {
  const days = readCounts(storage?.read(COUNTS_FILE)), today = (): string => new Date(clock.now()).toISOString().slice(0, 10)
  return {
    today: (sourceId) => days.get(today())?.get(sourceId) ?? 0,
    add(sourceId, save) {
      const day = today(), counts = days.get(day) ?? new Map<string, number>()
      counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1)
      days.delete(day)
      days.set(day, counts)
      for (const old of [...days.keys()].slice(0, -DAYS_KEPT)) days.delete(old)
      if (save && storage) writeSafely(storage, COUNTS_FILE, new TextEncoder().encode(JSON.stringify(Object.fromEntries([...days].map(([key, of]) => [key, Object.fromEntries(of)])))))
    },
  }
}
