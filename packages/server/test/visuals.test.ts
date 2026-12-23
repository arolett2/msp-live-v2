import assert from 'node:assert/strict'
import { chmodSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { chooseMap, findVisuals, StartupError, visualsVersion } from '@msp-live/server'
import type { VisualsDir } from '@msp-live/server'
import { repositoryRoot, temporaryFolder } from '../../../tests/harness/folders.ts'
import { makeGlb, TRIANGLE } from './make-glb.ts'

const GLB = makeGlb({ points: TRIANGLE })
const withTriangles = (n: number): Buffer => makeGlb({ points: TRIANGLE, indices: Array.from({ length: n * 3 }, (_, i) => i % 3) })
function put(dir: string, path: string, content: string | Uint8Array | object): string {
  const file = join(dir, path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, typeof content === 'string' || content instanceof Uint8Array ? content : JSON.stringify(content))
  return file
}
const model = (dir: string, id: string, more: object = {}, glb: Uint8Array = GLB): void => {
  put(dir, `aircraft/${id}/model.json`, { modelVersion: 1, kind: 'aircraft', id, name: id, file: 'model.glb', draws: [{ type: 'A321', fit: 'exact' }], credit: 'x', licence: 'MIT', ...more })
  put(dir, `aircraft/${id}/model.glb`, glb)
}
const map = (dir: string, id: string, more: object = {}): string =>
  put(dir, `map/${id}/map.json`, { mapVersion: 1, kind: 'map', id, name: id, tiles: [], drawnSurface: 'always', credit: 'x', licence: 'MIT', use: 'open', ...more })
const publicOnly = (dir: string): VisualsDir[] => [{ dir, origin: 'public' }]

test('the best match first: private, then priority, then folder name', () => {
  const ours = temporaryFolder('visuals'), theirs = temporaryFolder('visuals')
  model(ours, 'bundled', { priority: -100 }); model(ours, 'b'); model(ours, 'a'); model(ours, 'high', { priority: 5 }); model(theirs, 'z'); model(theirs, 'last', { priority: -1 })
  map(ours, 'one', { priority: -100 }); map(ours, 'two'); map(theirs, 'own'); map(theirs, 'one')
  const found = findVisuals([{ dir: ours, origin: 'public' }, { dir: theirs, origin: 'private' }, { dir: join(ours, 'not-there'), origin: 'private' }])
  assert.deepEqual(found.models.map((m) => `${m.origin} ${m.id}`), ['private z', 'private last', 'public high', 'public a', 'public b', 'public bundled'])
  assert.deepEqual(found.maps.map((m) => `${m.origin} ${m.id}`), ['private one', 'private own', 'public two', 'public one'])
  assert.deepEqual([found.problems, found.models[0]!.triangles], [[], 1])
  assert.equal(chooseMap(found, 'one').origin, 'private')
})

test('each bad item is named and passed over, and the rest is used', () => {
  const dir = temporaryFolder('visuals')
  model(dir, 'good')
  put(dir, 'aircraft/README.md', 'not a folder'); put(dir, 'aircraft/.hidden/x', '')
  put(dir, 'aircraft/no-json/model.glb', GLB)
  put(dir, 'aircraft/broken-json/model.json', '{ "modelVersion": 1, ')
  model(dir, 'null-json'); put(dir, 'aircraft/null-json/model.json', 'null')
  model(dir, 'no-licence', { licence: undefined })
  model(dir, 'no-file', { file: 'gone.glb' })
  model(dir, 'corrupt', {}, GLB.subarray(0, 60))
  model(dir, 'copied', { id: 'good' })
  model(dir, 'heavy', {}, withTriangles(100_001)); model(dir, 'heaviest-allowed', {}, withTriangles(100_000))
  model(dir, 'big', {}, new Uint8Array(10 * 1024 * 1024 + 1))
  map(dir, 'closed', { use: 'personal-noncommercial' })
  put(dir, 'cloud/fluffy/cloud.json', {})
  const { models, maps, problems } = findVisuals(publicOnly(dir))
  assert.deepEqual([models.map((m) => m.id), maps], [['good', 'heaviest-allowed'], []])
  const said = Object.fromEntries(problems.map((p) => [`${p.kind}/${p.id}`, p.message]))
  assert.ok(problems.every((p) => p.severity === 'error' && !p.message.includes(dir)))
  for (const [item, pattern] of Object.entries({
    'aircraft/no-json': /no model\.json/, 'aircraft/broken-json': /model\.json is not valid JSON/, 'aircraft/null-json': /model\.json must be an object/, 'aircraft/no-licence': /"licence" in model\.json is missing/,
    'aircraft/no-file': /no file "gone\.glb"/, 'aircraft/corrupt': /model\.glb cannot be used: the file is damaged/, 'aircraft/copied': /"good".*"copied"/, 'aircraft/heavy': /100,001 triangles\. The most is 100,000/,
    'aircraft/big': /10\.0 MB\. The most is 10 MB/, 'map/closed': /"use" in map\.json must be "open"/, 'cloud/fluffy': /"cloud" is not a kind of visual.*aircraft and map/,
  })) { assert.match(said[item] ?? '', pattern, item); delete said[item] }
  assert.deepEqual(said, {})
})

test('a private item without a licence is used, with a warning', () => {
  const dir = temporaryFolder('visuals')
  model(dir, 'mine', { licence: undefined })
  const { models, problems } = findVisuals([{ dir, origin: 'private' }])
  assert.deepEqual([models.length, problems.map((p) => p.severity)], [1, ['warning']])
  assert.match(models[0]!.baseUrl, /^\/visuals\/private\/aircraft\/mine\/[0-9a-f]{16}\/$/)
})

test('a "farFile" that cannot do its work is left out', () => {
  const dir = temporaryFolder('visuals')
  for (const id of ['fine', 'gone', 'heavy', 'corrupt']) model(dir, id, { farFile: 'far.glb' }, withTriangles(2))
  put(dir, 'aircraft/fine/far.glb', withTriangles(10_000)); put(dir, 'aircraft/heavy/far.glb', withTriangles(10_001)); put(dir, 'aircraft/corrupt/far.glb', 'nonsense')
  const { models, problems } = findVisuals(publicOnly(dir))
  assert.deepEqual(models.map((m) => [m.id, m.farFile, m.triangles]), [['corrupt', undefined, 2], ['fine', 'far.glb', 2], ['gone', undefined, 2], ['heavy', undefined, 2]])
  assert.deepEqual(problems.map((p) => [p.id, p.severity, /without its "farFile"/.test(p.message)]), ['corrupt', 'gone', 'heavy'].map((id) => [id, 'warning', true]))
})

test('file() gives what is in the folder of a usable model, and nothing else', () => {
  const root = temporaryFolder('visuals'), dir = join(root, 'visuals'), at = join(dir, 'aircraft/plane')
  model(dir, 'plane'); model(dir, 'refused', { licence: undefined })
  put(root, 'secret.txt', 'secret'); put(dir, 'aircraft/plane-too/secret.txt', 'secret'); put(dir, 'aircraft/plane/skins/red.png', 'red'); put(dir, 'aircraft/plane/.DS_Store', '')
  symlinkSync(join(root, 'secret.txt'), join(at, 'link.glb')); symlinkSync('../plane-too/secret.txt', join(at, 'beside.txt')); symlinkSync(root, join(at, 'up')); symlinkSync(join(root, 'nowhere'), join(at, 'dead.txt')); symlinkSync('model.glb', join(at, 'same.glb'))
  const found = findVisuals(publicOnly(dir)), { baseUrl } = found.models[0]!, read = (path: string): string | undefined => { const file = found.file(path); return file && readFileSync(file, 'latin1') }
  for (const name of ['model.glb', 'same.glb']) assert.equal(read(baseUrl + name), GLB.toString('latin1'))
  assert.equal(read(`${baseUrl}skins/red.png`), 'red')
  for (const path of ['link.glb', 'beside.txt', 'up/secret.txt', 'dead.txt', '.DS_Store', '', '.', 'skins', 'skins/', '../plane-too/secret.txt', './model.glb', 'model.glb/', 'Model.glb', 'model.glb\0']) assert.equal(found.file(baseUrl + path), undefined, path)
  for (const path of [baseUrl.replace(/[0-9a-f]{16}/, '0'.repeat(16)) + 'model.glb', '/visuals/public/aircraft/refused/model.glb', baseUrl.replace('public', 'private') + 'model.glb', join(at, 'model.glb'), 'constructor']) assert.equal(found.file(path), undefined, path)
})

test('the address follows names and contents, the version sizes and times', () => {
  const dir = temporaryFolder('visuals'), dirs = publicOnly(dir), glb = join(dir, 'aircraft/plane/model.glb')
  model(dir, 'plane'); model(dir, 'other'); const mapFile = map(dir, 'm')
  let last = findVisuals(dirs)
  const url = (found: typeof last, id: string): string => found.models.find((m) => m.id === id)!.baseUrl
  // Does something, then says whether the address of the plane and the version are new.
  const after = (change: () => void): [boolean, boolean] => {
    change()
    const next = findVisuals(dirs), result: [boolean, boolean] = [url(next, 'plane') !== url(last, 'plane'), next.version !== last.version]
    assert.equal(url(next, 'other'), url(last, 'other'))
    assert.equal(visualsVersion(dirs), next.version)
    last = next
    return result
  }
  assert.deepEqual(after(() => {}), [false, false])
  assert.deepEqual(after(() => utimesSync(glb, 1000, 1000)), [false, true])
  assert.deepEqual(after(() => { writeFileSync(glb, makeGlb({ points: [[0, 0, 0], [2, 0, 0], [0, 1, 1]] })); utimesSync(glb, 2000, 2000) }), [true, true])
  assert.deepEqual(after(() => put(dir, 'aircraft/plane/note.txt', 'n')), [true, true])
  assert.deepEqual(after(() => renameSync(join(dir, 'aircraft/plane/note.txt'), join(dir, 'aircraft/plane/note2.txt'))), [true, true])
  assert.deepEqual(after(() => utimesSync(mapFile, 1000, 1000)), [false, true])
  assert.deepEqual(after(() => mkdirSync(join(dir, 'aircraft/empty'))), [false, true], 'a new folder has a problem to tell')
  assert.deepEqual(after(() => put(dir, 'aircraft/plane/.DS_Store', 'x')), [false, false])
  assert.deepEqual(after(() => rmSync(join(dir, 'map'), { recursive: true })), [false, true])
  // The same files in another place have the same address.
  const copy = temporaryFolder('visuals')
  cpSync(dir, copy, { recursive: true })
  assert.equal(url(findVisuals(publicOnly(copy)), 'plane'), url(last, 'plane'))
})

test('a file or folder that may not be read is a problem of that item', () => {
  const dir = temporaryFolder('visuals')
  model(dir, 'good'); model(dir, 'locked-file'); model(dir, 'locked-folder')
  const file = join(dir, 'aircraft/locked-file/model.glb'), folder = join(dir, 'aircraft/locked-folder')
  chmodSync(file, 0); chmodSync(folder, 0)
  try {
    const { models, problems } = findVisuals(publicOnly(dir))
    assert.deepEqual(models.map((m) => m.id), ['good'])
    assert.deepEqual(problems.map((p) => [p.id, /EACCES/.test(p.message), p.message.includes(dir)]), [['locked-file', true, false], ['locked-folder', true, false]])
  } finally { chmodSync(file, 0o644); chmodSync(folder, 0o755) }
})

test('an unknown map stops the start, says what there is, and why one cannot be used', () => {
  const dir = temporaryFolder('visuals')
  map(dir, 'one'); map(dir, 'two'); map(dir, 'bad', { mapVersion: 2 })
  const message = (id: string, from = publicOnly(dir)): string => { try { chooseMap(findVisuals(from), id) } catch (error) { assert.ok(error instanceof StartupError); return error.message } return assert.fail('it was found') }
  assert.equal(message('nope'), 'There is no map "nope". There are: one, two.')
  assert.equal(message('bad'), 'The map "bad" cannot be used: "mapVersion" in map.json must be 1. There are: one, two.')
  assert.equal(message('one', []), 'There is no map "one". There are: none.')
  assert.equal(chooseMap(findVisuals(publicOnly(dir)), 'two').id, 'two')
})

test('the folders of this repository have no problems', () => {
  const { maps, problems } = findVisuals(publicOnly(join(repositoryRoot, 'visuals')))
  assert.ok(maps.length >= 2)
  assert.deepEqual(problems, [])
})
