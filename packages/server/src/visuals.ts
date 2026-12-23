// Finds and checks models and maps. Written once for any kind of visual.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { BadPayload, checkMap, checkModel } from '@msp-live/model'
import type { AircraftModel, Checked, MapSetup, VisualItem, VisualKind, VisualsReply } from '@msp-live/model'
import { StartupError } from './config.ts'
import { readGlb } from './glb.ts'

export interface VisualsDir { dir: string; origin: 'public' | 'private' } // holds <kind>/<id>/ folders

// baseUrl: '/visuals/<public|private>/aircraft/<id>/<hash>/', with a hash of the names, sizes and contents in the folder.
export type FoundModel = AircraftModel & { baseUrl: string; origin: 'public' | 'private'; triangles: number }
export type FoundMap = MapSetup & { origin: 'public' | 'private' }
export interface Visuals {
  models: FoundModel[]                 // best match first: private, then priority, then folder name
  maps: FoundMap[]
  problems: VisualsReply['problems']
  file(path: string): string | undefined // '<baseUrl>model.glb' to a real file inside that item's folder; another hash is not found
  version: string                      // changes when any file's size or time does
}

// SPEC section 10, "Keeping it fast". `lightTriangles`: a model over it is drawn in full for a few aircraft only.
const LIMITS = { bytes: 10 * 1024 * 1024, triangles: 100_000, lightTriangles: 10_000 }

type Origin = VisualsDir['origin']
type Report = (message: string, severity?: 'error' | 'warning') => void
interface File { name: string; path: string; bytes: number; changedAt: number } // name: inside the item's folder, 'model.glb'
interface Item { origin: Origin; kind: string; id: string; files: File[]; failed?: string }

// Reads the disk now; missing directories are empty. Never throws for a bad item.
export const findVisuals = (dirs: VisualsDir[]): Visuals => {
  const items = itemsIn(dirs), models: FoundModel[] = [], maps: FoundMap[] = [], problems: Visuals['problems'] = [], served = new Map<string, string>()
  for (const item of items) {
    const { kind, id, origin } = item
    const report: Report = (message, severity = 'error') => { problems.push({ kind, id, severity, message }) }
    try {
      if (item.failed) report(`the folder cannot be read (${item.failed})`)
      else if (kind === 'map') {
        const map = readJson<MapSetup>(item, kind, checkMap, report)
        if (map) maps.push({ ...map, origin })
      } else if (kind === 'aircraft') {
        const model = readModel(item, report)
        if (!model) continue
        models.push(model)
        for (const { name, path } of item.files) served.set(model.baseUrl + name, path)
      } else report(`"${kind}" is not a kind of visual this version knows. It knows ${KINDS.join(' and ')}`)
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === undefined) throw error // ours, not the item's
      report(`a file in the folder cannot be read (${code})`)
    }
  }
  return { models: models.sort(bestFirst), maps: maps.sort(bestFirst), problems, file: (path) => served.get(path), version: versionOf(items) }
}

// The `version` alone, for looking every second: it reads no file's content.
export const visualsVersion = (dirs: VisualsDir[]): string => versionOf(itemsIn(dirs))

// Throws StartupError listing the ids found when `id` is not one of them.
export const chooseMap = (visuals: Visuals, id: string): FoundMap => {
  const map = visuals.maps.find((one) => one.id === id)
  if (map) return map
  const why = visuals.problems.filter((p) => p.kind === 'map' && p.id === id && p.severity === 'error').map((p) => p.message)
  const there = [...new Set(visuals.maps.map((one) => one.id))].join(', ') || 'none'
  throw new StartupError(`${why.length > 0 ? `The map "${id}" cannot be used: ${why.join('; ')}` : `There is no map "${id}"`}. There are: ${there}.`)
}

const KINDS = Object.keys({ aircraft: true, map: true } satisfies Record<VisualKind, true>)

const byName = (a: string, b: string): number => a < b ? -1 : Number(a > b)
const bestFirst = (a: VisualItem & { origin: Origin }, b: VisualItem & { origin: Origin }): number =>
  Number(b.origin === 'private') - Number(a.origin === 'private') || (b.priority ?? 0) - (a.priority ?? 0) || byName(a.id, b.id)

// ---------------------------------------------------------------- one item

function readJson<T extends VisualItem>({ id, origin, files }: Item, kind: VisualKind, check: (raw: unknown, origin: Origin) => Checked<T>, report: Report): T | undefined {
  const name = kind === 'aircraft' ? 'model.json' : 'map.json', file = files.find((f) => f.name === name)
  if (!file) { report(`there is no ${name} in the folder`); return undefined }
  let raw: unknown
  try { raw = JSON.parse(readFileSync(file.path, 'utf8').replace(/^\uFEFF/, '')) } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    report(`${name} is not valid JSON: ${error.message}`)
    return undefined
  }
  const { value, problems } = check(raw, origin)
  for (const { path, message, severity } of problems) report(path === '' ? `${name} ${message}` : `"${path}" in ${name} ${message}`, severity)
  if (value && value.id !== id) { report(`"id" in ${name} is "${value.id}", but the folder is called "${id}". They must be the same`); return undefined }
  return value
}

function readModel(item: Item, report: Report): FoundModel | undefined {
  const model = readJson<AircraftModel>(item, 'aircraft', checkModel, report)
  if (!model) return undefined
  const { farFile, ...rest } = model
  const triangles = trianglesOf(item, model.file, LIMITS.triangles, report)
  if (triangles === undefined) return undefined
  const isFarUsable = farFile !== undefined && trianglesOf(item, farFile, LIMITS.lightTriangles, (message) => report(`${message}. The model is used without its "farFile"`, 'warning')) !== undefined
  return { ...rest, ...(isFarUsable ? { farFile } : {}), origin: item.origin, triangles, baseUrl: `/visuals/${item.origin}/aircraft/${item.id}/${hashOf(item.files)}/` }
}

// Undefined after a problem that makes the file unusable.
function trianglesOf({ files }: Item, name: string, most: number, report: Report): number | undefined {
  const file = files.find((f) => f.name === name)
  if (!file) { report(`there is no file "${name}" in the folder`); return undefined }
  if (file.bytes > LIMITS.bytes) { report(`${name} is ${(file.bytes / 1024 / 1024).toFixed(1)} MB. The most is ${LIMITS.bytes / 1024 / 1024} MB`); return undefined }
  try {
    const { triangles } = readGlb(readFileSync(file.path))
    if (triangles <= most) return triangles
    report(`${name} has ${triangles.toLocaleString('en-US')} triangles. The most is ${most.toLocaleString('en-US')}`)
  } catch (error) {
    if (!(error instanceof BadPayload)) throw error
    report(`${name} cannot be used: ${error.message}`)
  }
  return undefined
}

function hashOf(files: File[]): string {
  const hash = createHash('sha256')
  for (const { name, path } of files) {
    const content = readFileSync(path)
    hash.update(JSON.stringify([name, content.length])).update(content)
  }
  return hash.digest('hex').slice(0, 16)
}

// ---------------------------------------------------------------- the folders

const versionOf = (items: Item[]): string =>
  createHash('sha256').update(JSON.stringify(items.map(({ origin, kind, id, failed, files }) => [origin, kind, id, failed, files.map((f) => [f.name, f.bytes, f.changedAt])]))).digest('hex').slice(0, 16)

const itemsIn = (dirs: VisualsDir[]): Item[] => dirs.flatMap(({ dir, origin }) => foldersIn(dir).flatMap((kind) => foldersIn(join(dir, kind)).map((id): Item => {
  try { return { origin, kind, id, files: filesIn(join(dir, kind, id)) } } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === undefined) throw error
    return { origin, kind, id, files: [], failed: code }
  }
})))

// Files whose name begins with a dot belong to the system (.DS_Store), and are neither served nor a change.
const isHidden = (name: string): boolean => name.startsWith('.')

// Links count as what they lead to; one that leads nowhere is passed over.
const statOf = (path: string) => { try { return statSync(path) } catch { return undefined } }
const foldersIn = (dir: string): string[] => existsSync(dir) ? readdirSync(dir).filter((name) => !isHidden(name) && statOf(join(dir, name))?.isDirectory()).sort(byName) : []

// Every file below the folder. A link that leads out of it is left out here, so nothing outside can ever be served.
function filesIn(folder: string): File[] {
  const base = realpathSync(folder)
  return readdirSync(base, { recursive: true, withFileTypes: true }).flatMap((entry): File[] => {
    const at = join(entry.parentPath, entry.name), name = relative(base, at), stat = statOf(at)
    if (name.split(sep).some(isHidden) || !stat?.isFile()) return []
    const path = realpathSync(at)
    return path.startsWith(base + sep) ? [{ name, path, bytes: stat.size, changedAt: stat.mtimeMs }] : []
  }).sort((a, b) => byName(a.name, b.name))
}
