// The two airport vehicles. No feed says what kind of truck it hears, only whether it is a service or an emergency
// vehicle, so there is one of each: a pickup with a beacon bar, and a fire truck. Neither is a copy of a real make.
import type { Vec3 } from '@msp-live/model'
import type { Material } from './glb.ts'
import { Panels } from './panels.ts'
import type { Finish, Look } from './panels.ts'
import { Mesh, lerp } from './parts.ts'
import type { Colour } from './parts.ts'
import type { Shape } from './shapes.ts'

const look = (finish: Finish, r: number, g: number, b: number, sunk?: number): Look => ({ finish, colour: [r, g, b], ...(sunk === undefined ? {} : { sunk }) })
const YELLOW = look('paint', 0.96, 0.72, 0.1), RED = look('paint', 0.68, 0.05, 0.05), CREAM = look('paint', 0.93, 0.93, 0.9), LIME = look('paint', 0.8, 0.92, 0.16), NAVY = look('paint', 0.07, 0.09, 0.14)
const PLASTIC = look('matt', 0.08, 0.08, 0.09), UNDER = look('matt', 0.045, 0.045, 0.05), TYRE = look('matt', 0.07, 0.07, 0.075), SEAM = look('matt', 0.12, 0.08, 0.05), LINER = look('matt', 0.16, 0.16, 0.17)
const STEEL = look('metal', 0.72, 0.74, 0.76), SLAT = look('metal', 0.56, 0.58, 0.6), DULL = look('metal', 0.42, 0.44, 0.46), RIM = look('metal', 0.66, 0.68, 0.7), HOLE = look('matt', 0.06, 0.06, 0.065)
const LAMP = look('gloss', 0.95, 0.96, 1), AMBER = look('gloss', 1, 0.5, 0.05), TAIL = look('gloss', 0.85, 0.04, 0.05), BLACK = look('gloss', 0.03, 0.03, 0.035)
const ORANGE = look('matt', 0.95, 0.32, 0.06), WHITE = look('matt', 0.92, 0.92, 0.9), LENS = look('status', 1, 1, 1)
/** Lighter towards the top, as if the sky were in it. */
const glass = (up: number): Look => look('gloss', lerp(0.035, 0.12, up), lerp(0.05, 0.17, up), lerp(0.065, 0.22, up), 0.014)

const MATERIALS: Record<Exclude<Finish, 'paint' | 'status'>, Material> = {
  gloss: { name: 'glass', metallic: 0, roughness: 0.12 }, metal: { name: 'metal', metallic: 0.45, roughness: 0.38 }, matt: { name: 'rubber', metallic: 0, roughness: 0.9 },
}
const SIDES = [1, -1] as const
const sorted = (all: number[]): number[] => [...new Set(all.map((v) => Math.round(v * 1e4) / 1e4))].sort((a, b) => b - a)
const within = (v: number, a: number, b: number): boolean => v > Math.min(a, b) && v < Math.max(a, b)
const steps = (from: number, to: number, n: number): number[] => Array.from({ length: n + 1 }, (_, i) => lerp(from, to, i / n))

// ---------------------------------------------------------------- wheels and what is under the body

interface Axle { y: number; r: number; arch: number }
const ARCH_STEPS = 10
/** Where to cut a side so that the arch over a wheel is round. */
const archCuts = ({ y, arch }: Axle): number[] => steps(0, Math.PI, ARCH_STEPS).map((a) => y + Math.cos(a) * arch)
/** The lower edge of a side: the sill, or the arch over a wheel. Arches start at the height of the hub. */
const lowerEdge = (y: number, sill: number, axles: Axle[]): number => axles.reduce((low, a) => Math.max(low, a.r + Math.sqrt(Math.max(0, a.arch ** 2 - (y - a.y) ** 2)) - (Math.abs(y - a.y) >= a.arch - 1e-3 ? a.r - sill : 0)), sill)

function wheel(m: Panels, side: number, x: number, { y, r }: Axle, width: number): void {
  const n = 24, w = width / 2, rim = r * 0.6
  const profile = [[-w, rim], [-w, 0.93 * r], [-0.7 * w, r], [0.7 * w, r], [w, 0.93 * r], [w, rim * 1.03], [w - 0.05, rim * 0.86], [w - 0.035, rim * 0.42], [w + 0.005, rim * 0.34]] as const
  // It starts at the bottom, so that it reaches the ground.
  const rings = profile.map(([out, radius]) => Array.from({ length: n }, (_, i): Vec3 => { const a = (i / n) * 2 * Math.PI - Math.PI / 2; return [side * (x + out), y + Math.cos(a) * radius, r + Math.sin(a) * radius] }))
  m.solid(rings, (band, i) => (band < 5 ? TYRE : band === 6 && i % 4 < 2 ? HOLE : RIM))
}
/** The dark inside of an arch, and a lip round its edge. */
function arch(m: Panels, side: number, axle: Axle, inner: number, outer: number): void {
  const { y, r, arch: radius } = axle, round = (x: number, k: number): Vec3[] => steps(0, Math.PI, ARCH_STEPS).map((a) => [side * x, y + Math.cos(a) * k, r + Math.sin(a) * k])
  const [a, b] = [round(inner, radius), round(outer - 0.01, radius)]
  m.sheet(a.map((p, i) => [p, b[i]!]), () => UNDER, [side * outer, y, r + 2 * radius])
  m.end(a, UNDER, [0, y, r])
  const lip = 0.045
  m.solid(steps(0, Math.PI, ARCH_STEPS).map((t) => ([[-0.02, -0.004], [0.022, -0.004], [0.022, lip * 0.6], [-0.02, lip]] as const)
    .map(([out, k]): Vec3 => [side * (outer + out), y + Math.cos(t) * (radius + k), r + Math.sin(t) * (radius + k)])), PLASTIC)
}

// ---------------------------------------------------------------- bodywork

/** Half a cross-section, from the sill up to the middle of the top; the other half is its mirror image. */
type Half = [x: number, z: number][]
const across = (y: number, half: Half): Vec3[] => [...half.map(([x, z]): Vec3 => [x, y, z]), ...half.slice(0, -1).reverse().map(([x, z]): Vec3 => [-x, y, z])]
/** Both sides and the top in one sheet. `lookOf` is told the middle of the cell along the vehicle, and its row in either
 * half. */
function hull(m: Panels, cuts: number[], halfAt: (y: number) => Half, lookOf: (y: number, row: number) => Look | undefined): Vec3[][] {
  const rings = cuts.map((y) => across(y, halfAt(y))), rows = rings[0]!.length - 1, centre: Vec3 = [0, (cuts[0]! + cuts.at(-1)!) / 2, 0]
  m.sheet(rings, (i, j) => lookOf((cuts[i]! + cuts[i + 1]!) / 2, Math.min(j, rows - 1 - j)), centre)
  return rings
}

interface Cabin {
  base: number; edge: number; crown: number // heights: the foot of the windows, their top, the roof
  front: [base: number, edge: number]; rear: [base: number, edge: number]; half: [base: number, edge: number]
  bulge: number                        // of the windscreen
  windows: [from: number, to: number][] // shares of the side, from the front
  doors: number[]
  sill: number; head: number           // where glass begins and ends, as shares of the height
  rearWindow: boolean
  paint: Look; roof: Look
}
/** The cabin above the body: a windscreen, side windows and a roof with soft edges. */
function cabin(m: Panels, c: Cabin): void {
  type Part = 'screen' | 'post' | 'window' | 'door' | 'side' | 'rear'
  const corner = 0.09, arc = steps(0, Math.PI / 2, 2), doors = c.doors.flatMap((at) => [at, at + 0.006])
  const cuts = [...new Set([0, 1, ...c.windows.flat(), ...doors])].sort((a, b) => a - b)
  const parts: Part[] = ['screen', 'screen', 'post', 'post', 'post',
    ...cuts.slice(1).map((to, i): Part => { const at = (to + cuts[i]!) / 2; return c.windows.some(([a, b]) => within(at, a, b)) ? 'window' : c.doors.some((d) => within(at, d, d + 0.006)) ? 'door' : 'side' }), 'post', 'post', 'post', 'rear']
  const around = (v: number, inset: number, z: number): Vec3[] => {
    const front = lerp(...c.front, v) - inset, rear = lerp(...c.rear, v) + inset, half = lerp(...c.half, v) - inset, flat = half - corner
    const right: [number, number][] = [
      ...[0, 0.55, 0.93].map((u): [number, number] => [u * flat, front + c.bulge * (1 - u * u)]),
      ...arc.map((a): [number, number] => [flat + Math.sin(a) * corner, front - corner + Math.cos(a) * corner]),
      ...cuts.slice(1).map((u): [number, number] => [half, lerp(front - corner, rear + corner, u)]),
      ...arc.slice(1).map((a): [number, number] => [flat + Math.cos(a) * corner, rear + corner - Math.sin(a) * corner]),
      [0.86 * flat, rear], [0, rear],
    ]
    return [...right, ...right.slice(0, -1).reverse().map(([x, y]): [number, number] => [-x, y])].map(([x, y]) => [x, y, z])
  }
  const levels = [0, c.sill, c.head, 1], glassFrom = 1, soft = c.crown - c.edge
  const rings = [...levels.map((v) => around(v, 0, lerp(c.base, c.edge, v))), ...steps(0, Math.PI / 2, 3).slice(1).map((a) => around(1, soft * (1 - Math.cos(a)), c.edge + soft * Math.sin(a)))]
  const columns = rings[0]!.map((_, i) => rings.map((ring) => ring[i]!)), centre: Vec3 = [0, (c.front[1] + c.rear[1]) / 2, c.base]
  m.sheet(columns, (i, j) => {
    const part = parts[Math.min(i, columns.length - 2 - i)]!
    if (part === 'door' && j < 3) return SEAM
    if (j === glassFrom && (part === 'screen' || part === 'window' || (part === 'rear' && c.rearWindow))) return glass(part === 'screen' ? 0.8 : 0.35)
    if (j === 0 && part === 'screen') return PLASTIC // the wipers' place
    return j >= 3 ? c.roof : c.paint
  }, centre)
  m.end(rings.at(-1)!.slice(0, -1), c.roof, centre)
}

/** A bumper that bends back at its ends. `at`: its front, or its back when `way` is -1. */
function bumper(m: Panels, at: number, way: 1 | -1, half: number, z: number, height: number, depth: number, l: Look): void {
  const v = height / 2
  m.solid([-1, -0.93, -0.72, 0, 0.72, 0.93, 1].map((u) => {
    const back = Math.abs(u) === 1 ? 0.2 : Math.abs(u) === 0.93 ? 0.09 : Math.abs(u) === 0.72 ? 0.025 : 0
    return ([[0, v - 0.04], [0.04, v], [depth, v], [depth, -v], [0.04, -v], [0, 0.04 - v]] as const).map(([d, h]): Vec3 => [u * half, at - way * (back + d), z + h])
  }), l)
}
function mirror(m: Panels, side: number, [x, y, z]: Vec3, height: number, out: number): void {
  for (const up of [-0.25, 0.25]) m.bar([side * (x - 0.03), y, z + up * height], [side * (x + out), y + 0.02, z + up * height], 0.014, PLASTIC, 6)
  m.block([side * (x + out), y + 0.02, z], [0.17, 0.09, height], PLASTIC, 0.025)
  m.block([side * (x + out), y - 0.028, z], [0.13, 0.008, height - 0.06], BLACK)
}
/** The lenses show the status colour. */
function lightBar(m: Panels, y: number, z: number, half: number, depth: number): void {
  m.block([0, y, z + 0.035], [half * 2, depth * 0.8, 0.03], PLASTIC)
  for (const side of SIDES) m.block([side * half * 0.6, y, z + 0.01], [0.06, depth * 0.5, 0.06], PLASTIC)
  const n = 4, each = (half * 2) / n
  for (let i = 0; i < n; i++) m.block([(i - (n - 1) / 2) * each, y, z + 0.11], [each - 0.025, depth, 0.12], LENS, 0.025)
}

/** The shape for the file. Its size is measured, with the mirrors, so that it is never stretched. */
function finished(m: Panels, wheels: Shape['wheels'], lightsAt: { wing: Vec3; tail: Vec3; beacon: Vec3; landing: Vec3 }): Shape {
  const meshes = m.meshes(), min = [Infinity, Infinity], max = [-Infinity, -Infinity]
  for (const { positions } of meshes.values()) for (let i = 0; i < positions.length; i += 3) for (const k of [0, 1] as const) { min[k] = Math.min(min[k]!, positions[i + k]!); max[k] = Math.max(max[k]!, positions[i + k]!) }
  const size = (k: 0 | 1): number => Math.round((max[k]! - min[k]!) * 100) / 100, { wing: [x, y, z], ...lights } = lightsAt
  return {
    length: size(1), span: size(0), body: meshes.get('paint')!, status: meshes.get('status')!, wheels, lights: { ...lights, leftWing: [-x, y, z], rightWing: [x, y, z] },
    finishes: (Object.keys(MATERIALS) as (keyof typeof MATERIALS)[]).map((finish) => ({ mesh: meshes.get(finish)!, material: MATERIALS[finish] })),
  }
}

// ---------------------------------------------------------------- the pickup

export function serviceVehicle(): Shape {
  const m = new Panels(), W = 1.0, SILL = 0.42, FRONT = 3.0, REAR = -3.02, GAP = -0.9, COWL = 1.24
  const front: Axle = { y: 2.08, r: 0.41, arch: 0.53 }, rear: Axle = { ...front, y: -1.87 }, axles = [front, rear]
  const BAND = [3, 4], CHECK = 0.21
  const topAt = (y: number): number => (y > 2.8 ? lerp(1.2, 1.09, ((y - 2.8) / (FRONT - 2.8)) ** 2) : lerp(1.25, 1.2, Math.max(0, (y - COWL) / (2.8 - COWL))))
  const widthAt = (y: number): number => W - (y > 2.6 ? 0.13 * ((y - 2.6) / (FRONT - 2.6)) ** 2 : 0)
  const side = (y: number, top: number): Half => {
    const low = lowerEdge(y, SILL, axles), w = widthAt(y)
    return [[w - 0.05, low], [w - 0.008, low + 0.03], [w, Math.max(0.6, low + 0.05)], [w, Math.max(0.7, low + 0.07)], [w, Math.max(0.82, low + 0.09)], [w, Math.max(0.94, low + 0.11)], [w - 0.03, top - 0.11], [w - 0.055, top - 0.035]]
  }
  const checks = (from: number, to: number): number[] => steps(Math.floor(from / CHECK), Math.ceil(to / CHECK), Math.floor(from / CHECK) - Math.ceil(to / CHECK)).map((k) => k * CHECK)
  const isCheck = (y: number, row: number): boolean => (Math.floor(y / CHECK + 100) + row) % 2 === 0
  const overWheel = (y: number): boolean => axles.some((a) => Math.abs(y - a.y) < a.arch + 0.06)
  const skin = (y: number, row: number): Look => (row === 0 ? PLASTIC : BAND.includes(row) && !overWheel(y) && y < 1.4 ? (isCheck(y, row) ? NAVY : CREAM) : YELLOW)

  // Bonnet and doors. Under the cabin there is no top.
  const seams = [1.1, 0.1, -0.79], isSeam = (y: number): boolean => seams.some((at) => within(y, at, at - 0.014))
  const nose = hull(m, sorted([FRONT, 2.98, 2.93, 2.84, 2.7, ...archCuts(front), COWL + 0.16, ...checks(1.4, GAP), GAP, ...seams.flatMap((at) => [at, at - 0.014])]), (y) => {
    const top = topAt(y), w = widthAt(y)
    return [...side(y, top), [w - 0.1, top], [w - 0.21, top + 0.012], [w * 0.5, top + 0.035], [0, top + 0.045]]
  }, (y, row) => (row >= 9 && y < COWL - 0.1 ? undefined : isSeam(y) && row > 0 && row < 8 ? SEAM : skin(y, row)))
  m.end(nose[0]!, YELLOW, [0, 0, 0.8]); m.end(nose.at(-1)!, YELLOW, [0, 0, 0.8])
  // The bed: its sides, then one sheet for the rails, the inside and the floor.
  const RAIL = 1.29, FLOOR = 0.84, BED = GAP - 0.03
  hull(m, sorted([BED, ...checks(BED, REAR), ...archCuts(rear), REAR]), (y) => [...side(y, RAIL).slice(0, 7), [0, 1]],
    (y, row) => (row >= 6 ? undefined : skin(y, row)))
  // It overlaps the sides a little: where two sheets are cut differently a gap of one pixel would show.
  hull(m, [BED, REAR], () => [[W - 0.031, RAIL - 0.12], [W - 0.05, RAIL - 0.02], [W - 0.07, RAIL], [W - 0.12, RAIL], [W - 0.14, RAIL - 0.03], [W - 0.14, FLOOR], [0, FLOOR]],
    (_, row) => (row < 2 ? YELLOW : row === 2 ? PLASTIC : LINER))
  m.block([0, GAP - 0.055, 1.07], [1.78, 0.05, 0.5], YELLOW)
  m.block([0, REAR + 0.03, 0.98], [1.62, 0.07, 0.68], YELLOW, 0.02)       // the tailgate, its pressed panel and its handle
  m.block([0, REAR - 0.008, 1.0], [1.3, 0.02, 0.36], YELLOW, 0.008)
  m.block([0, REAR - 0.015, 1.22], [0.24, 0.03, 0.06], PLASTIC)
  for (const s of SIDES) {
    m.block([s * 0.88, REAR + 0.02, 0.93], [0.197, 0.1, 0.68], YELLOW)      // the posts beside it, with the lamps
    m.block([s * 0.8, REAR + 0.04, 0.52], [0.37, 0.04, 0.2], PLASTIC)     // the ends of the hollow sides
    m.block([s * 0.91, BED - 0.01, 0.8], [0.13, 0.02, 0.74], PLASTIC)
    m.block([s * 0.895, REAR - 0.03, 1.06], [0.13, 0.05, 0.3], TAIL, 0.015)
    m.block([s * 0.895, REAR - 0.03, 0.85], [0.13, 0.05, 0.1], LAMP, 0.015)
    m.block([s * 0.73, rear.y, FLOOR + 0.07], [0.28, 1.12, 0.18], LINER)   // over the wheel
  }

  cabin(m, {
    base: 1.24, edge: 1.86, crown: 1.95, front: [COWL + 0.04, 0.5], rear: [GAP + 0.03, -0.76], half: [0.925, 0.79], bulge: 0.07,
    windows: [[0.05, 0.48], [0.56, 0.93]], doors: [0.515], sill: 0.13, head: 0.91, rearWindow: true, paint: YELLOW, roof: YELLOW,
  })
  lightBar(m, 0, 1.955, 0.6, 0.27)
  for (const s of SIDES) m.block([s * 0.65, 0, 2.065], [0.09, 0.27, 0.12], AMBER, 0.025)
  m.bar([0.55, -0.6, 1.94], [0.55, -0.72, 2.5], 0.008, PLASTIC, 5)        // aerials
  m.bar([-0.55, -0.6, 1.94], [-0.55, -0.66, 2.25], 0.008, PLASTIC, 5)

  // The front: grille, lamps, bumper.
  m.block([0, FRONT, 0.89], [1.22, 0.06, 0.31], BLACK, 0.02)
  for (const z of [0.8, 0.89, 0.98]) m.block([0, FRONT + 0.035, z], [1.16, 0.025, 0.028], STEEL)
  for (const s of SIDES) {
    m.block([s * 0.735, FRONT - 0.015, 0.92], [0.24, 0.09, 0.2], LAMP, 0.03)
    m.block([s * 0.735, FRONT - 0.015, 0.775], [0.24, 0.085, 0.07], AMBER, 0.02)
    m.block([s * 0.72, FRONT + 0.12, 0.55], [0.17, 0.03, 0.09], LAMP, 0.01)
    m.bar([s * 0.4, FRONT + 0.1, 0.62], [s * 0.4, FRONT + 0.13, 1.02], 0.022, PLASTIC, 6) // a push bar
  }
  m.bar([-0.62, FRONT + 0.13, 1.02], [0.62, FRONT + 0.13, 1.02], 0.022, PLASTIC, 6)
  bumper(m, FRONT + 0.12, 1, 0.99, 0.55, 0.24, 0.16, STEEL)
  bumper(m, REAR - 0.13, -1, 0.97, 0.55, 0.2, 0.16, STEEL)
  m.block([0, REAR - 0.05, 0.655], [1.2, 0.14, 0.015], PLASTIC)           // a step

  for (const s of SIDES) {
    mirror(m, s, [0.93, 0.93, 1.42], 0.27, 0.19)
    for (const y of [0.24, -0.66]) m.block([s * 0.985, y, 1.08], [0.03, 0.17, 0.035], PLASTIC, 0.008)
    m.block([s * 0.99, 0.12, 0.39], [0.16, 1.9, 0.05], PLASTIC, 0.015)     // running boards
    for (const axle of axles) { arch(m, s, axle, 0.62, W); wheel(m, s, 0.86, axle, 0.27) }
  }
  under(m, axles, 0.62, W - 0.06, SILL, FRONT - 0.1, REAR + 0.1)

  // In the bed: a tool chest, a rack with a spare lamp, cones and a case.
  m.block([0, -1.19, 1.2], [1.7, 0.44, 0.36], DULL, 0.02); m.block([0, -1.19, 1.39], [1.72, 0.46, 0.035], STEEL)
  for (const s of SIDES) m.block([s * 0.5, -1.425, 1.3], [0.12, 0.02, 0.06], PLASTIC)
  for (const [x, y] of [[-0.4, -1.65], [-0.4, -2.04], [-0.02, -1.66]] as const) {
    m.block([x, y, FLOOR + 0.02], [0.33, 0.33, 0.035], ORANGE)
    const ring = (z: number, r: number): Vec3[] => Array.from({ length: 12 }, (_, i) => [x + Math.cos((i / 6) * Math.PI) * r, y + Math.sin((i / 6) * Math.PI) * r, FLOOR + z])
    m.solid([ring(0.03, 0.125), ring(0.28, 0.08), ring(0.42, 0.057), ring(0.66, 0.022)], (band) => (band === 1 ? WHITE : ORANGE))
  }
  m.block([0.32, -2.3, FLOOR + 0.17], [0.52, 0.85, 0.32], look('matt', 0.18, 0.24, 0.2), 0.03)
  m.block([-0.42, -2.65, FLOOR + 0.12], [0.5, 0.4, 0.23], DULL, 0.02)

  return finished(m, [{ at: [-0.86, rear.y, 0], main: true }, { at: [0.86, rear.y, 0], main: true }, { at: [0, front.y, 0], main: false }],
    { wing: [1.16, 0.93, 1.42], tail: [0, REAR - 0.05, 1.08], beacon: [0, 0, 2.14], landing: [0, FRONT + 0.05, 0.92] })
}
/** The floor between the wheels, the axles and the exhaust. */
function under(m: Panels, axles: Axle[], inner: number, outer: number, sill: number, front: number, rear: number): void {
  m.block([0, (front + rear) / 2, sill + 0.1], [inner * 2, front - rear + 0.14, 0.16], UNDER)
  const edges = [front, ...axles.flatMap((a) => [a.y + a.arch, a.y - a.arch]), rear]
  for (let i = 0; i < edges.length; i += 2) m.block([0, (edges[i]! + edges[i + 1]!) / 2, sill + 0.05], [outer * 2, edges[i]! - edges[i + 1]!, 0.06], UNDER)
  for (const { y, r } of axles) {
    m.bar([-outer + 0.12, y, r], [outer - 0.12, y, r], r * 0.17, UNDER)
    m.block([0, y, r], [r * 0.7, r * 0.7, r * 0.6], UNDER, r * 0.15)
  }
  m.bar([inner * 0.7, 0, sill - 0.02], [inner * 0.7, rear - 0.12, sill - 0.02], 0.035, DULL, 8)
}

// ---------------------------------------------------------------- the fire truck

export function emergencyVehicle(): Shape {
  const m = new Panels(), W = 1.25, SILL = 0.62, FRONT = 3.72, REAR = -3.72, CAB_REAR = 1.02, BODY = 0.95, BELT = 1.6, TOP = 2.72
  const front: Axle = { y: 1.95, r: 0.6, arch: 0.76 }, rear: Axle = { ...front, y: -2.05 }, axles = [front, rear]
  const side = (y: number, w: number): Half => {
    const low = lowerEdge(y, SILL, axles), at = (z: number, k: number): number => Math.max(z, low + 0.04 * k)
    return [[w - 0.04, low], [w, at(0.66, 0.5)], [w, at(0.98, 1)], [w, at(1.09, 2)], [w, at(1.2, 3)]]
  }
  const band = (row: number): Look => (row === 2 ? LIME : row === 3 ? CREAM : RED)

  // The lower half of the cab leans back a little towards the bumper.
  const widthAt = (y: number): number => W - (y > 3.4 ? 0.16 * ((y - 3.4) / (FRONT - 3.4)) ** 2 : 0), seams = [2.86, 1.14]
  const isSeam = (y: number): boolean => seams.some((at) => within(y, at, at - 0.016))
  const cab = hull(m, sorted([FRONT, 3.68, 3.58, 3.4, ...archCuts(front), CAB_REAR, ...seams.flatMap((at) => [at, at - 0.016])]), (y) => {
    const w = widthAt(y), low = lowerEdge(y, SILL, axles)
    return [...side(y, w), [w, Math.max(1.48, low + 0.16)], [w - 0.02, BELT - 0.02], [w - 0.05, BELT], [0, BELT + 0.01]]
  }, (y, row) => (row === 0 ? PLASTIC : isSeam(y) && row < 6 ? SEAM : band(row)))
  m.end(cab[0]!, RED, [0, 0, 1.2]); m.end(cab.at(-1)!, RED, [0, 3, 1.2])
  cabin(m, {
    base: BELT - 0.01, edge: 2.62, crown: 2.76, front: [FRONT - 0.07, 3.32], rear: [CAB_REAR, CAB_REAR], half: [1.215, 1.13], bulge: 0.1,
    windows: [[0.035, 0.262], [0.32, 0.6]], doors: [0.286, 0.64], sill: 0.05, head: 0.9, rearWindow: false, paint: RED, roof: CREAM,
  })

  // The body behind it: three lockers with roller shutters on each side, over doors and the rear wheels.
  const shutters: [number, number][] = [[0.8, -0.5], [-0.66, -1.96], [-2.12, -3.52]], RIBS = 8, LOW = 1.55, HIGH = 2.5
  const isShutter = (y: number): boolean => shutters.some(([a, b]) => within(y, a, b)), lockers = [-0.24, -1.26]
  hull(m, sorted([BODY, REAR, ...archCuts(rear), ...lockers.flatMap((at) => [at, at - 0.016])]), (y) => [...side(y, W), [W - 0.001, LOW + 0.01], [0, LOW]],
    (y, row) => (row >= 5 ? undefined : row === 0 ? PLASTIC : lockers.some((at) => within(y, at, at - 0.016)) ? SEAM : band(row)))
  const box = hull(m, sorted([BODY, REAR, ...shutters.flat()]), () => [...steps(LOW, HIGH, RIBS).map((z): [number, number] => [W, z]), [W, TOP - 0.05], [W - 0.05, TOP], [W - 0.1, TOP], [W - 0.13, TOP - 0.09], [0, TOP - 0.09]],
    (y, row) => (row < RIBS && isShutter(y) ? { ...(row === 0 ? PLASTIC : row % 2 ? STEEL : SLAT), sunk: 0.03 } : row >= RIBS + 3 ? LINER : RED))
  m.end(box[0]!, RED, [0, -1, 2]); m.end(box.at(-1)!, RED, [0, 0, 2])
  for (const y of [BODY - 0.02, REAR + 0.02]) m.block([0, y, (SILL + LOW) / 2], [2 * W - 0.004, 0.04, LOW - SILL + 0.02], RED)
  m.block([0, (CAB_REAR + BODY) / 2, 1.6], [2.2, 0.1, 1.9], UNDER)
  under(m, axles, 0.8, W - 0.06, SILL, FRONT - 0.12, REAR + 0.1)

  // The front: lamps, grille, a bumper with its own small nozzle.
  m.block([0, FRONT, 1.3], [1.3, 0.05, 0.26], BLACK, 0.02)
  for (const z of [1.22, 1.3, 1.38]) m.block([0, FRONT + 0.03, z], [1.24, 0.02, 0.025], STEEL)
  for (const s of SIDES) {
    m.block([s * 0.86, FRONT + 0.005, 1.3], [0.34, 0.09, 0.22], STEEL, 0.02)
    for (const x of [0.78, 0.94]) m.bar([s * x, FRONT + 0.04, 1.3], [s * x, FRONT + 0.07, 1.3], 0.07, LAMP, 10)
    m.block([s * 0.86, FRONT + 0.01, 1.13], [0.3, 0.06, 0.07], AMBER, 0.015)
    m.block([s * 0.95, FRONT + 0.27, 0.83], [0.2, 0.04, 0.12], LAMP, 0.012)
  }
  bumper(m, FRONT + 0.28, 1, 1.23, 0.82, 0.34, 0.42, CREAM)
  m.bar([0, FRONT + 0.12, 0.98], [0, FRONT + 0.12, 1.12], 0.06, DULL, 10); m.bar([0, FRONT + 0.08, 1.12], [0, FRONT + 0.36, 1.15], 0.045, RED, 10, 0.03)

  // On the roof: the light bar, the big nozzle, a rail round the deck and a ladder.
  lightBar(m, 2.72, 2.765, 0.82, 0.32)
  m.bar([0, 1.45, 2.74], [0, 1.45, 2.95], 0.13, DULL, 10); m.block([0, 1.45, 3.02], [0.24, 0.26, 0.18], RED, 0.03)
  m.bar([0, 1.5, 3.05], [0, 2.3, 3.12], 0.055, RED, 8, 0.045); m.bar([0, 2.3, 3.12], [0, 2.46, 3.134], 0.07, STEEL, 8, 0.075)
  for (const s of SIDES) {
    const x = s * (W - 0.08), posts = [0.8, -1.38, -3.55]
    m.bar([x, posts[0]!, TOP + 0.24], [x, posts.at(-1)!, TOP + 0.24], 0.018, STEEL, 6)
    for (const y of posts) m.bar([x, y, TOP - 0.02], [x, y, TOP + 0.24], 0.016, STEEL, 4)
  }
  for (const x of [0.4, 0.78]) m.block([x, -1.5, TOP + 0.12], [0.045, 3.9, 0.075], STEEL)
  for (let i = 0; i < 10; i++) m.block([0.59, 0.3 - i * 0.4, TOP + 0.12], [0.34, 0.035, 0.035], STEEL)
  for (const y of [0, -3]) m.block([0.59, y, TOP], [0.5, 0.06, 0.18], PLASTIC)
  for (const y of [-0.6, -2.2]) m.block([-0.45, y, TOP - 0.02], [0.7, 0.6, 0.12], DULL, 0.03) // hatches of the tank

  // The back: a shutter, stripes that point up and inwards, lamps, a step and a ladder.
  m.sheet(steps(-0.62, 0.62, 2).map((x) => steps(1.45, 2.45, 9).map((z): Vec3 => [x, REAR - 0.012, z])), (_, row) => (row % 2 ? STEEL : SLAT), [0, 0, 2])
  const STRIPE = 0.24, ROWS = 4, bottom = 0.72, high = 0.62, edge = W - 0.05
  for (const s of SIDES) {
    // Each stripe leans by the height of the panel; what would stick out past the edge is folded flat on it.
    const columns = steps(-high, edge, Math.round((edge + high) / STRIPE))
    m.sheet(columns.map((x) => steps(0, 1, ROWS).map((v): Vec3 => [s * Math.min(edge, Math.max(0, x + high * (1 - v))), REAR - 0.012, bottom + high * v])), (i) => (i % 2 ? LIME : RED), [0, 0, 1])
    m.block([s * 1.02, REAR - 0.015, 1.75], [0.26, 0.04, 0.7], BLACK, 0.01)
    m.block([s * 1.02, REAR - 0.03, 1.62], [0.2, 0.05, 0.34], TAIL, 0.015)
    m.block([s * 1.02, REAR - 0.03, 1.9], [0.2, 0.05, 0.16], AMBER, 0.015)
    m.block([s * 1.02, REAR - 0.03, 2.5], [0.24, 0.05, 0.13], TAIL, 0.015)
  }
  for (const x of [-0.98, -0.7]) m.bar([x, REAR - 0.1, 0.8], [x, REAR - 0.1, TOP + 0.2], 0.018, STEEL, 6)
  for (const x of [-0.98, -0.7]) for (const z of [0.9, 2.6]) m.bar([x, REAR, z], [x, REAR - 0.1, z], 0.016, STEEL, 4)
  for (let i = 0; i < 6; i++) m.bar([-0.98, REAR - 0.1, 0.98 + i * 0.33], [-0.7, REAR - 0.1, 0.98 + i * 0.33], 0.014, STEEL, 4)
  bumper(m, REAR - 0.28, -1, 1.2, 0.62, 0.16, 0.3, PLASTIC)

  for (const s of SIDES) {
    mirror(m, s, [1.16, 3.28, 2.12], 0.46, 0.24)
    for (const y of [2.72, 1.32]) m.block([s * (W + 0.005), y, 1.4], [0.03, 0.2, 0.04], PLASTIC, 0.008)
    m.block([s * (W - 0.09), 3.0, 0.5], [0.24, 0.46, 0.05], DULL)          // a step under the door
    for (const y of [0.15, -0.75]) m.block([s * (W + 0.005), y, 1.32], [0.025, 0.14, 0.05], STEEL)
    for (const axle of axles) { arch(m, s, axle, 0.78, W); wheel(m, s, 1.03, axle, 0.4) }
  }

  return finished(m, [{ at: [-1.03, rear.y, 0], main: true }, { at: [1.03, rear.y, 0], main: true }, { at: [0, front.y, 0], main: false }],
    { wing: [1.42, 3.28, 2.12], tail: [0, REAR - 0.05, 1.62], beacon: [0, 2.72, 3], landing: [0, FRONT + 0.05, 1.3] })
}
