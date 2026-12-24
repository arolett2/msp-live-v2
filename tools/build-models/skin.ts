// Builds the skins of the detailed models: triangles first, then smooth normals and shade, then a Mesh. Axes and units
// are those of parts.ts: metres, x right wing, y nose, z up, the ground at z = 0.
import type { Vec3 } from '@msp-live/model'
import { Mesh, add, cross, dot, lerp, mul, sub, unit } from './parts.ts'
import type { Colour } from './parts.ts'

export type Vec2 = [number, number]
/** What a surface is made of. `swatch` is a place in the picture with the right gloss and no colour of its own.
 * `mirror`: the map has no reflections, so bare metal and glass get those of the ground and the sky here. */
export interface Finish { colour: Colour; swatch: Vec2; mirror?: { ground: number; sky: number } }
export interface Point { at: Vec3; finish: Finish; uv?: Vec2 }
/** Three points for each triangle. Normals are smoothed inside a shell, never between two. */
export type Shell = Point[]

const SHARP = Math.cos((62 * Math.PI) / 180) // an edge that bends more than this stays an edge

export function triangle(shell: Shell, a: Point, b: Point, c: Point): void {
  if (Math.hypot(...cross(sub(b.at, a.at), sub(c.at, a.at))) > 1e-9) shell.push(a, b, c) // at a pole two corners are one
}
export function quad(shell: Shell, a: Point, b: Point, c: Point, d: Point): void { triangle(shell, a, b, c); triangle(shell, a, c, d) }
/** Rows of points, joined into a sheet. `around`: the end of each row meets its beginning. */
export function sheet(shell: Shell, rows: Point[][], around = false): void {
  for (let j = 1; j < rows.length; j++) {
    const a = rows[j - 1]!, b = rows[j]!, n = a.length
    for (let i = around ? 0 : 1; i < n; i++) { const h = (i + n - 1) % n; quad(shell, a[h]!, a[i]!, b[i]!, b[h]!) }
  }
}
export function cap(shell: Shell, ring: Point[], finish?: Finish): void {
  const at = mul(ring.reduce<Vec3>((sum, p) => add(sum, p.at), [0, 0, 0]), 1 / ring.length), look = finish ? { finish } : { finish: ring[0]!.finish, uv: ring[0]!.uv }
  const rim = ring.map((p): Point => ({ at: p.at, ...look } as Point)), middle = { at, ...look } as Point
  rim.forEach((p, i) => triangle(shell, middle, p, rim[(i + 1) % rim.length]!))
}
const turnedOver = (shell: Shell): Shell => shell.flatMap((_, i) => (i % 3 === 0 ? [shell[i]!, shell[i + 2]!, shell[i + 1]!] : []))
/** A closed shell with its front outside, whichever way round it was drawn. */
export function closed(shell: Shell): Shell {
  let volume = 0
  for (let i = 0; i < shell.length; i += 3) volume += dot(shell[i]!.at, cross(shell[i + 1]!.at, shell[i + 2]!.at))
  return volume < 0 ? turnedOver(shell) : shell
}
/** An open patch with its front towards `out`. */
export function facing(shell: Shell, out: Vec3): Shell {
  let sum = 0
  for (let i = 0; i < shell.length; i += 3) sum += dot(out, cross(sub(shell[i + 1]!.at, shell[i]!.at), sub(shell[i + 2]!.at, shell[i]!.at)))
  return sum < 0 ? turnedOver(shell) : shell
}
export const mirrored = (shell: Shell): Shell => turnedOver(shell).map((p) => ({ ...p, at: [0 - p.at[0], p.at[1], p.at[2]] }))
export const both = (shell: Shell): Shell[] => [shell, mirrored(shell)]

// ---------------------------------------------------------------- normals

function normalsOf(shell: Shell): Vec3[] {
  const key = ({ at }: Point): string => at.map((v) => Math.round(v * 1e5)).join(), faces: Vec3[] = [], meeting = new Map<string, { normal: Vec3; angle: number }[]>()
  for (let i = 0; i < shell.length; i += 3) {
    const three = [shell[i]!, shell[i + 1]!, shell[i + 2]!], normal = unit(cross(sub(three[1]!.at, three[0]!.at), sub(three[2]!.at, three[0]!.at)))
    faces.push(normal)
    three.forEach((p, k) => {
      const a = unit(sub(three[(k + 1) % 3]!.at, p.at)), b = unit(sub(three[(k + 2) % 3]!.at, p.at)), here = key(p), list = meeting.get(here) ?? []
      list.push({ normal, angle: Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) })
      meeting.set(here, list)
    })
  }
  return shell.map((p, i) => {
    const own = faces[Math.floor(i / 3)]!
    return unit(meeting.get(key(p))!.reduce<Vec3>((sum, { normal, angle }) => (dot(normal, own) > SHARP ? add(sum, mul(normal, angle)) : sum), [0, 0, 0]))
  })
}

// ---------------------------------------------------------------- shade

const MAP = 360, WAYS = 28, OFF_M = 0.1, GROUND_LIGHT = 0.55
/** How much of the sky and of the lit ground a point sees, 0 to 1. Wing roots, the pylons and the belly are darker, which
 * tells the shape from far away, where no detail does. It is measured with pictures of the distance to `solid`, taken
 * from many sides. */
export function openness(solid: Shell[]): (at: Vec3, normal: Vec3) => number {
  const points = solid.flat(), reach = points.reduce((most, { at }) => Math.max(most, Math.hypot(...at)), 0), scale = MAP / 2 / reach
  const pictures = Array.from({ length: WAYS * 2 }, (_, i) => {
    // Even over the sphere, and in pairs, so that left and right are shaded alike.
    const k = i >> 1, z = 1 - (2 * k + 1) / WAYS, a = k * 2.399963 * 0.5, r = Math.sqrt(1 - z * z), way: Vec3 = [(i % 2 ? -1 : 1) * Math.abs(Math.cos(a)) * r, Math.sin(a) * r, z]
    const u = unit(cross(way, Math.abs(z) > 0.9 ? [0, 1, 0] : [0, 0, 1])), v = cross(way, u), depth = new Float32Array(MAP * MAP).fill(-Infinity)
    const place = (at: Vec3): Vec3 => [dot(at, u) * scale + MAP / 2, dot(at, v) * scale + MAP / 2, dot(at, way)]
    for (let t = 0; t < points.length; t += 3) paint(depth, place(points[t]!.at), place(points[t + 1]!.at), place(points[t + 2]!.at))
    return { way, place, depth, light: z > 0 ? 1 : GROUND_LIGHT }
  })
  return (at, normal) => {
    const from = add(at, mul(normal, OFF_M))
    let seen = 0, most = 0
    for (const { way, place, depth, light } of pictures) {
      const towards = dot(normal, way)
      if (towards <= 0.05) continue
      const [x, y, z] = place(from), there = depth[Math.floor(y) * MAP + Math.floor(x)] ?? -Infinity
      most += towards
      if (there < z + OFF_M / 2) seen += towards * light
    }
    return most ? seen / most : 1
  }
}
function paint(depth: Float32Array, a: Vec3, b: Vec3, c: Vec3): void {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
  if (Math.abs(area) < 1e-9) return
  const low = (k: 0 | 1) => Math.max(0, Math.ceil(Math.min(a[k], b[k], c[k]) - 0.5)), high = (k: 0 | 1) => Math.min(MAP - 1, Math.floor(Math.max(a[k], b[k], c[k]) - 0.5))
  for (let y = low(1); y <= high(1); y++) for (let x = low(0); x <= high(0); x++) {
    const px = x + 0.5, py = y + 0.5
    const wb = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area, wc = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area
    if (wb < 0 || wc < 0 || wb + wc > 1) continue
    const z = a[2] + (b[2] - a[2]) * wb + (c[2] - a[2]) * wc, i = y * MAP + x
    if (z > depth[i]!) depth[i] = z
  }
}

// ---------------------------------------------------------------- the mesh

/** `see`: how open each place is, from `openness`. */
export function toMesh(shells: Shell[], see: (at: Vec3, normal: Vec3) => number): Mesh {
  const mesh = new Mesh()
  for (const shell of shells) {
    const normals = normalsOf(shell), made = new Map<string, number>()
    shell.forEach(({ at, finish, uv = finish.swatch }, i) => {
      const normal = normals[i]!, key = [...at, ...uv, ...normal].map((v) => Math.round(v * 1e4)).join() + finish.colour.join()
      let index = made.get(key)
      if (index === undefined) {
        const { mirror } = finish, up = Math.max(0, Math.min(1, 0.5 + normal[2] * 1.6)), light = (0.38 + 0.62 * see(at, normal)) * (mirror ? lerp(mirror.ground, mirror.sky, up * up * (3 - 2 * up)) : 1)
        made.set(key, index = mesh.vertex(at, normal, finish.colour.map((v) => Math.min(1, v * light)) as Colour, uv))
      }
      mesh.indices.push(index)
    })
  }
  return mesh
}
