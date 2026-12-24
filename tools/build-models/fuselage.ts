// The body of a detailed model: a smooth skin through measured outlines, and where on it a window or a door goes.
import type { Vec3 } from '@msp-live/model'
import { lerp } from './parts.ts'
import { cap, closed, facing, sheet, triangle } from './skin.ts'
import type { Finish, Point, Shell, Vec2 } from './skin.ts'

/** The outline at one place, in metres from the middle of the cabin: crown, keel, half the width, and the height at
 * which it is widest. `pinch`: the share by which it is narrower than an ellipse where an upper deck stands on it. */
export type Outline = [place: number, crown: number, keel: number, half: number, widest: number, pinch?: number]
export interface BodyPlan {
  length: number; belly: number /* above the ground */; height: number
  over?: number                        // how far the fin or the tailplane reaches behind the end of the body
  nose: Outline[]                      // `place` from the tip of the nose; the last one is the cabin
  tail: Outline[]                      // `place` from the end of the tail, the first one there
}
/** The y of the tip of the nose. */
export const frontOf = ({ length, over = 0 }: BodyPlan): number => (length + over) / 2
export interface Body {
  length: number; front: number        // the y of the tip of the nose: 0 is halfway along the whole aircraft
  middle: number       // the height of the middle of the cabin above the ground
  /** `turn`: 0 at the crown, 1 at the keel. On the right-hand side. */
  at(station: number, turn: number): Vec3
  turnAt(station: number, z: number): number // z above the ground
  stationAt(x: number, z: number): number    // on the nose, seen from the front
  crownAt(station: number): number
}

/** A curve through all points that never swings past them (Fritsch and Carlson), as the lines of a hull must not. */
export function curve(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length, steps = xs.slice(1).map((x, i) => (ys[i + 1]! - ys[i]!) / (x - xs[i]!))
  const slopes = xs.map((_, i) => { const a = steps[i - 1], b = steps[i]; return a === undefined ? b! : b === undefined ? a : a * b <= 0 ? 0 : (2 * a * b) / (a + b) })
  return (x) => {
    if (x <= xs[0]!) return ys[0]!
    if (x >= xs[n - 1]!) return ys[n - 1]!
    const i = xs.findIndex((next) => next > x) - 1, h = xs[i + 1]! - xs[i]!, t = (x - xs[i]!) / h, u = 1 - t
    return (1 + 2 * t) * u * u * ys[i]! + t * u * u * h * slopes[i]! + t * t * (3 - 2 * t) * ys[i + 1]! - t * t * u * h * slopes[i + 1]!
  }
}

const waist = (up: number, pinch: number): number => (up > 0 && pinch ? 1 - pinch * Math.sin(Math.PI * Math.min(1, up) ** 1.3) ** 2 : 1)

export function createBody(plan: BodyPlan): Body {
  const { length, belly, height, nose, tail } = plan, front = frontOf(plan), middle = belly + height / 2, noseEnd = nose.at(-1)![0], tailStart = length - tail.at(-1)![0]
  // Along the root of the distance a round nose is a straight line, so few points draw it.
  const fore = [1, 2, 3, 4, 5].map((k) => curve(nose.map(([s]) => Math.sqrt(s)), nose.map((o) => o[k] ?? 0))), aft = [1, 2, 3, 4, 5].map((k) => curve(tail.map(([s]) => s), tail.map((o) => o[k] ?? 0)))
  const outline = (s: number): number[] => (s <= noseEnd ? fore.map((of) => of(Math.sqrt(Math.max(0, s)))) : aft.map((of) => of(Math.min(length - tailStart, length - s))))
  const at = (s: number, turn: number): Vec3 => {
    const [crown, keel, half, widest, pinch] = outline(s) as [number, number, number, number, number], a = turn * Math.PI, c = Math.cos(a)
    return [half * Math.sin(a) * waist(c, pinch), front - s, middle + widest + c * (c > 0 ? crown - widest : widest - keel)]
  }
  const turnAt = (s: number, z: number): number => {
    const [crown, keel, , widest] = outline(s) as [number, number, number, number], up = z - middle - widest
    return Math.acos(Math.max(-1, Math.min(1, up / (up > 0 ? crown - widest : widest - keel)))) / Math.PI
  }
  return {
    length, front, middle, at, turnAt, crownAt: (s) => middle + outline(s)[0]!,
    stationAt(x, z) {
      let low = 0, high = noseEnd
      for (let i = 0; i < 40; i++) {
        const s = (low + high) / 2, [crown, keel, half, widest, pinch] = outline(s) as [number, number, number, number, number], up = z - middle - widest, share = up / (up > 0 ? crown - widest : widest - keel)
        if ((x / half / waist(share, pinch)) ** 2 + share ** 2 < 1) high = s; else low = s
      }
      return high
    },
  }
}

/** The whole skin, closed, with its picture: `uv` says where a place is in it. */
export function bodyShell(body: Body, { noseEnd, tailStart, rings, step, around }: { noseEnd: number; tailStart: number; rings: number; step: number; around: number }, finish: Finish, end: Finish, uv: (station: number, turn: number) => Vec2): Shell {
  const cabin = Math.ceil((tailStart - noseEnd) / step), stations = [
    ...Array.from({ length: rings }, (_, i) => ((i + 1) / rings) ** 2 * noseEnd),
    ...Array.from({ length: cabin }, (_, i) => lerp(noseEnd, tailStart, (i + 1) / cabin)),
    ...Array.from({ length: rings }, (_, i) => lerp(tailStart, body.length, ((i + 1) / rings) ** 0.8)),
  ]
  const shell: Shell = [], half = around / 2
  const rows = stations.map((s) => Array.from({ length: around }, (_, i): Point => {
    const turn = i <= half ? i / half : (around - i) / half, [x, y, z] = body.at(s, turn)
    return { at: [i <= half ? x : -x, y, z], finish, uv: uv(s, turn) }
  }))
  const tip: Point = { at: body.at(0, 0.5), finish, uv: uv(0, 0.5) }, first = rows[0]!
  first.forEach((p, i) => triangle(shell, tip, first[(i + 1) % around]!, p))
  sheet(shell, rows, true)
  cap(shell, rows.at(-1)!, end)        // the exhaust of the auxiliary power unit
  return closed(shell)
}

/** Four corners on the skin, as stations and turns; what is between them follows the skin. */
export type Patch = (u: number, v: number) => [station: number, turn: number]
type Corners = [Vec2, Vec2, Vec2, Vec2]
const between = ([a, b, c, d]: Corners, u: number, v: number): Vec2 => [0, 1].map((k) => lerp(lerp(a[k]!, b[k]!, u), lerp(d[k]!, c[k]!, u), v)) as Vec2
/** Corners as seen from the side: station and height above the middle. */
export const fromSide = (body: Body, corners: Corners): Patch => (u, v) => { const [s, z] = between(corners, u, v); return [s, body.turnAt(s, body.middle + z)] }
/** Corners as seen from the front: metres out from the middle, and height. */
export const fromFront = (body: Body, corners: Corners): Patch => (u, v) => {
  const [x, z] = between(corners, u, v), s = body.stationAt(x, body.middle + z)
  return [s, body.turnAt(s, body.middle + z)]
}
/** Its edge, for the picture. */
export function rim(patch: Patch, steps = 8): [number, number][] {
  const along = Array.from({ length: steps }, (_, i) => i / steps)
  return [...along.map((t) => patch(t, 0)), ...along.map((t) => patch(1, t)), ...along.map((t) => patch(1 - t, 1)), ...along.map((t) => patch(0, 1 - t))]
}
/** A plate of its own on the right-hand side, `proud` of the skin: glass keeps a sharp edge from close by. */
export function plate(body: Body, patch: Patch, proud: number, finish: Finish, across: number, down: number): Shell {
  const shell: Shell = [], point = (u: number, v: number): Point => {
    const [s, turn] = patch(u, v), [x, y, z] = body.at(s, turn), [, y2, z2] = body.at(s, turn + 0.004), [x3, y3, z3] = body.at(s + 0.02, turn), [x2] = body.at(s, turn + 0.004)
    const a: Vec3 = [x2 - x, y2 - y, z2 - z], b: Vec3 = [x3 - x, y3 - y, z3 - z], n: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], k = (proud / Math.hypot(...n)) * (n[0] < 0 ? -1 : 1)
    return { at: [x + n[0] * k, y + n[1] * k, z + n[2] * k], finish }
  }
  sheet(shell, Array.from({ length: down + 1 }, (_, j) => Array.from({ length: across + 1 }, (_, i) => point(i / across, j / down))))
  return facing(shell, [1, 0.3, 0.2])
}
