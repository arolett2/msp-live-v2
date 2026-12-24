// The mesh that every shape is made of, and the arithmetic of its points.
//
// Shapes are drawn in metres with x = right wing, y = nose, z = up and the origin on the ground under the middle of the
// fuselage, gear down and level, so every wheel touches at z = 0. glb.ts turns them into the axes of a glTF file.
import type { Vec3 } from '@msp-live/model'

export type Colour = Vec3 // red, green, blue, 0 to 1
export const WHITE: Colour = [0.94, 0.95, 0.96]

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
}

// A flat disc across the direction of flight, seen from both sides.
export function disc(m: Mesh, c: Vec3, r: number, colour: Colour, n: number): void {
  const points = Array.from({ length: n }, (_, i): Vec3 => { const a = (i / n) * Math.PI * 2; return [c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r] })
  for (let i = 1; i < n - 1; i++) { m.triangle(points[0]!, points[i]!, points[i + 1]!, colour); m.triangle(points[0]!, points[i + 1]!, points[i]!, colour) }
}
