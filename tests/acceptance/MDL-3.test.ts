// The 34 bundled models: size, wheels, lights, gear and moving parts, measured in the .glb itself with a reader of the
// tests' own. Sizes and which type has which model are the old app's catalog (js/types.js, commit d10f0ca). The rows on
// what the page draws (P-C06, P-C09) are proved in MDL-3.browser.test.ts.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { createCatalog } from '@msp-live/engine/shared'
import type { AircraftModel, LonLat, Vec3 } from '@msp-live/model'
import { findVisuals, loadPack, readGlb } from '@msp-live/server'
import { chooseModels } from '@msp-live/viewer'
import type { ModelNeed } from '@msp-live/viewer'
import { acceptance, repositoryRoot, temporaryFolder } from '../harness/index.ts'
import { bundledModels } from '../fixtures/flying.ts'
import { boxOf, openGlb, toAircraft } from '../fixtures/glb.ts'

// Length and span in metres of the 23 types with a model of their own.
const OWN: Record<string, [length: number, span: number]> = {
  A319: [33.8, 35.8], A320: [37.6, 35.8], A321: [44.5, 35.8], A20N: [37.6, 35.8], A21N: [44.5, 35.8], B737: [33.6, 35.8], B738: [39.5, 35.8], B739: [42.1, 35.8],
  B38M: [39.5, 35.9], B39M: [42.2, 35.9], BCS1: [35, 35.1], BCS3: [38.7, 35.1], CRJ7: [32.5, 23.2], CRJ9: [36.2, 24.9], E75S: [31.7, 26], E75L: [31.7, 28.7],
  B752: [47.3, 38], B753: [54.4, 38], A332: [58.8, 60.3], A333: [63.7, 60.3], A338: [58.8, 64], A339: [63.7, 64], B744: [70.7, 64.4],
}
// Types drawn with the model of a close relative, stretched to their own size.
const RELATIVE: Record<string, string> = {
  A318: 'A319', A19N: 'A20N', B734: 'B737', B37M: 'B38M', B3XM: 'B39M', CRJ1: 'CRJ7', CRJ2: 'CRJ7', CRJX: 'CRJ9', E170: 'E75S', E190: 'E75L', E195: 'E75L', E290: 'E75L', E295: 'E75L', B748: 'B744',
}
const GENERIC = ['narrowbody', 'widebody', 'widebody3', 'widebody4', 'regional', 'bizjet', 'turboprop', 'light', 'heli', 'vehicle', 'emergency']
const FIXED_GEAR = ['light', 'heli', 'vehicle', 'emergency'] // scripts/build-models.mjs, gearFixed

const folderOf = (id: string) => join(repositoryRoot, 'visuals/aircraft', id)
const fileOf = (model: AircraftModel) => readFileSync(join(folderOf(model.id), model.file))
const genericOf = (model: AircraftModel) => model.draws.find((d) => d.type.startsWith('generic:'))?.type.slice('generic:'.length)

acceptance('MDL-3', '23 models of one type each and 11 generic shapes, all usable', { samples: 34 + 14 }, (check) => {
  const models = bundledModels()
  assert.equal(models.length, 34)
  const exact = new Map<string, string>(), scaled = new Map<string, string>()
  for (const model of models) {
    assert.equal(existsSync(folderOf(model.id)), true, `${model.id} is the name of its folder`)
    for (const use of model.draws) {
      const map = use.fit === 'exact' ? exact : scaled
      assert.ok(!exact.has(use.type) && !scaled.has(use.type), `${use.type} has one bundled model`)
      assert.equal(use.airline, undefined, `${model.id} is for every airline`)
      map.set(use.type, model.id)
    }
    check.sample()
  }
  assert.deepEqual([...exact.keys()].sort(), Object.keys(OWN).sort(), 'types with a model of their own')
  assert.equal(new Set(exact.values()).size, 23, 'each its own model')
  assert.deepEqual([...scaled.keys()].filter((t) => t.startsWith('generic:')).sort(), GENERIC.map((g) => `generic:${g}`).sort(), 'the generic shapes')
  assert.deepEqual([...scaled.keys()].filter((t) => !t.startsWith('generic:')).sort(), Object.keys(RELATIVE).sort(), 'types drawn with a relative')
  for (const [type, relative] of Object.entries(RELATIVE)) { assert.equal(scaled.get(type), exact.get(relative), `${type} is drawn as a stretched ${relative}`); check.sample() }

  const found = findVisuals([{ dir: join(repositoryRoot, 'visuals'), origin: 'public' }])
  assert.deepEqual(found.problems.filter((p) => p.kind === 'aircraft'), [], 'the app finds nothing wrong with them')
  for (const model of models) assert.ok(found.models.some((m) => m.id === model.id), `the app finds ${model.id}`)
})

acceptance('MDL-3', 'each model is its true size and stands on its wheels', { samples: 34 }, (check) => {
  const catalog = createCatalog(), wrong: string[] = []
  // The wing tips count with their winglets, as a published span does. All wrong sizes are told at once.
  const within = (actual: number, expected: number, share: number, what: string) => {
    if (!(Math.abs(actual / expected - 1) <= share)) wrong.push(`${what}: ${actual.toFixed(2)}, expected ${expected} within ${share * 100}%`)
  }
  for (const model of bundledModels()) {
    const name = model.id, { pieces } = openGlb(fileOf(model)), points = pieces.flatMap((piece) => piece.corners.map((p) => toAircraft(model, p))), box = boxOf(points)
    const length = box.max[2] - box.min[2], span = box.max[0] - box.min[0], ground = box.min[1]
    assert.ok(model.sizeM, `${name} says its size`)
    within(length, model.sizeM.length, 0.02, `${name}: length in the file, against its model.json`)
    within(span, model.sizeM.span, 0.02, `${name}: span in the file, against its model.json`)
    for (const { type, fit } of model.draws) if (fit === 'exact') {
      const [lengthM, spanM] = OWN[type]!, known = catalog.info(type)
      assert.ok(Math.abs(known.lengthM! - lengthM) < 0.05 && Math.abs(known.spanM! - spanM) < 0.05, `the catalog's ${type} is ${lengthM} by ${spanM} m`)
      within(length, lengthM, 0.02, `${name}: length in the file, against a real ${type}`)
      within(span, spanM, 0.02, `${name}: span in the file, against a real ${type}`)
    }

    const wheels = model.wheels ?? [], mains = wheels.filter((w) => w.main), noses = wheels.filter((w) => !w.main)
    assert.ok(mains.length >= 2 && noses.length >= 1, `${name}: main wheels and a nose wheel`)
    assert.ok(mains.some((w) => w.at[0] > 0.5) && mains.some((w) => w.at[0] < -0.5), `${name}: main wheels on both sides`)
    assert.ok(Math.min(...noses.map((w) => w.at[2])) > Math.max(...mains.map((w) => w.at[2])), `${name}: the nose wheel is ahead of them`)
    const lowest = Math.min(...wheels.map((w) => w.at[1]))
    assert.ok(Math.abs(lowest - ground) <= 0.1, `${name}: its lowest wheel point is ${(lowest - ground).toFixed(3)} m from the lowest point of the model`)
    for (const { at, main } of wheels) {
      assert.ok(Math.abs(at[1] - ground) <= 0.1, `${name}: the wheel at ${at} is ${(at[1] - ground).toFixed(3)} m off its ground`)
      assert.ok(Math.abs(at[0]) < span / 2 && Math.abs(at[2]) < length / 2, `${name}: the wheel at ${at} is under the aircraft`)
      // A point stands for one leg or axle, so the rubber can be to either side of it.
      const rubber = points.some((p) => p[1] - ground <= 0.1 && Math.abs(p[0] - at[0]) < (main ? 0.6 : 1.3) && Math.abs(p[2] - at[2]) < 1.1)
      assert.ok(rubber, `${name}: something touches the ground at the wheel ${at}`)
    }
    // It faces forward: the top of the fin is behind the middle, as is the tail light.
    if (model.draws.every((d) => d.type !== 'generic:vehicle' && d.type !== 'generic:emergency')) assert.ok(points.reduce((a, b) => (b[1] > a[1] ? b : a))[2] < 0, `${name}: its highest point is at the back`)
    check.sample()
  }
  assert.deepEqual(wrong, [], 'sizes that are wrong')
})

acceptance('MDL-3', 'lights, status colour, gear and rotor are where they belong', { samples: 34 }, (check) => {
  for (const model of bundledModels()) {
    const name = model.id, generic = genericOf(model), { pieces, nodes, nodeAxes } = openGlb(fileOf(model))
    const inAircraft = (list: typeof pieces) => list.flatMap((piece) => piece.corners.map((p) => toAircraft(model, p)))
    const box = boxOf(inAircraft(pieces)), length = box.max[2] - box.min[2]

    const { leftWing, rightWing, tail, beacon, landing } = model.lights ?? {}
    assert.ok(leftWing && rightWing && tail && beacon && landing, `${name} has all five lights`)
    for (const [light, at] of Object.entries({ leftWing, rightWing, tail, beacon, landing }))
      for (const i of [0, 1, 2] as const) assert.ok(at[i] >= box.min[i] - 0.5 && at[i] <= box.max[i] + 0.5, `${name}: the ${light} light is on the aircraft, ${at}`)
    // Red is on the left, which is +x.
    assert.ok(leftWing[0] > 0 && Math.abs(leftWing[0] + rightWing[0]) < 0.05, `${name}: left light left, right light right`)
    if (generic !== 'heli') assert.ok(leftWing[0] >= 0.9 * box.max[0], `${name}: wing lights at the tips`)
    assert.ok(tail[2] < box.min[2] + 0.1 * length, `${name}: the tail light is at the back`)
    assert.ok(landing[2] > 0, `${name}: the landing light is in front`)

    const painted = inAircraft(pieces.filter((piece) => piece.material === (model.statusPart ?? 'status')))
    assert.ok(painted.length >= 3, `${name}: something shows the status colour`)
    if (generic !== 'vehicle' && generic !== 'emergency') assert.ok(boxOf(painted).max[2] < 0, `${name}: that is on the tail`)

    // With the gear part hidden no wheel is left: nothing reaches down to within 0.1 m of the ground.
    const gear = model.gearPart ?? 'gear'
    if (generic !== undefined && FIXED_GEAR.includes(generic)) assert.ok(!nodes.includes(gear), `${name}: its gear is fixed, so no part of it may be the one hidden in cruise`)
    else {
      assert.ok(nodes.includes(gear), `${name} has a part "${gear}"`)
      const rest = boxOf(inAircraft(pieces.filter((piece) => !piece.nodes.includes(gear)))), folded = boxOf(inAircraft(pieces.filter((piece) => piece.nodes.includes(gear))))
      assert.ok(rest.min[1] > box.min[1] + 0.1, `${name}: gear up, its lowest point is ${(rest.min[1] - box.min[1]).toFixed(2)} m above the ground`)
      assert.ok(rest.max[2] === box.max[2] && rest.min[2] === box.min[2] && rest.max[1] === box.max[1] && rest.max[0] === box.max[0], `${name}: only the gear goes, not the aircraft`)
      assert.ok(folded.max[1] < box.min[1] + 0.6 * (box.max[1] - box.min[1]), `${name}: the gear is underneath`)
    }

    for (const part of model.spinParts ?? []) {
      assert.ok(nodes.includes(part.node), `${name}: the turning part "${part.node}" is in the file`)
      assert.ok(part.turnsPerSecond > 0 && Math.hypot(...part.axis) > 0, `${name}: "${part.node}" turns`)
    }
    if (generic === 'heli') {
      const rotor = model.spinParts?.find((part) => {
        const blades = boxOf(inAircraft(pieces.filter((piece) => piece.nodes.includes(part.node))))
        return blades.max[0] - blades.min[0] > 8
      })
      assert.ok(rotor, 'the helicopter has a main rotor that turns')
      const axis: Vec3 = toAircraft({ ...model, metresPerUnit: 1 }, nodeAxes.get(rotor.node)!(rotor.axis))
      assert.ok(Math.abs(axis[1]) / Math.hypot(...axis) > 0.99, `it turns about the mast, not about ${axis}`)
      assert.equal(rotor.turnsPerSecond, 6.5) // js/models.js:135
    }
    check.sample()
  }
})

acceptance('MDL-3', 'the app\'s own reader measures the same', { samples: 34 }, (check) => {
  const found = findVisuals([{ dir: join(repositoryRoot, 'visuals'), origin: 'public' }]).models
  for (const model of bundledModels()) {
    const file = fileOf(model), facts = readGlb(file), { pieces, nodes, materials } = openGlb(file), box = boxOf(pieces.flatMap((p) => p.corners))
    const triangles = pieces.reduce((sum, piece) => sum + piece.corners.length / 3, 0)
    assert.equal(facts.triangles, triangles, `${model.id}: triangles`)
    assert.equal(found.find((m) => m.id === model.id)?.triangles, triangles, `${model.id}: triangles told to the page`)
    // What every aircraft may be drawn with: the model itself, or its light file. The detailed one is for close-ups.
    const light = model.farFile === undefined ? triangles : openGlb(readFileSync(join(folderOf(model.id), model.farFile))).pieces.reduce((sum, piece) => sum + piece.corners.length / 3, 0)
    assert.ok(light <= 10_000, `${model.id} is light enough for every aircraft: ${light} triangles`)
    assert.ok(triangles <= 40_000, `${model.id}, seen close up: ${triangles} triangles`)
    assert.equal(facts.bytes, file.byteLength)
    for (const i of [0, 1, 2] as const) assert.ok(Math.abs(facts.min[i] - box.min[i]) < 0.001 && Math.abs(facts.max[i] - box.max[i]) < 0.001, `${model.id}: its box, ${facts.min} to ${facts.max}`)
    const height = box.max[1] - box.min[1]
    assert.ok(facts.lowPoints.length > 0 && facts.lowPoints.every((p) => p[1] <= box.min[1] + 0.0501 * height), `${model.id}: its low points are low`)
    for (const name of nodes.filter(Boolean)) assert.ok(facts.nodes.includes(name), `${model.id}: part "${name}"`)
    for (const name of materials.filter(Boolean)) assert.ok(facts.materials.includes(name), `${model.id}: material "${name}"`)
    check.sample()
  }
})

// scripts/types.offline.mjs
acceptance('MDL-3', 'the catalog is complete, and every type gets a shape with the right engines', { samples: 180 }, (check) => {
  const catalog = createCatalog(), listed = new Map(catalog.families.flatMap((family) => family.types.map((type) => [type, family] as const)))
  assert.equal(catalog.families.length, 14)
  assert.equal(listed.size, catalog.types.size, 'every type is in one family')
  for (const [type, entry] of catalog.types) {
    assert.match(type, /^[A-Z0-9]{2,4}$/)
    assert.ok(entry.type === type && entry.name && listed.get(type)?.id === entry.family && listed.get(type)?.name, `${type}: name and family`)
    assert.ok(GENERIC.includes(entry.generic), `${type}: ${entry.generic} is a generic shape`)
    assert.ok(Number.isInteger(entry.engines) && entry.engines >= 1 && entry.engines <= 4, `${type}: ${entry.engines} engines`)
    assert.ok(entry.lengthM > 5 && entry.lengthM < 90 && entry.spanM > 5 && entry.spanM < 90, `${type}: a plausible size`)
    check.sample()
  }
  const has = (types: string, engines: number, generic: string) => { for (const type of types.split(' ')) { const entry = catalog.types.get(type); assert.ok(entry?.engines === engines && entry.generic === generic, `${type}: ${engines} engines, drawn as a ${generic}`) } }
  has('B744 B748 A343 A346 A388 C17', 4, 'widebody4')
  has('MD11 DC10', 3, 'widebody3')
  has('MD82 MD88 B712 E145 CRJ9 CRJ7', 2, 'regional')
  has('BCS1 B739 A321 E75L B738 A319 A320 A20N A21N BCS3 B38M B39M E170 E75S B752 B753', 2, 'narrowbody')
  has('A333 A339 A359', 2, 'widebody'); has('DH8D', 2, 'turboprop'); has('C172 P28A SR22', 1, 'light'); has('EC35', 2, 'heli')
  for (const type of ['MD82', 'MD88', 'B712', 'E145', 'CRJ9']) assert.equal(catalog.types.get(type)!.layout, 'rear')
  const crj9 = catalog.info('crj9', 'A3')
  assert.ok(crj9.known && crj9.type === 'CRJ9' && crj9.name === 'Bombardier CRJ900' && crj9.familyName === 'Bombardier CRJ' && crj9.lengthM === 36.2 && crj9.spanM === 24.9, 'a known type in small letters')
  for (const [type, category, code, generic] of [
    [undefined, 'A3', '', 'narrowbody'], [undefined, undefined, '', 'narrowbody'], ['', 'A5', '', 'widebody'], ['ZZZZ', 'A1', 'ZZZZ', 'light'], ['zzzz', 'C1', 'ZZZZ', 'vehicle'], [undefined, 'C2', '', 'vehicle'],
    [undefined, 'A2', '', 'bizjet'], [undefined, 'A7', '', 'heli'], [undefined, 'B4', '', 'light'], [undefined, 'X9', '', 'narrowbody'],
  ] as const) {
    const info = catalog.info(type, category)
    assert.ok(!info.known && info.type === code && info.generic === generic && info.lengthM === undefined, `${type} in category ${category}: a ${info.generic}, expected ${generic}`)
    assert.equal(info.name, code || 'Unknown type')
  }

  const usable = findVisuals([{ dir: join(repositoryRoot, 'visuals'), origin: 'public' }]).models.map((m) => ({ ...m }))
  const drawnAs = (need: ModelNeed, models = usable) => {
    const first = chooseModels(models, need, catalog)[0]
    assert.ok(first, `there is a model for ${JSON.stringify(need)}`)
    return first
  }
  const ownType = (id: string) => usable.find((m) => m.id === id)!.draws.find((d) => d.fit === 'exact')?.type
  for (const type of Object.keys(OWN)) { const choice = drawnAs({ type, kind: 'jet' }); assert.ok(choice.step === 'exact' && ownType(choice.model.id) === type, `${type} is drawn with its own model`) }
  for (const [type, relative] of Object.entries(RELATIVE)) { const choice = drawnAs({ type, kind: 'jet' }); assert.ok(choice.step === 'scaled' && ownType(choice.model.id) === relative, `${type} is drawn as a ${relative}`) }
  const shapeOf = (need: ModelNeed, models = usable) => genericOf(drawnAs(need, models).model)
  const without = (type: string) => usable.filter((m) => ownType(m.id) !== type)
  assert.equal(shapeOf({ type: 'CRJ9', kind: 'jet' }, without('CRJ9')), 'regional', 'without its own model a CRJ9 is a regional jet')
  assert.equal(shapeOf({ type: 'B744', category: 'A5', kind: 'jet' }, without('B744')), 'widebody4', 'a 747 never has two engines')
  assert.equal(shapeOf({ type: 'EC35', category: 'A7', kind: 'heli' }), 'heli'); assert.equal(shapeOf({ category: 'A7', kind: 'heli' }), 'heli')
  assert.equal(shapeOf({ category: 'C1', kind: 'vehicle' }), 'emergency'); assert.equal(shapeOf({ category: 'A5', kind: 'jet' }), 'widebody')
  assert.equal(shapeOf({ category: 'A1', kind: 'light' }), 'light'); assert.equal(shapeOf({ kind: 'jet' }), 'narrowbody')
})

// ---------------------------------------------------------------- the two builders the owner runs

const run = promisify(execFile)
const COPIED = ['airports', 'packages', 'sources', 'spec', 'tools', 'visuals', 'package.json', 'tsconfig.json']
function copyOfRepository(name: string): string {
  const root = temporaryFolder(name)
  for (const entry of COPIED) assert.ok(existsSync(join(repositoryRoot, entry)), `the repository has ${entry}`)
  for (const entry of COPIED) cpSync(join(repositoryRoot, entry), join(root, entry), { recursive: true })
  return root
}
const filesIn = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort()

acceptance('MDL-3', 'the models and the airport can be made again', { samples: 34, timeoutMs: 180_000 }, async (check) => {
  const root = copyOfRepository('rebuild'), models = bundledModels()
  await check.row('P-J06', async () => {
    // Models: thrown away, made again, and the same to the byte.
    for (const { id } of models) rmSync(join(root, 'visuals/aircraft', id), { recursive: true })
    await run(process.execPath, ['tools/build-models/index.ts'], { cwd: root, timeout: 60_000 })
    for (const { id } of models) {
      const made = join(root, 'visuals/aircraft', id)
      assert.ok(existsSync(made), `${id} was made again`)
      assert.deepEqual(filesIn(made), filesIn(folderOf(id)), `${id}: the same files`)
      for (const file of filesIn(made)) assert.ok(readFileSync(join(made, file)).equals(readFileSync(join(folderOf(id), file))), `${id}/${file}: the same bytes`)
      check.sample()
    }

    // Airport: OpenStreetMap answers with MSP as the pack has it, less one gate, and with invented things added.
    const before = loadPack(join(root, 'airports/kmsp')), { runways, taxiways, gates, terminals } = before.geometry, [lon, lat] = gates[0]!.at
    let id = 1
    const elements: object[] = [], node = ([x, y]: LonLat, tags?: object) => { elements.push({ type: 'node', id, lon: x, lat: y, ...(tags ? { tags } : {}) }); return id++ }
    const way = (coords: LonLat[], tags: object) => { const nodes = coords.map((at) => node(at)); elements.push({ type: 'way', id: id++, nodes, tags }) }
    const newTaxiway: LonLat[] = [[lon, lat], [lon + 0.001, lat + 0.001], [lon + 0.002, lat + 0.001]], newHall: LonLat[] = [[lon, lat], [lon + 0.001, lat], [lon + 0.001, lat + 0.0005], [lon, lat]], newGate: LonLat = [lon + 0.0004, lat + 0.0003]
    for (const r of runways) way(r.coords, { aeroway: 'runway', ref: r.ref, width: String(r.widthM) })
    for (const t of taxiways) way(t.coords, { aeroway: 'taxiway', ...(t.ref ? { ref: t.ref } : {}) })
    for (const t of terminals) way(t.coords, { aeroway: 'terminal', name: t.name })
    for (const g of gates.slice(1)) node(g.at, { aeroway: 'gate', ref: g.ref })
    way(newTaxiway, { aeroway: 'taxiway', ref: 'ZZ9' }); way(newHall, { aeroway: 'terminal', name: 'Invented Hall' }); node(newGate, { aeroway: 'gate', ref: 'ZZ99' })
    way(newHall, { building: 'hangar', name: 'Not A Terminal' }); node(newGate, { aeroway: 'gate' })
    mkdirSync(join(root, 'osm'))
    const reply = join(root, 'osm/reply.json'), asked = join(root, 'osm/asked.txt')
    writeFileSync(reply, JSON.stringify({ version: '0.6', elements }))
    await run(process.execPath, ['--import', pathToFileURL(join(repositoryRoot, 'tests/fixtures/osm-stub.ts')).href, 'tools/fetch-airport.ts'], { cwd: root, timeout: 90_000, env: { ...process.env, OSM_REPLY: reply, OSM_ASKED: asked } })
    const hosts = readFileSync(asked, 'utf8').trim().split('\n').map((url) => new URL(url))
    assert.ok(hosts.length > 0 && hosts.every((url) => url.protocol === 'https:' && /(^|\.)(openstreetmap\.org|overpass-api\.de)$/.test(url.hostname)), `only OpenStreetMap is asked: ${hosts.map((u) => u.hostname)}`)
    const after = loadPack(join(root, 'airports/kmsp')), same = (a: LonLat, b: LonLat) => Math.abs(a[0] - b[0]) < 2e-6 && Math.abs(a[1] - b[1]) < 2e-6
    const taxiway = after.geometry.taxiways.find((t) => t.ref === 'ZZ9'), hall = after.geometry.terminals.find((t) => t.name === 'Invented Hall'), gate = after.geometry.gates.find((g) => g.ref === 'ZZ99')
    assert.ok(taxiway && taxiway.coords.length === 3 && taxiway.coords.every((at, i) => same(at, newTaxiway[i]!)), 'the new taxiway')
    assert.ok(hall && hall.coords.every((at, i) => same(at, newHall[i]!)), 'the new terminal')
    assert.ok(gate && same(gate.at, newGate), 'the new gate')
    assert.equal(after.geometry.gates.length, gates.length, 'the gate that went is gone, and one without a name is not a gate')
    assert.ok(!after.geometry.terminals.some((t) => t.name === 'Not A Terminal'), 'other buildings are left out')
    assert.deepEqual(after.geometry.runways.map((r) => [r.ref, r.widthM, r.coords.length]), runways.map((r) => [r.ref, r.widthM, r.coords.length]), 'the runways')
    assert.deepEqual({ ...after, geometry: 0, licences: 0, runwayEnds: 0 }, { ...before, geometry: 0, licences: 0, runwayEnds: 0 }, 'the rest of the pack is left alone')
    // Kept or worked out again from the same runways: either way the same ends.
    assert.equal(after.runwayEnds.length, before.runwayEnds.length)
    for (const end of before.runwayEnds) {
      const now = after.runwayEnds.find((e) => e.name === end.name)
      assert.ok(now && now.runway === end.runway && same(now.threshold, end.threshold) && Math.abs(now.trueBearingDeg - end.trueBearingDeg) < 0.05 && Math.abs(now.lengthM - end.lengthM) < 2, `runway end ${end.name}`)
    }
    assert.ok(after.licences.some((l) => /openstreetmap/i.test(`${l.origin} ${l.url ?? ''}`) && /ODbL/i.test(l.licence)), 'its origin and licence are kept')
    check.sample()
  })
})
