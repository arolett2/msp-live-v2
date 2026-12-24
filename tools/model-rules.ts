// What the tools say about an aircraft model: whether its file fits its model.json, and what a file seems to be when there
// is no model.json yet. Pure; everything comes from the size of the shape, its lowest points and the names of its parts.
import type { Catalog } from '@msp-live/engine/shared'
import type { AircraftModel, CatalogType, Vec3 } from '@msp-live/model'
import type { GlbFacts } from '@msp-live/server'
import { fromFile } from '@msp-live/viewer'

export interface ModelProblem { severity: 'error' | 'warning'; message: string }
type Axes = Required<Pick<AircraftModel, 'noseAxis' | 'metresPerUnit'>>
type Wheels = NonNullable<AircraftModel['wheels']>
/** All of model.json that can be told from the file. The rest is for the person who adds it. */
export interface Guess { model: Omit<AircraftModel, 'id' | 'name' | 'credit' | 'draws' | 'kind' | 'modelVersion' | 'file'>; said: string[] }

const UNITS: [metres: number, name: string][] = [[1, 'metres'], [0.01, 'centimetres'], [0.001, 'millimetres'], [0.3048, 'feet'], [0.0254, 'inches']]
const LONGEST_M = 90, SHORTEST_M = 3   // of anything that sends its position from an airport
const LIGHT_TRIANGLES = 10_000         // as in chooseModels
const round = (v: number, digits = 2): number => Number(v.toFixed(digits)) + 0 // no -0
const show = (v: number): string => round(v, 1).toLocaleString('en-US')

// ---------------------------------------------------------------- measuring

interface Box { min: Vec3; max: Vec3 }
/** The box round the shape, in metres, in the aircraft's own directions. */
function boxOf({ min, max }: GlbFacts, axes: Partial<Axes>): Box {
  const a = fromFile(axes, min), b = fromFile(axes, max), pick = (of: (...v: number[]) => number): Vec3 => [of(a[0], b[0]), of(a[1], b[1]), of(a[2], b[2])]
  return { min: pick(Math.min), max: pick(Math.max) }
}
const sizeOf = ({ min, max }: Box): { length: number; span: number } => ({ length: max[2] - min[2], span: max[0] - min[0] })

/** Lowest points that lie close together make a wheel, or two wheels side by side. */
function footprints(facts: GlbFacts, axes: Partial<Axes>, lengthM: number): Vec3[] {
  const CELL_M = 0.75, cells = new Map<string, { x: number; z: number; points: Vec3[] }>()
  for (const point of facts.lowPoints) {
    const at = fromFile(axes, point), x = Math.floor(at[0] / CELL_M), z = Math.floor(at[2] / CELL_M), key = `${x},${z}`
    const cell = cells.get(key) ?? { x, z, points: [] }
    cell.points.push(at)
    cells.set(key, cell)
  }
  const feet: Vec3[] = []
  while (cells.size > 0) {
    const [first] = cells.values(), open = [first!]
    cells.delete(`${first!.x},${first!.z}`)
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const { x, z, points } of open) {   // it grows while it is walked through
      for (const p of points) for (const k of [0, 1, 2] as const) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]) }
      for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) {
        const key = `${x + dx},${z + dz}`, next = cells.get(key)
        if (next) { cells.delete(key); open.push(next) }
      }
    }
    // A longer one is a belly, a float or a skid.
    if (Math.max(max[0] - min[0], max[2] - min[2]) <= 0.12 * lengthM) feet.push([(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2])
  }
  return feet
}

/** The wheels, and which way the one that stands alone in the middle lies: that is the nose wheel. */
function wheelsOf(facts: GlbFacts, axes: Partial<Axes>): { wheels: Wheels; nose: 1 | -1 } | undefined {
  const { length } = sizeOf(boxOf(facts, axes)), feet = footprints(facts, axes, length), middle = 0.02 * length
  const pairs = feet.filter(([x, , z]) => Math.abs(x) > middle && feet.some((other) => Math.abs(other[0] + x) < middle && Math.abs(other[2] - z) < middle))
  if (pairs.length === 0) return undefined
  const mainZ = pairs.reduce((sum, [, , z]) => sum + z, 0) / pairs.length
  const [single] = feet.filter(([x, , z]) => Math.abs(x) <= middle && Math.abs(z - mainZ) > 0.15 * length).sort((a, b) => Math.abs(b[2] - mainZ) - Math.abs(a[2] - mainZ))
  if (!single) return undefined
  const under = feet.filter(([x]) => Math.abs(x) <= middle)
  const wheels = [...pairs, ...under].map((at) => ({ at: at.map((v) => round(v)) as Vec3, main: at !== single }))
  return { wheels, nose: single[2] > mainZ ? 1 : -1 }
}

// The file's unit, from how long the aircraft must be. Undefined: no unit makes sense of it.
function unitOf(length: number, realM: number | undefined): typeof UNITS[number] | undefined {
  if (realM === undefined) return UNITS.find(([metres]) => length * metres >= SHORTEST_M && length * metres <= LONGEST_M)
  return UNITS.find(([metres]) => Math.abs(length * metres / realM - 1) < 0.15)
}

// ---------------------------------------------------------------- a file without a model.json

export function guessModel(facts: GlbFacts, type: string, catalog: Catalog): Guess {
  const said: string[] = [], info = catalog.info(type), real = info.known && info.lengthM !== undefined && info.spanM !== undefined ? { length: info.lengthM, span: info.spanM } : undefined

  // Along which axis it lies: the one with a wheel alone in front of a pair, else the one whose length fits the real aircraft.
  const lying = (['+z', '+x'] as const).map((noseAxis) => {
    const { length, span } = sizeOf(boxOf(facts, { noseAxis })), unit = unitOf(length, real?.length)
    return { noseAxis, unit, length, wheels: wheelsOf(facts, { noseAxis, metresPerUnit: unit?.[0] ?? 1 }), off: real ? Math.abs(Math.log(length / span / (real.length / real.span))) : 0 }
  }) as [Lying, Lying]
  const [alongZ, alongX] = lying
  const best = Boolean(alongZ.wheels) !== Boolean(alongX.wheels) ? (alongZ.wheels ? alongZ : alongX) : alongX.off < alongZ.off - 0.05 ? alongX : alongZ
  const { unit = UNITS[0]!, length } = best, [metresPerUnit, unitName] = unit
  const noseAxis: Axes['noseAxis'] = best.wheels?.nose === -1 ? (best.noseAxis === '+z' ? '-z' : '-x') : best.noseAxis, axes: Axes = { noseAxis, metresPerUnit }

  if (metresPerUnit !== 1) said.push(`The file seems to be in ${unitName}: its length is ${show(length)}, which would be ${show(length)} metres. Written down as metresPerUnit ${metresPerUnit}.`)
  const box = boxOf(facts, axes), size = sizeOf(box), sizeM = { length: round(size.length), span: round(size.span) }
  said.push(`Measured: ${show(size.length)} m long, ${show(size.span)} m from wing tip to wing tip, ${facts.triangles.toLocaleString('en-US')} triangles.`)
  said.push(best.wheels ? `The nose points to ${noseAxis}: the wheel that stands alone is there.`
    : `Which way the nose points cannot be told, because no nose wheel was found. ${noseAxis} is assumed. If it flies backwards, change noseAxis.`)

  const found = wheelsOf(facts, axes), parts: Guess['model'] = {}
  if (found) said.push(`Wheels found: ${found.wheels.filter((w) => w.main).length} main and ${found.wheels.filter((w) => !w.main).length} nose.`)
  said.push('The places of the lights are only a guess from its size. Look at them on the models page, and correct "lights" where they are off.')
  if (!facts.nodes.includes('gear')) {
    const gear = facts.nodes.find((name) => /gear/i.test(name))
    if (gear !== undefined) { parts.gearPart = gear; said.push(`The part "${gear}" is taken for the wheels and their legs, and hidden in cruise.`) }
  }
  if (!info.known && !type.startsWith('generic:')) {
    parts.catalog = newType(type, sizeM)
    said.push(`${type} is a type this app does not know. "catalog" describes it as a ${parts.catalog.generic} with ${parts.catalog.engines} engines: correct its name, shape and engines there.`)
  }
  return {
    model: {
      ...(noseAxis === '+z' ? {} : { noseAxis }), ...(metresPerUnit === 1 ? {} : { metresPerUnit }), sizeM, ...(found ? { wheels: found.wheels } : {}), lights: lightsOf(box), ...parts,
    }, said,
  }
}

// Where an airliner has them, as shares of its span, height and length: the averages of the bundled ones.
function lightsOf(box: Box): NonNullable<AircraftModel['lights']> {
  const { min, max } = box, at = (span: number, up: number, forward: number): Vec3 =>
    [round(span * (max[0] - min[0])), round(min[1] + up * (max[1] - min[1])), round((min[2] + max[2]) / 2 + forward * (max[2] - min[2]))]
  return { leftWing: at(0.49, 0.33, -0.12), rightWing: at(-0.49, 0.33, -0.12), tail: at(0, 0.42, -0.5), beacon: at(0, 0.5, 0), landing: at(0, 0.1, 0.4) }
}

interface Lying { noseAxis: '+z' | '+x'; unit: typeof UNITS[number] | undefined; length: number; wheels: ReturnType<typeof wheelsOf>; off: number }

function newType(type: string, { length, span }: { length: number; span: number }): CatalogType {
  const generic = length < 14 ? 'light' : length < 33 ? 'regional' : length < 50 ? 'narrowbody' : 'widebody'
  return { type, name: type, family: type, generic, engines: generic === 'light' ? 1 : 2, layout: generic === 'light' ? 'nose' : 'wing', lengthM: length, spanM: span }
}

// ---------------------------------------------------------------- a file against its model.json

export function checkModelFile(model: AircraftModel, facts: GlbFacts, catalog: Catalog): ModelProblem[] {
  const problems: ModelProblem[] = [], warn = (message: string): void => { problems.push({ severity: 'warning', message }) }
  const { draws, sizeM, wheels, lights, statusPart = 'status', gearPart, spinParts = [] } = model
  const box = boxOf(facts, model), { length, span } = sizeOf(box)

  // Its size. What model.json says decides how it is drawn, so that must be true of the file.
  const exact = draws.find((use) => use.fit === 'exact' && catalog.info(use.type).lengthM !== undefined), info = exact && catalog.info(exact.type)
  const real = info?.lengthM !== undefined && info.spanM !== undefined ? { length: info.lengthM, span: info.spanM } : undefined
  const far = (a: number, b: number, share: number): boolean => Math.abs(a / b - 1) > share
  const wanted = sizeM ?? real
  if (!wanted) warn(`its size is not known. It is ${show(length)} m long and ${show(span)} m wide: write that down as sizeM`)
  else if (far(length, wanted.length, 0.05) || far(span, wanted.span, 0.05)) {
    const unit = unitOf(length, wanted.length)
    const why = unit ? ` It seems to be in ${unit[1]}: ${unit[0] === 1 ? 'take metresPerUnit away' : `metresPerUnit should be ${round((model.metresPerUnit ?? 1) * unit[0], 6)}`}.`
      : !far(length, wanted.span, 0.05) && !far(span, wanted.length, 0.05) ? ' It seems to lie across: change noseAxis.' : ''
    warn(`the file is ${show(length)} m long and ${show(span)} m wide, but ${sizeM ? 'sizeM says' : `a real ${exact!.type} is`} ${show(wanted.length)} by ${show(wanted.span)} m. It will be drawn at the wrong size.${why}`)
  } else if (sizeM && real && (far(sizeM.length, real.length, 0.1) || far(sizeM.span, real.span, 0.1))) {
    warn(`it is ${show(sizeM.length)} by ${show(sizeM.span)} m, and a real ${exact!.type} is ${show(real.length)} by ${show(real.span)} m. It will be stretched to that`)
  }

  // Which way it faces, and what it stands on.
  if (wheelsOf(facts, model)?.nose === -1) warn(`its nose seems to point the other way: the wheel that stands alone is at the back. Change noseAxis`)
  if (!wheels) {
    warn('no wheels are given, so it is taken to stand on its origin')
    if (Math.abs(box.min[1]) > 0.02 * length) warn(`its lowest point is ${show(Math.abs(box.min[1]))} m ${box.min[1] > 0 ? 'above' : 'below'} its origin: it will ${box.min[1] > 0 ? 'float over' : 'sink into'} the ground`)
  } else {
    const lowest = Math.min(...wheels.map(({ at }) => at[1]))
    if (Math.abs(lowest - box.min[1]) > 0.02 * length) warn(`its wheels are given at a height of ${show(lowest)} m, but its lowest point is at ${show(box.min[1])} m`)
    if (!wheels.some((w) => w.main)) warn('none of its wheels is a main wheel')
  }

  // Parts it names must be there.
  if (!lights) warn('no lights are given, so it shows none at night')
  if (!facts.materials.includes(statusPart)) warn(`no material is called "${statusPart}", so only its outline shows the status colour`)
  if (gearPart !== undefined && !facts.nodes.includes(gearPart)) warn(`no part is called "${gearPart}", so its wheels always show`)
  for (const { node } of spinParts) if (!facts.nodes.includes(node)) warn(`no part is called "${node}", so it does not turn`)

  for (const { type } of draws) if (!type.startsWith('generic:') && !catalog.info(type).known) warn(`the type ${type} is not known: describe it under "catalog"`)
  if (facts.triangles > LIGHT_TRIANGLES && model.farFile === undefined) {
    warn(`it has ${facts.triangles.toLocaleString('en-US')} triangles. Over ${LIGHT_TRIANGLES.toLocaleString('en-US')} it is drawn for the nearest few aircraft only, unless a simpler farFile is there`)
  }
  return problems
}
