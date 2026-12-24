// Makes wings, wheels and bodies out of triangles. Ports the shapes of scripts/build-models.mjs.
//
// Shapes are drawn in metres with x = right wing, y = nose, z = up and the origin on the ground under the middle of the
// fuselage, gear down and level, so every wheel touches at z = 0. glb.ts turns them into the axes of a glTF file.
import type { Vec3 } from '@msp-live/model'

export type Colour = Vec3 // red, green, blue, 0 to 1
export const WHITE: Colour = [0.94, 0.95, 0.96], WING: Colour = [0.74, 0.77, 0.8], ENGINE: Colour = [0.6, 0.63, 0.67], DARK: Colour = [0.07, 0.1, 0.14],
  INTAKE: Colour = [0.16, 0.17, 0.19], BELLY: Colour = [0.82, 0.84, 0.86], ROTOR: Colour = [0.2, 0.21, 0.23], VEHICLE: Colour = [0.93, 0.78, 0.2],
  TYRE: Colour = [0.09, 0.09, 0.1], HUB: Colour = [0.62, 0.64, 0.66], STRUT: Colour = [0.55, 0.57, 0.6], DOOR: Colour = [0.78, 0.8, 0.83], FRAME: Colour = [0.45, 0.48, 0.52]

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const unit = (a: Vec3): Vec3 => mul(a, 1 / (Math.hypot(...a) || 1))
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
export const tan = (deg: number): number => Math.tan((deg * Math.PI) / 180)

export class Mesh {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly colours: number[] = []
  readonly uvs: number[] = []          // only for a material with pictures
  readonly indices: number[] = []

  vertex(at: Vec3, normal: Vec3, colour: Colour, uv?: readonly [number, number]): number {
    if (uv) this.uvs.push(...uv)
    this.positions.push(...at); this.normals.push(...normal); this.colours.push(...colour)
    return this.positions.length / 3 - 1
  }
  // A flat triangle whose front is away from `inside`.
  triangle(a: Vec3, b: Vec3, c: Vec3, colour: Colour, inside?: Vec3): void {
    let n = unit(cross(sub(b, a), sub(c, a)))
    if (inside && dot(n, sub(mul(add(add(a, b), c), 1 / 3), inside)) < 0) { [b, c] = [c, b]; n = mul(n, -1) }
    this.indices.push(this.vertex(a, n, colour), this.vertex(b, n, colour), this.vertex(c, n, colour))
  }
  // Four corners in one plane share their vertices.
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, colour: Colour, inside: Vec3): void {
    let n = unit(cross(sub(b, a), sub(c, a)))
    if (dot(n, sub(mul(add(add(a, b), add(c, d)), 1 / 4), inside)) < 0) { [b, d] = [d, b]; n = mul(n, -1) }
    const i = this.vertex(a, n, colour), j = this.vertex(b, n, colour), k = this.vertex(c, n, colour), l = this.vertex(d, n, colour)
    this.indices.push(i, j, k, i, k, l)
  }
  polygon(points: Vec3[], colour: Colour, inside: Vec3): void {
    for (let i = 1; i < points.length - 1; i++) this.triangle(points[0]!, points[i]!, points[i + 1]!, colour, inside)
  }
  // Vertices that are there already and are shaded smoothly; the front is where their normals point.
  smoothTriangle(i: number, j: number, k: number): void {
    const three = (list: number[], v: number) => list.slice(v * 3, v * 3 + 3) as Vec3, p = (v: number) => three(this.positions, v), n = (v: number) => three(this.normals, v)
    const facing = dot(cross(sub(p(j), p(i)), sub(p(k), p(i))), add(add(n(i), n(j)), n(k)))
    if (facing < 0) this.indices.push(i, k, j); else this.indices.push(i, j, k)
  }
}

export interface Section { y: number; z: number; rx: number; rz: number } // an ellipse across the fuselage
interface LoftOptions { n?: number; colour?: Colour; from?: number; to?: number /* angles; default all round */; scale?: number; x?: number; caps?: boolean; capColour?: Colour }
// A smooth skin along y through elliptical sections.
export function loft(m: Mesh, sections: Section[], { n = 16, colour = WHITE, from = 0, to = Math.PI * 2, scale = 1, x = 0, caps = true, capColour = colour }: LoftOptions = {}): void {
  const full = to - from >= Math.PI * 2 - 1e-6, segments = full ? n : Math.max(2, Math.round((n * (to - from)) / (Math.PI * 2)))
  const rings = sections.map((q) => Array.from({ length: segments + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / segments, c = Math.cos(a), s = Math.sin(a)
    return { at: [x + c * q.rx * scale, q.y, q.z + s * q.rz * scale] as Vec3, normal: unit([c / Math.max(q.rx, 1e-3), 0, s / Math.max(q.rz, 1e-3)]) }
  }))
  const vertices = rings.map((ring) => ring.map((v) => m.vertex(v.at, v.normal, colour)))
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < segments; i++) {
    const a = vertices[k]![i]!, b = vertices[k]![i + 1]!, c = vertices[k + 1]![i + 1]!, d = vertices[k + 1]![i]!
    m.smoothTriangle(a, b, d); m.smoothTriangle(b, c, d)
  }
  if (!caps || !full) return
  const along = Math.sign(sections[0]!.y - sections.at(-1)!.y || 1)
  for (const [k, inward] of [[0, -1], [rings.length - 1, 1]] as const) {
    const q = sections[k]!
    if (Math.max(q.rx, q.rz) < 0.02) continue
    m.polygon(rings[k]!.slice(0, segments).map((v) => v.at), capColour, [x, q.y + inward * along, q.z])
  }
}

// How far the profile of a wing is above and below its chord, at fractions of the chord.
const PROFILE = [[0, 0], [0.12, 0.9], [0.45, 1], [1, 0.12], [1, -0.12], [0.45, -0.75], [0.12, -0.7]] as const
// A thick tapered surface (wing, tailplane, fin) between two leading-edge points. Chords run aft; `up` is the direction
// of its thickness.
export function surface(m: Mesh, root: Vec3, rootChord: number, tip: Vec3, tipChord: number, thickness: number, up: Vec3, colour: Colour = WING): void {
  const section = (lead: Vec3, chord: number) => PROFILE.map(([u, v]) => add(add(lead, [0, -u * chord, 0]), mul(up, v * thickness * chord * 0.5)))
  const r = section(root, rootChord), t = section(tip, tipChord)
  const inside = mul(add(add(root, [0, -rootChord * 0.45, 0]), add(tip, [0, -tipChord * 0.45, 0])), 0.5)
  r.forEach((_, i) => { const j = (i + 1) % r.length; m.quad(r[i]!, r[j]!, t[j]!, t[i]!, colour, inside) })
  m.polygon(r, colour, inside); m.polygon(t, colour, inside)
}

export interface WingPlan { y: number; z: number; half: number; root: number; tip: number; sweep: number; dihedral: number; thick: number; x0: number }
// Both wings, from x0 out to `half`; returns the leading edge of the right tip.
export function wings(m: Mesh, { y, z, half, root, tip, sweep, dihedral, thick, x0 }: WingPlan): Vec3 {
  const out = half - x0, tipY = y - tan(sweep) * out, tipZ = z + tan(dihedral) * out
  for (const side of [1, -1]) surface(m, [side * x0, y, z], root, [side * half, tipY, tipZ], tip, thick, [0, 0, 1])
  return [half, tipY, tipZ]
}
// The upper part of the fin is a mesh of its own: it shows the status colour. Returns the leading edge at the top.
export function fin(body: Mesh, status: Mesh, { y, z, h, root, tip, sweep, statusFrom }: { y: number; z: number; h: number; root: number; tip: number; sweep: number; statusFrom: number }): Vec3 {
  const lead = (f: number): Vec3 => [0, y - tan(sweep) * h * f, z + h * f], chord = (f: number) => lerp(root, tip, f)
  surface(body, lead(0), chord(0), lead(statusFrom), chord(statusFrom), 0.12, [1, 0, 0], WHITE)
  surface(status, lead(statusFrom), chord(statusFrom), lead(1), chord(1), 0.12, [1, 0, 0], WHITE)
  return lead(1)
}

export function box(m: Mesh, centre: Vec3, [sx, sy, sz]: Vec3, colour: Colour): void {
  const p = (i: number, j: number, k: number): Vec3 => add(centre, [(i * sx) / 2, (j * sy) / 2, (k * sz) / 2])
  const faces: [Vec3, Vec3, Vec3, Vec3][] = [[p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1)], [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)],
    [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], [p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1)],
    [p(-1, -1, -1), p(-1, 1, -1), p(-1, 1, 1), p(-1, -1, 1)], [p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)]]
  for (const face of faces) m.quad(...face, colour, centre)
}
// A flat disc across the direction of flight, seen from both sides.
export function disc(m: Mesh, c: Vec3, r: number, colour: Colour, n: number): void {
  const points = Array.from({ length: n }, (_, i): Vec3 => { const a = (i / n) * Math.PI * 2; return [c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r] })
  for (let i = 1; i < n - 1; i++) { m.triangle(points[0]!, points[i]!, points[i + 1]!, colour); m.triangle(points[0]!, points[i + 1]!, points[i]!, colour) }
}
// A tyre with flat sides and a lighter hub.
export function wheel(m: Mesh, [x, y, z]: Vec3, r: number, width: number): void {
  // Starts at the bottom, so that even a ten-sided tyre reaches the ground.
  const n = 10, ring = (at: number, radius: number) => Array.from({ length: n }, (_, i): Vec3 => { const a = (i / n) * Math.PI * 2 - Math.PI / 2; return [at, y + Math.cos(a) * radius, z + Math.sin(a) * radius] })
  const a = ring(x - width / 2, r), b = ring(x + width / 2, r)
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; m.quad(a[i]!, a[j]!, b[j]!, b[i]!, TYRE, [x, y, z]) }
  for (const [tread, side] of [[a, -1], [b, 1]] as const) {
    const hub = ring(x + side * (width / 2 + 0.005), r * 0.55), centre: Vec3 = [x + side * (width / 2 + 0.006), y, z], inside: Vec3 = [x - side, y, z]
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; m.quad(tread[i]!, tread[j]!, hub[j]!, hub[i]!, TYRE, inside); m.triangle(centre, hub[i]!, hub[j]!, HUB, inside) }
  }
}
export const strut = (m: Mesh, x: number, y: number, bottom: number, top: number, r: number): void => box(m, [x, y, (bottom + top) / 2], [r * 2, r * 2, top - bottom], STRUT)
// `flat` above 0 flattens the underside, as on the 737's oval inlet: the sections are lower and raised.
export function nacelle(m: Mesh, x: number, front: number, z: number, length: number, r: number, { flat = 0, fan = true } = {}): void {
  const at = (y: number, k: number): Section => ({ y, z: z + flat * r * 0.5 * k, rx: r * k, rz: r * k * (1 - flat) })
  loft(m, [at(front, 0.88), at(front - length * 0.1, 1), at(front - length * 0.62, 0.97), at(front - length * 0.88, 0.7), at(front - length, 0.45)], { colour: ENGINE, x, capColour: INTAKE })
  if (fan) disc(m, [x, front - 0.05, z + flat * r * 0.44], r * 0.8, INTAKE, 16)
}
