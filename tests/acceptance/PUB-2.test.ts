// PUB-2: "Every data file, model, image and fixture against a manifest of origin and licence. None missing; none from
// recordings; nothing from OLD_APP that is not listed."
//
// Three kinds of manifest say where a file comes from (docs/ARCHITECTURE.md, "What is on disk"):
//   airports/<id>/airport.json      `licences`: one entry for each file of the pack
//   visuals/<kind>/<id>/*.json      `credit` and `licence`, for itself and for each file of its folder that it names
//   licences.json                   [{ path, origin, licence, url? }] for anything else, beside it or in a folder above it;
//                                   `path` goes from the folder of licences.json
// Program text, documents and package settings are ours, under LICENSE. Everything else is data, and so is every file in a
// folder named fixtures, and program text that is really a table of measured numbers or a file written out in letters. A
// kind of file that this test does not know is data too: it is asked for, not let through.
//
// A file that the old app has as well needs an entry whose origin says "the old app". That is looked at when OLD_APP is set.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, relative } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { acceptance, repositoryRoot } from '../harness/index.ts'

type Files = Map<string, Buffer>
interface Claim { by: string; origin: string; licence: string; url?: string }

// ---------------------------------------------------------------- which files are data

const OURS = /\.(ts|css|html|sh|md)$|(^|\/)(\.gitignore|LICENSE|package\.json|package-lock\.json|tsconfig(\.\w+)?\.json|licences\.json)$|^tests\/mutants\/[A-Z]+-\d+\.patch$/
const isFixture = (path: string): boolean => /(^|\/)fixtures\//.test(path)
// The program file with most such numbers has 17 today.
const MANY_NUMBERS = 100
function isData(path: string, content: Buffer): boolean {
  if (/(^|\/)licences\.json$/.test(path)) return false
  if (!OURS.test(path) || isFixture(path)) return true
  if (path === 'package-lock.json') return false
  const text = content.toString('utf8')
  return (text.match(/\d\.\d{4,}/g)?.length ?? 0) > MANY_NUMBERS || /[A-Za-z0-9+/]{300,}/.test(text)
}

// ---------------------------------------------------------------- what the manifests say

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textsIn = (value: unknown): string[] => typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : []
const parse = (content: Buffer): unknown => { try { return JSON.parse(content.toString('utf8')) } catch { return undefined } }

// Those that let anybody copy and change it, which a public repository promises.
const MAY_PUBLISH = /^(MIT|ISC|BSD-[23]-Clause|Apache-2\.0|CC0-1\.0|CC-BY-[34]\.0|CC-BY-SA-[34]\.0|ODbL-1\.0|public domain)$/i

function readManifests(files: Files): { claims: Map<string, Claim[]>; problems: string[] } {
  const claims = new Map<string, Claim[]>(), problems: string[] = []
  const claim = (by: string, folder: string, path: unknown, origin: unknown, licence: unknown, url: unknown): void => {
    const named = `${by}: ${JSON.stringify(path)}`
    if (typeof path !== 'string' || !path || posix.isAbsolute(path) || posix.normalize(path) !== path || path.startsWith('..')) { problems.push(`${named} is not the path of a file under it`); return }
    const full = posix.join(folder, path)
    if (!files.has(full)) problems.push(`${named} is listed and does not exist`)
    if (typeof origin !== 'string' || !/\w{3}/.test(origin)) problems.push(`${named} has no origin`)
    if (typeof licence !== 'string' || !MAY_PUBLISH.test(licence)) problems.push(`${named} has no licence that lets us publish it`)
    if (url !== undefined && (typeof url !== 'string' || !/^https?:\/\/\w/.test(url))) problems.push(`${named} has an address that is none`)
    claims.set(full, [...(claims.get(full) ?? []), { by, origin: String(origin), licence: String(licence), ...(typeof url === 'string' ? { url } : {}) }])
  }
  for (const [path, content] of files) {
    const folder = posix.dirname(path), [top, kind, , name, ...deeper] = path.split('/')
    if (posix.basename(path) === 'licences.json') {
      const list = parse(content)
      if (!Array.isArray(list)) problems.push(`${path} is not a list`)
      else for (const one of list as unknown[]) if (isObject(one)) claim(path, folder, one['path'], one['origin'], one['licence'], one['url'])
        else problems.push(`${path} has an entry that is none`)
    } else if (/^airports\/[^/]+\/airport\.json$/.test(path)) {
      const pack = parse(content), list = isObject(pack) ? pack['licences'] : undefined
      if (!Array.isArray(list)) problems.push(`${path} has no licences`)
      else for (const one of list as unknown[]) if (isObject(one)) claim(path, folder, one['file'], one['origin'], one['licence'], one['url'])
    } else if (top === 'visuals' && name?.endsWith('.json') && deeper.length === 0) {
      const item = parse(content)
      if (!isObject(item) || item['kind'] !== kind) continue // not the item's own file; it needs an entry like any other
      const { credit, licence, sourceUrl } = item
      const about = new Set(textsIn(item))
      for (const file of [name, ...[...files.keys()].filter((other) => other.startsWith(`${folder}/`)).map((other) => other.slice(folder.length + 1)).filter((other) => other !== name && about.has(other))]) claim(path, folder, file, credit, licence, sourceUrl)
      if (kind === 'map' && item['use'] !== 'open') problems.push(`${path}: only a map of open use may be public`)
    }
  }
  return { claims, problems }
}

// ---------------------------------------------------------------- recordings

// One aircraft at one place, in the words of a receiver, of the old app or of this one.
const isReport = (value: unknown): boolean => isObject(value) && ['hex', 'icao', 'icao24', 'aircraftId', 'flight', 'callsign'].some((key) => typeof value[key] === 'string') && (isObject(value['position']) ? 'lat' in value['position'] : 'lat' in value && 'lon' in value)
const reportsIn = (value: unknown): number => typeof value !== 'object' || value === null ? 0 : Number(isReport(value)) + Object.values(value).reduce((sum: number, one) => sum + reportsIn(one), 0)
function looksRecorded(path: string, content: Buffer): boolean {
  if (/\.(ndjson|jsonl)(\.\w+)?$/.test(path)) return true
  let bytes = content
  if (content[0] === 0x1f && content[1] === 0x8b) { try { bytes = gunzipSync(content) } catch { return true } } // what cannot be read cannot be trusted
  if (/\.(ts|css|html|sh|md)$/.test(path) || bytes.includes(0)) return false
  const whole = parse(bytes)
  return reportsIn(whole === undefined ? bytes.toString('utf8').split('\n').map((line) => parse(Buffer.from(line))) : whole) > 0
}

// ---------------------------------------------------------------- the old app

// What two files have in common when one was copied from the other: the bytes; the text without its spaces and line ends;
// and the shapes inside a .glb, whose description can be written anew around them.
function marks(path: string, content: Buffer): string[] {
  if (content.length < 40) return []   // an empty list is nobody's
  const parts: [string, Buffer][] = [['bytes', content]]
  if (path.endsWith('.glb')) {
    for (let at = 12; at + 8 <= content.length;) {
      const length = content.readUInt32LE(at)
      if (content.readUInt32LE(at + 4) === 0x004e4942 && length > 0) parts.push(['shape', content.subarray(at + 8, at + 8 + length)])
      at += 8 + length
    }
  } else if (!content.includes(0)) parts.push(['text', Buffer.from(content.toString('utf8').replace(/\s+/g, ''))])
  return parts.map(([what, part]) => `${what} ${createHash('sha256').update(part).digest('hex')}`)
}

// ---------------------------------------------------------------- all of it

function problemsOf(files: Files, old: ReadonlyMap<string, string> = new Map()): { problems: string[]; data: string[] } {
  const { claims, problems } = readManifests(files), data: string[] = []
  for (const [path, content] of files) {
    const about = claims.get(path) ?? []
    if (isData(path, content)) {
      data.push(path)
      if (about.length === 0) problems.push(`${path}: no origin and licence`)
      const isInvented = about.length > 0 && about.every(({ origin }) => /\binvented\b|\bmade[ -]up\b/i.test(origin))
      if (isFixture(path) && about.length > 0 && !isInvented && !about.every(({ origin }) => /\bwritten for\b/i.test(origin))) problems.push(`${path}: a fixture is invented or written for this project, and its origin must say so`)
      if (looksRecorded(path, content) && !isInvented) problems.push(`${path}: looks like recorded traffic`)
    }
    const same = marks(path, content).map((mark) => old.get(mark)).find((other) => other !== undefined)
    if (same !== undefined && !about.some(({ origin }) => /\bthe old app\b/i.test(origin))) problems.push(`${path}: the old app has it too, as ${same}, and no manifest says so`)
  }
  return { problems, data }
}

function trackedFiles(): Files {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repositoryRoot, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 20_000 }).split('\0')
  // A link is judged by PUB-6; what it leads to is in the list itself.
  return new Map([...new Set(paths)].filter((path) => path && lstatSync(join(repositoryRoot, path), { throwIfNoEntry: false })?.isFile()).map((path) => [path, readFileSync(join(repositoryRoot, path))]))
}

acceptance('PUB-2', 'every data file, model, image and fixture has an origin and a licence', { samples: 90 }, (check) => {
  const { problems, data } = problemsOf(trackedFiles())
  // The least there must be: both airports, both maps, the 33 models of the old app's set, and the fixtures.
  for (const [what, pattern, least] of [['airport files', /^airports\/(kmsp|testfield)\//, 4], ['maps', /^visuals\/map\/(usgs|plain)\/map\.json$/, 2], ['models', /^visuals\/aircraft\/[^/]+\/.+\.glb$/, 33], ['fixtures', /^tests\/fixtures\//, 15]] as const)
    assert.ok(data.filter((path) => pattern.test(path)).length >= least, `${what} were looked at`)
  assert.deepEqual(problems, [])
  check.sample(data.length)
})

const { OLD_APP } = process.env
const NOT_COMPARED = 'OLD_APP is not set: the files were NOT compared with the old app'
acceptance('PUB-2', `nothing from the old app that is not listed${OLD_APP ? '' : ` (${NOT_COMPARED})`}`, { samples: 1, timeoutMs: 120_000 }, (check) => {
  if (!OLD_APP) { console.warn(NOT_COMPARED); check.sample(); return }
  assert.ok(existsSync(join(OLD_APP, 'package.json')), 'OLD_APP is the folder of the old app')
  const old = new Map<string, string>()
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (['node_modules', '.git', '.DS_Store'].includes(entry.name)) continue
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) for (const mark of marks(entry.name, readFileSync(path))) old.set(mark, relative(OLD_APP, path))
    }
  }
  walk(OLD_APP)
  assert.ok(old.size > 100, `${old.size} marks of old files`)
  const files = trackedFiles()
  assert.deepEqual(problemsOf(files, old).problems.filter((problem) => problem.includes('the old app has it too')), [])
  check.sample(files.size)
})

acceptance('PUB-2', 'our code is MIT; OpenStreetMap geometry keeps its licence and credit; the default map is public domain', { samples: 4 }, (check) => {
  const files = trackedFiles(), { claims } = readManifests(files)
  assert.match(files.get('LICENSE')!.toString(), /^MIT License\n/); assert.equal((parse(files.get('package.json')!) as { license?: string }).license, 'MIT'); check.sample()
  const [geometry, ...more] = claims.get('airports/kmsp/geometry.json') ?? []
  assert.ok(geometry && more.length === 0, 'one entry for the drawing of the airport')
  // https://www.openstreetmap.org/copyright asks for these words and names this licence.
  assert.match(geometry.origin, /© OpenStreetMap contributors/); assert.deepEqual([geometry.licence, geometry.url], ['ODbL-1.0', 'https://www.openstreetmap.org/copyright']); check.sample()
  for (const [path, about] of claims) for (const { origin, licence } of about) if (/openstreetmap/i.test(origin)) assert.equal(licence, 'ODbL-1.0', path)
  const { defaultMap } = parse(files.get('airports/kmsp/airport.json')!) as { defaultMap: string }
  for (const id of [defaultMap, 'usgs']) {
    const [map] = claims.get(`visuals/map/${id}/map.json`) ?? []
    assert.match(map?.origin ?? '', /USGS/, id); assert.equal(map?.licence, 'public domain', id)
  }
  check.sample()
  assert.ok(![...files.keys()].some((path) => /^visuals\/map\/esri\//.test(path)), 'imagery of unconfirmed terms stays private'); check.sample()
})

// ---------------------------------------------------------------- the test of the check: each slip is planted and must be found

const file = (value: unknown): Buffer => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
const MODEL = { kind: 'aircraft', id: 'a', file: 'model.glb', credit: 'Made at home', licence: 'MIT' }
const glb = (note: string, shape: string): Buffer => {
  const chunk = (kind: number, body: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32LE(body.length, 0); head.writeUInt32LE(kind, 4); return Buffer.concat([head, body]) }
  return Buffer.concat([Buffer.from('glTF\x02\0\0\0\0\0\0\0', 'latin1'), chunk(0x4e4f534a, file({ note })), chunk(0x004e4942, Buffer.from(shape))])
}
const SHAPE = 'the numbers of a wing, forty bytes and more of them'
const good = (): Record<string, Buffer> => ({
  'README.md': file('words'), 'packages/x/src/a.ts': file('export const a = 1.23456'), 'package-lock.json': file(`{"integrity":"${'A'.repeat(400)}"}`),
  'airports/t/airport.json': file({ licences: [{ file: 'airport.json', origin: 'Invented', licence: 'MIT' }, { file: 'geometry.json', origin: 'Invented', licence: 'MIT' }] }), 'airports/t/geometry.json': file({ gates: [] }),
  'visuals/aircraft/a/model.json': file(MODEL), 'visuals/aircraft/a/model.glb': glb('new', SHAPE),
  'tests/fixtures/feed.json': file({ aircraft: [{ hex: 'b00001', lat: 1, lon: 2 }] }), 'tests/fixtures/deep/b.ts': file('export {}'),
  'tests/fixtures/licences.json': file([{ path: 'feed.json', origin: 'Invented for the tests', licence: 'MIT' }, { path: 'deep/b.ts', origin: 'Written for this project', licence: 'MIT' }]),
})
const listed = (entry: object): Buffer => file([{ path: 'feed.json', origin: 'Invented for the tests', licence: 'MIT' }, { path: 'deep/b.ts', origin: 'Written for this project', licence: 'MIT' }, entry])
const NUMBERS = Array.from({ length: MANY_NUMBERS + 1 }, (_, i) => `[${i}.12345, 7]`).join()
const SLIPS: [what: string, change: Record<string, Buffer>, found: RegExp][] = [
  ['a picture in the documents', { 'docs/view.png': file('x') }, /^docs\/view\.png: no origin/],
  ['a kind of file nobody has thought of', { 'packages/x/a.dat': file('x') }, /^packages\/x\/a\.dat: no origin/],
  ['a settings-like file of data', { 'sources/x/routes.json': file({}) }, /^sources\/x\/routes\.json: no origin/],
  ['a table in program text', { 'packages/x/src/table.ts': file(`export const t = [${NUMBERS}]`) }, /table\.ts: no origin/],
  ['a picture in a style sheet', { 'packages/x/a.css': file(`a { background: url(data:image/png;base64,${'iVBORw0K'.repeat(50)}) }`) }, /a\.css: no origin/],
  ['a file that the airport does not list', { 'airports/t/status.json': file({}) }, /airports\/t\/status\.json: no origin/],
  ['a file that the model does not name', { 'visuals/aircraft/a/skin.png': file('x') }, /skin\.png: no origin/],
  ['a model without a licence', { 'visuals/aircraft/a/model.json': file({ ...MODEL, licence: undefined }) }, /model\.glb" has no licence/],
  ['a model without its maker', { 'visuals/aircraft/a/model.json': file({ ...MODEL, credit: '' }) }, /has no origin/],
  ['a map we may not share', { 'visuals/map/m/map.json': file({ kind: 'map', credit: 'Somebody', licence: 'MIT', use: 'unconfirmed' }) }, /only a map of open use/],
  ['a fixture nobody listed', { 'tests/fixtures/new.ts': file('x') }, /new\.ts: no origin/],
  ['a fixture in a package', { 'packages/x/test/fixtures/a.ts': file('x') }, /packages\/x\/test\/fixtures\/a\.ts: no origin/],
  ['a fixture that is not invented', { 'tests/fixtures/new.json': file({}), 'tests/fixtures/licences.json': listed({ path: 'new.json', origin: 'Saved from the feed', licence: 'MIT' }) }, /new\.json: a fixture is invented/],
  ['a file that is gone', { 'tests/fixtures/licences.json': listed({ path: 'old.json', origin: 'Invented', licence: 'MIT' }) }, /"old\.json" is listed and does not exist/],
  ['a whole folder at once', { 'tests/fixtures/new.ts': file('x'), 'tests/fixtures/licences.json': listed({ path: '*', origin: 'Invented', licence: 'MIT' }) }, /new\.ts: no origin/],
  ['a file of another folder', { 'tests/fixtures/licences.json': listed({ path: '../../README.md', origin: 'Invented', licence: 'MIT' }) }, /is not the path of a file under it/],
  ...['', 'unknown', 'CC-BY-NC-4.0', 'CC-BY-ND-4.0', 'proprietary', 'personal'].map((licence): [string, Record<string, Buffer>, RegExp] => [`the licence "${licence}"`, { 'tests/fixtures/new.json': file({}), 'tests/fixtures/licences.json': listed({ path: 'new.json', origin: 'Invented', licence }) }, /has no licence that lets us/]),
  ['a manifest that cannot be read', { 'tests/fixtures/licences.json': file('[') }, /licences\.json is not a list/],
  ['a saved reply', { 'sources/x/saved.json': file({ ac: [{ hex: 'b00001', lat: 1, lon: 2 }] }), 'sources/x/licences.json': file([{ path: 'saved.json', origin: 'A provider', licence: 'ODbL-1.0' }]) }, /saved\.json: looks like recorded/],
  ['recorded frames', { 'docs/day.txt': file('{"t":1}\n{"t":2,"aircraft":[{"aircraftId":"icao:b00001","position":{"lat":1}}]}'), 'docs/licences.json': file([{ path: 'day.txt', origin: 'Our receiver', licence: 'MIT' }]) }, /day\.txt: looks like recorded/],
]
acceptance('PUB-2', 'the check finds each slip, and none in a repository without', { samples: SLIPS.length + 6 }, (check) => {
  const of = (change: Record<string, Buffer>, old?: Map<string, string>): string[] => problemsOf(new Map(Object.entries({ ...good(), ...change })), old).problems
  assert.deepEqual(of({}), []); check.sample()
  for (const [what, change, found] of SLIPS) { const problems = of(change); assert.ok(problems.some((problem) => found.test(problem)), `${what}: ${JSON.stringify(problems)}`); check.sample() }

  const oldApp = (path: string, content: Buffer) => new Map(marks(path, content).map((mark) => [mark, path]))
  const page = 'export const rule = (a) => {\n  return a > 1000\n}\n// and so on', path = 'packages/x/src/rule.ts', says = (origin: string) => ({ 'packages/x/src/licences.json': file([{ path: 'rule.ts', origin, licence: 'MIT' }]) })
  for (const [what, change, old] of [
    ['a copied file', { [path]: file(page) }, oldApp('js/rule.js', file(page))], ['one with other spaces', { [path]: file(page.replaceAll('\n', '\r\n').replaceAll('  ', '\t')) }, oldApp('js/rule.js', file(page))],
    ['a model with a new description', {}, oldApp('models/a.glb', glb('old', SHAPE))], ['one that is listed with another origin', { [path]: file(page), ...says('Written for this project') }, oldApp('js/rule.js', file(page))],
  ] as [string, Record<string, Buffer>, Map<string, string>][]) { assert.ok(of(change, old).some((problem) => problem.includes('the old app has it too')), what); check.sample() }
  assert.deepEqual(of({ [path]: file(page), ...says('Copied from the old app') }, oldApp('js/rule.js', file(page))), [], 'listed as what it is'); check.sample()
})
