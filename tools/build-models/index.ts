// Writes the 34 bundled aircraft models, or only those named: node tools/build-models/index.ts [a320 b738 ...]
// No downloads and no measured drawings: every shape comes from the numbers in shapes.ts. The same input gives the same
// bytes, in the repository that this script is in.
import { mkdirSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { createCatalog } from '@msp-live/engine/shared'
import type { AircraftModel, Vec3 } from '@msp-live/model'
import { toFile, writeGlb } from './glb.ts'
import type { Material, Part } from './glb.ts'
import type { Picture } from './picture.ts'
import { BUNDLED } from './shapes.ts'
import type { Bundled, Shape } from './shapes.ts'

const LIVERY: Material = { name: 'livery', metallic: 0.05, roughness: 0.55 }
const STATUS: Material = { ...LIVERY, name: 'status' }
const PROPELLER: Material = { name: 'propeller', metallic: 0, roughness: 0.9, alpha: 0.28 }

const catalog = createCatalog()
const rounded = (at: Vec3): Vec3 => toFile(at).map((v) => Math.round(v * 1000) / 1000) as Vec3

function describe(bundled: Bundled, shape: Shape): AircraftModel {
  const { leftWing, rightWing, tail, beacon, landing } = shape.lights
  return {
    modelVersion: 1, kind: 'aircraft', id: bundled.id, name: 'type' in bundled ? catalog.info(bundled.type).name : bundled.name, priority: -100, file: 'model.glb', ...(shape.far ? { farFile: 'far.glb' } : {}),
    draws: 'type' in bundled ? [{ type: bundled.type, fit: 'exact' }, ...(bundled.relatives ?? []).map((type) => ({ type, fit: 'scaled' as const }))] : [{ type: `generic:${bundled.generic}`, fit: 'scaled' }],
    sizeM: { length: shape.length, span: shape.span },
    wheels: shape.wheels.map(({ at, main }) => ({ at: rounded(at), main })),
    lights: { leftWing: rounded(leftWing), rightWing: rounded(rightWing), tail: rounded(tail), beacon: rounded(beacon), landing: rounded(landing) },
    ...(shape.rotor ? { spinParts: [{ node: 'rotor', axis: [0, 1, 0], turnsPerSecond: shape.rotor.turnsPerSecond }] } : {}),
    credit: 'Made for this project by tools/build-models', licence: 'MIT',
  }
}
// The simple file of a detailed model has the same picture at a quarter of the size, so both have the same colours.
const pictured = (picture: Picture): Material => ({ name: 'livery', metallic: 1, roughness: 1, pictures: { colour: picture.colourPng(), surface: picture.reduced(2).surfacePng() } })
type Drawn = Pick<Shape, 'body' | 'status' | 'gear' | 'propellers' | 'rotor' | 'finishes'>
function partsOf(shape: Drawn, livery = LIVERY): Part[] {
  const body: Part = { name: 'body', meshes: [{ mesh: shape.body, material: livery }, { mesh: shape.status, material: STATUS }] }
  if (shape.propellers) body.meshes.push({ mesh: shape.propellers, material: PROPELLER })
  body.meshes.push(...(shape.finishes ?? []))
  return [body, ...(shape.gear ? [{ name: 'gear', meshes: [{ mesh: shape.gear, material: livery }] }] : []),
    ...(shape.rotor ? [{ name: 'rotor', at: shape.rotor.at, meshes: [{ mesh: shape.rotor.mesh, material: LIVERY }] }] : [])]
}

const named = process.argv.slice(2)
if (named.length === 0) {              // all of them, shared by several threads: one alone needs about a minute
  const threads = Math.min(4, availableParallelism())
  for (let i = 0; i < threads; i++) new Worker(new URL(import.meta.url), { argv: BUNDLED.map(({ id }) => id).filter((_, k) => k % threads === i) })
}
for (const bundled of BUNDLED) {
  if (!named.includes(bundled.id)) continue
  const shape = bundled.build(), { far, picture } = shape, dir = fileURLToPath(new URL(`../../visuals/aircraft/${bundled.id}/`, import.meta.url))
  mkdirSync(dir, { recursive: true })
  const said = [['model.glb', shape, picture], ...(far ? [['far.glb', far, picture!.reduced(4)] as const] : [])] as [string, Drawn, Picture | undefined][]
  const sizes = said.map(([name, drawn, picture]) => {
    const parts = partsOf(drawn, picture && pictured(picture)), file = writeGlb(parts)
    writeFileSync(dir + name, file)
    return `${(file.length / 1024).toFixed(0)} KB, ${parts.flatMap(({ meshes }) => meshes).reduce((sum, { mesh }) => sum + mesh.indices.length / 3, 0)} triangles`
  })
  writeFileSync(`${dir}model.json`, `${JSON.stringify(describe(bundled, shape), null, 2)}\n`)
  console.log(`${bundled.id.padEnd(11)} ${sizes.join('; far: ')}`)
}
