// The last 24 hours: frames and movements, in hourly files, with 3 hours in memory. Ports server/history.mjs.
//
// A file is traffic-YYYY-MM-DDTHH.ndjson.gz, for one UTC hour: lines of JSON, in gzip members put one after another,
// which any gzip reader takes as one file.
//   { format, pack }                                  first
//   { identities, statuses, sources, frames }         a block of up to 12 frames, with rows as HistoryRow; one member each
//   { movements }                                     last
// A block names nothing outside itself. So the blocks in memory are the parts of the file: a save compresses only what is
// new, and an hour that is over the size limit by itself loses its oldest blocks.
import { gunzipSync, gzipSync } from 'node:zlib'
import { TAKEOFF } from '@msp-live/engine'
import type { AirportPack, Clock, Envelope, HistoryIndex, HistoryRow, Movement, Ms, RecordedAircraft, RecordedFrame, RecordedStatus } from '@msp-live/model'
import { writeSafely } from './storage.ts'
import type { Storage } from './storage.ts'

export const HISTORY = {
  frameMs: 5_000, memoryMs: 3 * 3_600_000, keepMs: 24 * 3_600_000, rangeMs: 30 * 60_000, bucketMs: 10 * 60_000,
  withoutStorageMb: 40, saveMs: 60_000, reportMaxAgeMs: 30_000, playableArrivalMs: 50_000, playableDepartureMs: 20_000,
} as const

export interface HistoryStore {
  offer(frame: () => RecordedFrame): boolean // never two within 5 s; calls `frame` only when one is due
  add(frame: RecordedFrame): void      // always, in time order; for simulated history and the tools
  addMovements(movements: Movement[]): void // same id: the newer replaces the older; the same event under another id only lengthens it
  range(from: Ms, to: Ms): RecordedFrame[] // no length limit; the API sets it
  movements(): Movement[]              // newest first, clipped to what is still recorded
  index(): Omit<HistoryIndex, keyof Envelope>
  flush(): void                        // writes what changed, then removes what is too old or too much
}

const FORMAT = 1, HOUR_MS = 3_600_000, MB = 1024 * 1024
const HOUR_FILE = /^traffic-(\d{4}-\d{2}-\d{2}T\d{2})\.ndjson\.gz$/
const OWN_FILE = /^(traffic-\d{4}-\d{2}-\d{2}T\d{2}\.ndjson\.gz|engine-state\.json|request-counts\.json)(\.tmp)?$/

// ---------------------------------------------------------------- frames to a line of JSON and back

type Identity = Pick<RecordedAircraft, 'aircraftId' | 'kind' | 'identity'>
interface PackedFrame { t: Ms; simulated: boolean; runwaysInUse: string[]; rows: HistoryRow[] }
interface Block { identities: Identity[]; statuses: RecordedStatus[]; sources: string[]; frames: PackedFrame[] }

const GROUND = ['air', 'ground', 'unknown'] as const
const FRAMES_IN_BLOCK = 12

// Written down at once, so nothing that changes later can change what was recorded.
interface OpenBlock { identities: Map<string, number>; statuses: Map<string, number>; sources: Map<string, number>; frames: string[] }
const openBlock = (): OpenBlock => ({ identities: new Map(), statuses: new Map(), sources: new Map(), frames: [] })

const packFrame = (block: OpenBlock, frame: RecordedFrame): void => {
  const numbered = (list: Map<string, number>, value: unknown): number => {
    const text = JSON.stringify(value), known = list.get(text) ?? list.size
    list.set(text, known)
    return known
  }
  const rows = frame.aircraft.map(({ aircraftId, kind, identity, status, position: p }): HistoryRow => [
    numbered(block.identities, { aircraftId, kind, identity }), numbered(block.statuses, status), numbered(block.sources, p.source),
    frame.t - p.observedAt, Math.round(p.lat * 1e5), Math.round(p.lon * 1e5), GROUND.indexOf(p.ground) as 0 | 1 | 2,
    p.altBaroFt ?? null, p.altGeomHaeFt ?? null, p.groundSpeedKt ?? null, p.trackDeg ?? null, p.trueHeadingDeg ?? null, p.verticalRateFpm ?? null,
    p.method, p.receivedAt - p.observedAt, p.observedAt - p.movedAt,
  ])
  block.frames.push(JSON.stringify({ t: frame.t, simulated: frame.simulated, runwaysInUse: frame.runwaysInUse, rows } satisfies PackedFrame))
}
const lineOf = ({ identities, statuses, sources, frames }: OpenBlock): string =>
  `{"identities":[${[...identities.keys()].join()}],"statuses":[${[...statuses.keys()].join()}],"sources":[${[...sources.keys()].join()}],"frames":[${frames.join()}]}`

const unpackFrames = (line: string, from: Ms, to: Ms): RecordedFrame[] => {
  const { identities, statuses, sources, frames } = JSON.parse(line) as Block
  return frames.filter(({ t }) => t >= from && t <= to).map(({ t, simulated, runwaysInUse, rows }) => ({
    t, simulated, runwaysInUse,
    aircraft: rows.map(([identity, status, source, ago, lat, lon, ground, altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg, verticalRateFpm, method, lag, movedAgo]): RecordedAircraft => ({
      ...identities[identity]!, status: statuses[status]!,
      position: {
        observedAt: t - ago, receivedAt: t - ago + lag, movedAt: t - ago - movedAgo, source: sources[source]!, method, lat: lat / 1e5, lon: lon / 1e5, ground: GROUND[ground],
        ...(altBaroFt === null ? {} : { altBaroFt }), ...(altGeomHaeFt === null ? {} : { altGeomHaeFt }), ...(groundSpeedKt === null ? {} : { groundSpeedKt }),
        ...(trackDeg === null ? {} : { trackDeg }), ...(trueHeadingDeg === null ? {} : { trueHeadingDeg }), ...(verticalRateFpm === null ? {} : { verticalRateFpm }),
      },
    })),
  }))
}

// ---------------------------------------------------------------- the store

interface Note { t: Ms; aircraft: number; simulated: boolean } // what the index needs of a frame
type Part = { from: Ms; to: Ms } & ({ line: string } | { packed: Uint8Array }) // a closed block; compressed when it is first saved
interface Hour {
  key: string                          // '2026-01-15T18'
  notes: Note[]
  movements: Map<string, Movement>
  parts?: Part[]                       // absent: only on disk
  open?: OpenBlock
  dirty: boolean
}

const hourKey = (t: Ms): string => new Date(t).toISOString().slice(0, 13)
const hourEnd = (key: string): Ms => Date.parse(`${key}:00:00Z`) + HOUR_MS
const fileOf = (key: string): string => `traffic-${key}.ndjson.gz`
const gzipLine = (line: string): Uint8Array => gzipSync(`${line}\n`)
const lineIn = (part: Part): string => 'line' in part ? part.line : gunzipSync(part.packed).toString('utf8')
const problemWith = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? (error as Error).name // a message can hold a path

// No storage: the older hours are kept compressed in memory instead, under the same 24 h and at most `withoutStorageMb`.
export const createHistoryStore = (options: { pack: AirportPack; clock: Clock; storage?: Storage; maxMb: number; log(line: string): void }): HistoryStore => {
  const { pack, clock, storage, log } = options
  const header = gzipLine(JSON.stringify({ format: FORMAT, pack: pack.id }))
  const hours = new Map<string, Hour>() // oldest first
  const foreign = new Set<string>()    // hours whose file belongs to another airport or version; not written over
  let lastT = -Infinity

  const closeBlock = (hour: Hour): void => {
    if (!hour.open) return
    const { frames } = hour.open, notes = hour.notes.slice(-frames.length)
    partsOf(hour).push({ from: notes[0]!.t, to: notes.at(-1)!.t, packed: gzipLine(lineOf(hour.open)) })
    delete hour.open
  }

  // ---------- reading files ----------
  type Contents = Required<Pick<Hour, 'notes' | 'movements' | 'parts'>>
  const read = (key: string): Contents | undefined => {
    const name = fileOf(key)
    try {
      const bytes = storage?.read(name)
      if (!bytes) return undefined
      const [first, ...lines] = gunzipSync(bytes).toString('utf8').trimEnd().split('\n')
      const { format, pack: packId } = JSON.parse(first!) as { format: unknown; pack: unknown }
      if (format !== FORMAT || packId !== pack.id) {
        if (!foreign.has(key)) log(`history: ${name} was written for another airport or version and is left alone`)
        foreign.add(key)
        return undefined
      }
      const contents: Contents = { notes: [], movements: new Map(), parts: [] }
      for (const line of lines) {
        const value = JSON.parse(line) as Block | { movements: Movement[] }
        if ('movements' in value) { for (const m of value.movements) contents.movements.set(m.id, m); continue }
        contents.notes.push(...value.frames.map(({ t, rows, simulated }) => ({ t, aircraft: rows.length, simulated })))
        contents.parts.push({ from: value.frames[0]!.t, to: value.frames.at(-1)!.t, line })
      }
      return contents
    } catch (error) {
      log(`history: ${name} cannot be read and is passed over (${problemWith(error)})`)
      return undefined
    }
  }
  // Read back when an hour that is only on disk is asked for, or gains something. Let go again at the next flush.
  const partsOf = (hour: Hour): Part[] => {
    if (!hour.parts) {
      const contents = read(hour.key)
      hour.parts = contents?.parts ?? []
      hour.notes = contents?.notes ?? [] // gone from the disk: it is gone from the index too
    }
    return hour.parts
  }

  const hourAt = (t: Ms): Hour => {
    const key = hourKey(t)
    let hour = hours.get(key)
    if (!hour) {
      hour = { key, notes: [], movements: new Map(), parts: [], dirty: true }
      hours.set(key, hour)
      const inOrder = [...hours].sort(([a], [b]) => (a < b ? -1 : 1))
      hours.clear()
      for (const [k, h] of inOrder) hours.set(k, h)
    }
    return hour
  }

  const fileKeys = (): string[] => storage!.list().flatMap(({ name }) => HOUR_FILE.exec(name)?.[1] ?? []).sort()
  if (storage) for (const key of fileKeys()) {
    const contents = read(key)
    if (!contents) continue
    hours.set(key, { key, notes: contents.notes, movements: contents.movements, dirty: false })
    lastT = Math.max(lastT, contents.notes.at(-1)?.t ?? -Infinity)
  }

  // ---------- writing and removing ----------
  const packed = (part: Part): Uint8Array => 'packed' in part ? part.packed : gzipLine(part.line)
  const partBytes = (hour: Hour): number => partsOf(hour).reduce((sum, part) => sum + packed(part).length, 0)
  // Its oldest blocks go until it fits, but never the newest one. Gives the size it has then.
  const shorten = (hour: Hour, bytes: number, most: number): number => {
    const parts = partsOf(hour)
    let goneTo = -Infinity
    while (bytes > most && parts.length > 1) {
      const gone = parts.shift()!
      bytes -= packed(gone).length
      goneTo = gone.to
    }
    hour.notes = hour.notes.filter(({ t }) => t > goneTo)
    for (const [id, { t }] of hour.movements) if (t <= goneTo) hour.movements.delete(id)
    return bytes
  }
  const write = (disk: Storage, hour: Hour, most: number): void => {
    hour.parts = partsOf(hour).map((part) => ({ from: part.from, to: part.to, packed: packed(part) }))
    const movements = (): Uint8Array => gzipLine(JSON.stringify({ movements: [...hour.movements.values()] }))
    hour.dirty = true
    if (shorten(hour, header.length + movements().length + partBytes(hour), most) > most) return // not one block fits: it stays in memory
    writeSafely(disk, fileOf(hour.key), Buffer.concat([header, ...partsOf(hour).map(packed), movements()]))
    hour.dirty = false
  }

  const isOver = (key: string): boolean => (hours.get(key)?.notes.at(-1)?.t ?? hourEnd(key)) < clock.now() - HISTORY.keepMs

  const tidyDisk = (disk: Storage): void => {
    const most = options.maxMb * MB
    const own = () => disk.list().filter(({ name }) => isOwnFile(name))
    const sizeOf = (files: { bytes: number }[]) => files.reduce((sum, { bytes }) => sum + bytes, 0)
    // Writing is done in one go, so a temporary file found here was left by a process that was stopped.
    for (const { name } of own()) if (name.endsWith('.tmp')) disk.remove(name)
    for (const key of fileKeys()) if (isOver(key)) { disk.remove(fileOf(key)); hours.delete(key); foreign.delete(key) }

    // The newest hour gets what the files that are never removed leave; the hours before it make room below.
    const newest = [...hours.values()].filter(({ key }) => !foreign.has(key)).at(-1)
    const room = most - sizeOf(own().filter(({ name }) => !HOUR_FILE.test(name)))
    const newestBytes = newest ? sizeOf(own().filter(({ name }) => name === fileOf(newest.key))) : 0
    for (const hour of hours.values()) {
      if (!foreign.has(hour.key) && !isOver(hour.key) && (hour.dirty || (hour === newest && newestBytes > room))) write(disk, hour, hour === newest ? room : Infinity)
    }
    for (const key of fileKeys()) {
      if (sizeOf(own()) <= most) break
      log(`history: removed ${fileOf(key)} to stay within ${options.maxMb} MB`)
      disk.remove(fileOf(key))
      foreign.delete(key)
      if (key !== newest?.key) hours.delete(key)
    }
  }
  const tidyMemory = (): void => {
    let room = Math.min(options.maxMb, HISTORY.withoutStorageMb) * MB
    for (const hour of [...hours.values()].reverse()) { // the newest first, as long as there is room
      if (room <= 0) hours.delete(hour.key)
      else room -= shorten(hour, partBytes(hour), room)
    }
  }

  // ---------- what is still valid ----------
  const notes = (): Note[] => {
    const cutoff = clock.now() - HISTORY.keepMs
    return [...hours.values()].flatMap((hour) => hour.notes).filter(({ t }) => t >= cutoff)
  }

  // An engine started from recorded frames may confirm a landing again at its first reports, if the one that confirmed
  // it before came after the last frame. After a longer silence the rule starts anew, so it cannot be the same one.
  const sameEvent = ({ id, aircraftId, direction, partial, t }: Movement): Movement | undefined => {
    const near = [...new Set([hourKey(t), hourKey(t - TAKEOFF.staleMs)])].flatMap((key) => hours.get(key) ?? [])
    if (near.some((hour) => hour.movements.has(id))) return undefined
    return near.flatMap((hour) => [...hour.movements.values()])
      .find((m) => m.aircraftId === aircraftId && m.direction === direction && m.partial === partial && Math.abs(t - m.t) <= TAKEOFF.staleMs)
  }

  const store: HistoryStore = {
    offer(frame) {
      if (clock.now() - lastT < HISTORY.frameMs) return false
      store.add(frame())
      return true
    },
    add(frame) {
      const hour = hourAt(frame.t)
      partsOf(hour)
      packFrame(hour.open ??= openBlock(), frame)
      hour.notes.push({ t: frame.t, aircraft: frame.aircraft.length, simulated: frame.simulated })
      hour.dirty = true
      lastT = Math.max(lastT, frame.t)
      if (hour.open.frames.length >= FRAMES_IN_BLOCK) closeBlock(hour)
    },
    addMovements(movements) {
      for (const movement of movements) {
        const known = sameEvent(movement), hour = hourAt((known ?? movement).t)
        hour.movements.set((known ?? movement).id, known ? { ...known, end: Math.max(known.end, movement.end) } : movement)
        hour.dirty = true
      }
    },
    range(from, to) {
      from = Math.max(from, clock.now() - HISTORY.keepMs)
      return [...hours.values()].filter((hour) => hour.notes.some(({ t }) => t >= from && t <= to)).flatMap((hour) => [
        ...partsOf(hour).filter((part) => part.to >= from && part.from <= to).map(lineIn),
        ...(hour.open ? [lineOf(hour.open)] : []),
      ].flatMap((line) => unpackFrames(line, from, to)))
    },
    movements() {
      const from = notes()[0]?.t ?? Infinity
      // One report of a partial clip is nothing to play.
      return [...hours.values()].flatMap((hour) => [...hour.movements.values()]).filter((m) => m.notBefore >= from && (!m.partial || m.end > m.since))
        .map((m) => ({ ...m, since: Math.max(from, m.since) })).sort((a, b) => b.t - a.t)
    },
    index() {
      const frames = notes(), first = frames[0], last = frames.at(-1), recent = clock.now() - HISTORY.memoryMs
      const buckets = new Map<Ms, HistoryIndex['buckets'][number]>()
      const bucketOf = (at: Ms) => {
        const t = Math.floor(at / HISTORY.bucketMs) * HISTORY.bucketMs, bucket = buckets.get(t) ?? { t, arrivals: 0, departures: 0 }
        buckets.set(t, bucket)
        return bucket
      }
      for (const { t, aircraft } of frames) { const bucket = bucketOf(t); bucket.aircraft = Math.max(bucket.aircraft ?? 0, aircraft) }
      const confirmed = store.movements().filter((m) => !m.partial), latest = confirmed.filter((m) => m.t > recent)
      for (const m of confirmed) bucketOf(m.t)[m.direction === 'arrival' ? 'arrivals' : 'departures']++
      const playable = (direction: Movement['direction']) => latest.find((m) => m.direction === direction && isPlayable(m))
      const lastPlayableArrival = playable('arrival'), lastPlayableDeparture = playable('departure')
      return {
        enabled: true, ...(first && last ? { from: first.t, to: last.t } : {}),
        frames: frames.length, simulatedFrames: frames.filter((f) => f.simulated).length,
        buckets: [...buckets.values()].sort((a, b) => a.t - b.t), movements3h: latest.length,
        ...(lastPlayableArrival ? { lastPlayableArrival } : {}), ...(lastPlayableDeparture ? { lastPlayableDeparture } : {}),
      }
    },
    flush() {
      for (const hour of hours.values()) closeBlock(hour)
      if (storage) try { tidyDisk(storage) } catch (error) { log(`history: could not be saved, trying again at the next save (${problemWith(error)})`) }
      for (const key of [...hours.keys()]) if (isOver(key)) hours.delete(key)
      if (!storage) return tidyMemory()
      for (const hour of [...hours.values()]) if (hourEnd(hour.key) < clock.now() - HISTORY.memoryMs) {
        if (foreign.has(hour.key)) hours.delete(hour.key) // there is no file it can go to
        else if (!hour.dirty) delete hour.parts
      }
    },
  }
  return store
}

export const isPlayable = (movement: Movement): boolean => !movement.partial && movement.runway !== undefined
  && movement.t - movement.since >= (movement.direction === 'arrival' ? HISTORY.playableArrivalMs : HISTORY.playableDepartureMs)

// True for names this app writes: hour files, saved state, request counts and their temporary files. The size limit
// counts them all; only hour files and leftover temporary files are ever removed.
export const isOwnFile = (name: string): boolean => OWN_FILE.test(name)
