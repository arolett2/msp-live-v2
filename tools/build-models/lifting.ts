// Wings, tailplanes, fins, winglets and pylons: one skin through ribs, each with a real aerofoil.
import type { Vec3 } from '@msp-live/model'
import { lerp } from './parts.ts'
import { cap, closed, quad, sheet } from './skin.ts'
import type { Finish, Point, Shell, Vec2 } from './skin.ts'

const { PI, cos, sin } = Math
export interface Rib {
  at: Vec3; chord: number              // the leading edge
  thick: number; camber: number        // shares of the chord
  twist: number                        // radians, nose up
  cant: number                         // radians: 0 lies flat, a quarter turn stands up
  along: number                        // 0 to 1, in the picture
}
/** Where a rib's place is in the picture. */
export type RibPicture = (along: number, share: number, side: 'upper' | 'lower') => Vec2

const lift = (x: number, camber: number): number => { const p = 0.55; return camber * (x < p ? (2 * p * x - x * x) / p ** 2 : (1 - 2 * p + 2 * p * x - x * x) / (1 - p) ** 2) }
const half = (x: number, thick: number): number => 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4) + 0.0016 * x
/** A place on a rib: `share` of the chord from the front, `proud` metres off the skin. */
export function onRib({ at, chord, thick, camber, twist, cant }: Rib, share: number, side: 'upper' | 'lower', proud = 0): Vec3 {
  const up = (lift(share, camber) + (side === 'upper' ? 1 : -1) * half(share, thick)) * chord + (side === 'upper' ? proud : -proud), aft = share * chord
  const back = aft * cos(twist) - up * sin(twist), out = up * cos(twist) - aft * sin(twist)
  return [at[0] - out * sin(cant), at[1] - back, at[2] + out * cos(cant)]
}
export const ribBetween = (a: Rib, b: Rib, t: number): Rib => ({
  at: [0, 1, 2].map((k) => lerp(a.at[k]!, b.at[k]!, t)) as Vec3, chord: lerp(a.chord, b.chord, t), thick: lerp(a.thick, b.thick, t), camber: lerp(a.camber, b.camber, t),
  twist: lerp(a.twist, b.twist, t), cant: lerp(a.cant, b.cant, t), along: lerp(a.along, b.along, t),
})
/** Closed. `points`: on each side of a rib, close together at the front, where it bends most. */
export function liftingShell(ribs: Rib[], points: number, finish: Finish, picture?: RibPicture): Shell {
  const shell: Shell = [], shares = Array.from({ length: points + 1 }, (_, i) => lerp(1 - cos(((i / points) * PI) / 2), i / points, 0.25))
  const row = (rib: Rib, side: 'upper' | 'lower'): Point[] => shares.map((share) => ({ at: onRib(rib, share, side), finish, ...(picture ? { uv: picture(rib.along, share, side) } : {}) }))
  const upper = ribs.map((rib) => row(rib, 'upper')), lower = ribs.map((rib) => row(rib, 'lower').reverse())
  sheet(shell, upper); sheet(shell, lower)
  for (let i = 1; i < ribs.length; i++) quad(shell, upper[i - 1]!.at(-1)!, lower[i - 1]![0]!, lower[i]![0]!, upper[i]!.at(-1)!) // the blunt trailing edge
  for (const i of [0, ribs.length - 1]) { const ring = [...upper[i]!, ...lower[i]!.slice(0, -1)]; cap(shell, i ? ring : ring.reverse()) }
  return closed(shell)
}
