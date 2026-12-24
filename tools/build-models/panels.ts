// Makes pressed bodywork, glass and wheels out of triangles, for vehicles.ts. Everything is collected first and shaded
// at the end, so that panels which meet in a soft edge look like one sheet, and sharp edges stay sharp.
//
// The axes are those of parts.ts: metres, x right, y ahead, z up.
import type { Vec3 } from '@msp-live/model'
import { Mesh, add, sub } from './parts.ts'
import type { Colour } from './parts.ts'

export type Finish = 'paint' | 'gloss' | 'metal' | 'matt' | 'status'
/** `sunk`: how far a panel lies behind the ones round it, in metres. */
export interface Look { finish: Finish; colour: Colour; sunk?: number }
type Triangle = { corners: [Vec3, Vec3, Vec3]; look: Look }

const SOFT = Math.cos((50 * Math.PI) / 180) // panels that meet at less than this are shaded as one
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const times = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const unit = (a: Vec3): Vec3 => times(a, 1 / (Math.hypot(...a) || 1))
const middle = (points: readonly Vec3[]): Vec3 => times(points.reduce(add), 1 / points.length)
/** Square to a triangle, and twice as long as its area. */
const facing = ([a, b, c]: Triangle['corners']): Vec3 => cross(sub(b, a), sub(c, a))

export class Panels {
  readonly #triangles: Triangle[] = []

  #quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, look: Look): void { this.#put([[a, b, c], [a, c, d]], look) }
  #put(all: Triangle['corners'][], look: Look): void {
    for (const corners of all) if (Math.hypot(...facing(corners)) > 1e-7) this.#triangles.push({ corners, look })
  }

  /** A sheet through rows of points, seen from the side away from `inside`. A cell without a look is a hole. */
  sheet(points: Vec3[][], lookOf: (column: number, row: number) => Look | undefined, inside: Vec3): void {
    const columns = points.length - 1, rows = points[0]!.length - 1, p = (i: number, j: number): Vec3 => points[i]![j]!
    const across = (i: number, j: number): Vec3 => cross(sub(p(i + 1, j + 1), p(i, j)), sub(p(i, j + 1), p(i + 1, j)))
    let outward = 0
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) outward += dot(across(i, j), sub(middle([p(i, j), p(i + 1, j + 1)]), inside))
    const way = Math.sign(outward)
    const deep = (i: number, j: number, sunk: number): Vec3 => {
      if (sunk === 0) return p(i, j)
      let normal: Vec3 = [0, 0, 0]
      for (const k of [i - 1, i]) for (const l of [j - 1, j]) if (k >= 0 && l >= 0 && k < columns && l < rows) normal = add(normal, across(k, l))
      return sub(p(i, j), times(unit(normal), way * sunk))
    }
    const sunkOf = (i: number, j: number): number | undefined => (i < 0 || j < 0 || i >= columns || j >= rows ? undefined : lookOf(i, j) && (lookOf(i, j)!.sunk ?? 0))
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
      const look = lookOf(i, j)
      if (!look) continue
      const sunk = look.sunk ?? 0, ring: Vec3[] = [deep(i, j, sunk), deep(i + 1, j, sunk), deep(i + 1, j + 1, sunk), deep(i, j + 1, sunk)]
      if (way < 0) ring.reverse()
      this.#quad(ring[0]!, ring[1]!, ring[2]!, ring[3]!, look)
      // The edge down to a sunk panel.
      for (const [k, l, a, b] of [[i - 1, j, [i, j], [i, j + 1]], [i + 1, j, [i + 1, j + 1], [i + 1, j]], [i, j - 1, [i + 1, j], [i, j]], [i, j + 1, [i, j + 1], [i + 1, j + 1]]] as const) {
        const beside = sunkOf(k, l)
        if (beside === undefined || beside >= sunk) continue
        const edge: Vec3[] = [deep(...a, sunk), deep(...b, sunk), deep(...b, beside), deep(...a, beside)]
        if (way < 0) edge.reverse()
        this.#quad(edge[0]!, edge[1]!, edge[2]!, edge[3]!, { finish: 'matt', colour: [0.05, 0.05, 0.06] })
      }
    }
  }

  /** A flat end, seen from the side away from `inside`. */
  end(points: Vec3[], look: Look, inside: Vec3): void {
    const centre = middle(points), all = points.map((a, i): Triangle['corners'] => [centre, a, points[(i + 1) % points.length]!])
    const way = dot(all.map(facing).reduce(add), sub(centre, inside))
    this.#put(way < 0 ? all.map(([a, b, c]) => [a, c, b]) : all, look)
  }

  /** A closed body through rings of equally many points, with flat ends. */
  solid(rings: Vec3[][], look: Look | ((band: number, side: number) => Look)): void {
    const lookOf = typeof look === 'function' ? look : () => look, all: Triangle[] = [], n = rings[0]!.length
    const put = (corners: Triangle['corners'], look: Look): void => { all.push({ corners, look }) }
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = rings[k]![i]!, b = rings[k]![j]!, c = rings[k + 1]![j]!, d = rings[k + 1]![i]!, look = lookOf(k, i)
      put([a, b, c], look); put([a, c, d], look)
    }
    for (const [ring, look, isLast] of [[rings[0]!, lookOf(0, 0), false], [rings.at(-1)!, lookOf(rings.length - 2, 0), true]] as const) {
      for (let i = 1; i < n - 1; i++) put(isLast ? [ring[0]!, ring[i]!, ring[i + 1]!] : [ring[0]!, ring[i + 1]!, ring[i]!], look)
    }
    // Turned inside out, its volume is below zero.
    const centre = middle(rings.flat()), volume = all.reduce((sum, { corners }) => sum + dot(sub(corners[0], centre), facing(corners)), 0)
    for (const { corners: [a, b, c], look } of all) this.#put([volume < 0 ? [a, c, b] : [a, b, c]], look)
  }
  /** A box. `bevel` takes off the edges that run across the vehicle. */
  block([x, y, z]: Vec3, [sx, sy, sz]: Vec3, look: Look, bevel = 0): void {
    const h = sy / 2, v = sz / 2, b = bevel
    const corners = b === 0 ? [[h, v], [-h, v], [-h, -v], [h, -v]] : [[h, v - b], [h - b, v], [b - h, v], [-h, v - b], [-h, b - v], [b - h, -v], [h - b, -v], [h, b - v]]
    this.solid([-sx / 2, sx / 2].map((side) => corners.map(([p, q]): Vec3 => [x + side, y + p!, z + q!])), look)
  }
  /** A round bar from point to point. */
  bar(from: Vec3, to: Vec3, radius: number, look: Look, n = 8, endRadius = radius): void {
    const along = unit(sub(to, from)), u = unit(cross(along, Math.abs(along[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), v = cross(along, u)
    const ring = (at: Vec3, r: number): Vec3[] => Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return add(at, add(times(u, Math.cos(a) * r), times(v, Math.sin(a) * r))) })
    this.solid([ring(from, radius), ring(to, endRadius)], look)
  }

  /** One mesh for each finish, with corners that look alike shared. */
  meshes(): Map<Finish, Mesh> {
    const keyOf = (at: Vec3): string => at.map((v) => Math.round(v * 1e4)).join()
    const normals = this.#triangles.map(({ corners }) => facing(corners)), around = new Map<string, number[]>()
    this.#triangles.forEach(({ corners }, i) => { for (const at of corners) { const key = keyOf(at), all = around.get(key); if (all) all.push(i); else around.set(key, [i]) } })
    const meshes = new Map<Finish, Mesh>(), seen = new Map<string, number>()
    this.#triangles.forEach(({ corners, look: { finish, colour } }, i) => {
      let mesh = meshes.get(finish)
      if (!mesh) meshes.set(finish, mesh = new Mesh())
      const own = unit(normals[i]!)
      for (const at of corners) {
        const normal = unit(around.get(keyOf(at))!.map((k) => normals[k]!).filter((other) => dot(own, unit(other)) > SOFT).reduce(add))
        const key = `${finish} ${keyOf(at)} ${normal.map((v) => Math.round(v * 100)).join()} ${colour.join()}`
        let vertex = seen.get(key)
        if (vertex === undefined) seen.set(key, vertex = mesh.vertex(at, normal, colour))
        mesh.indices.push(vertex)
      }
    })
    return meshes
  }
}
