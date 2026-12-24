// Everything that is turned about an axis: nacelles, fans, wheels, struts; and boxes with an uneven shape.
import type { Vec3 } from '@msp-live/model'
import { add, cross, lerp, mul, sub, unit } from './parts.ts'
import { cap, closed, facing, quad, sheet } from './skin.ts'
import type { Finish, Point, Shell, Vec2 } from './skin.ts'

const { PI, cos, sin } = Math
/** `flat`: the share by which its lower half is lower than a circle. */
export type Turned = [along: number, radius: number, finish: Finish, flat?: number, teeth?: number]
type RoundPicture = (along: number, turn: number) => Vec2 // turn: 0 underneath, 1 on top

/** A profile turned about an axis through `at`; it begins and ends on the axis, so that it is closed. Each ring's
 * finish is that of the stretch before it. */
export function turned(at: Vec3, axis: 'y' | 'x', profile: Turned[], around: number, picture?: { finish: Finish; uv: RoundPicture }): Shell {
  const shell: Shell = [], ring = ([along, radius, , flat = 0, teeth = 0]: Turned, finish: Finish): Point[] => Array.from({ length: around }, (_, i): Point => {
    // The first point is at the bottom, so that a wheel touches the ground.
    const a = (i / around) * 2 * PI, out = -radius * sin(a), up = -radius * cos(a) * (cos(a) > 0 ? 1 - flat : 1)
    return { at: add(at, axis === 'y' ? [out, along - (i % 2) * teeth, up] : [along, out, up]), finish, ...(picture?.finish === finish ? { uv: picture.uv(along, 1 - Math.abs(1 - (2 * i) / around)) } : {}) }
  })
  for (let i = 1; i < profile.length; i++) {
    const { 2: finish } = profile[i]!, a = ring(profile[i - 1]!, finish), b = ring(profile[i]!, finish)
    sheet(shell, [a, b], true)
  }
  return closed(shell)
}
export function tube(from: Vec3, to: Vec3, radius: number, around: number, finish: Finish, end = radius): Shell {
  const shell: Shell = [], along = unit(sub(to, from)), u = unit(cross(along, Math.abs(along[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1])), v = cross(along, u)
  const ring = (at: Vec3, r: number): Point[] => Array.from({ length: around }, (_, i) => { const a = (i / around) * 2 * PI; return { at: add(at, add(mul(u, cos(a) * r), mul(v, sin(a) * r))), finish } })
  const a = ring(from, radius), b = ring(to, end)
  sheet(shell, [a, b], true)
  cap(shell, [...a].reverse()); cap(shell, b)
  return closed(shell)
}
/** A thin plate with four corners. */
export function slab(corners: [Vec3, Vec3, Vec3, Vec3], thick: number, finish: Finish): Shell {
  const shell: Shell = [], [a, b, , d] = corners, n = mul(unit(cross(sub(b, a), sub(d, a))), thick / 2), point = (at: Vec3): Point => ({ at, finish })
  const top = corners.map((c) => point(add(c, n))), under = corners.map((c) => point(sub(c, n)))
  quad(shell, top[0]!, top[1]!, top[2]!, top[3]!); quad(shell, under[3]!, under[2]!, under[1]!, under[0]!)
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(shell, top[j]!, top[i]!, under[i]!, under[j]!) }
  return closed(shell)
}
/** A long smooth body with pointed ends, such as a flap-track fairing: ellipses along a line. A `square` above 2 gives
 * them flatter sides. */
export function pod(stations: { at: Vec3; wide: number; high: number }[], around: number, finish: Finish, square = 2): Shell {
  const shell: Shell = [], bent = (v: number): number => Math.sign(v) * Math.abs(v) ** (2 / square)
  const rows = stations.map(({ at, wide, high }) => Array.from({ length: around }, (_, i): Point => { const a = (i / around) * 2 * PI; return { at: [at[0] + bent(sin(a)) * wide, at[1], at[2] + bent(cos(a)) * high], finish } }))
  sheet(shell, rows, true)
  cap(shell, [...rows[0]!].reverse()); cap(shell, rows.at(-1)!)
  return closed(shell)
}

// ---------------------------------------------------------------- engines

export interface EnginePlan {
  at: Vec3                             // the middle of the inlet
  radius: number; fan: number          // of the cowl at its widest, and of the fan
  cowl: number; core: number           // length of the cowl, and how far the hot nozzle and its cone reach behind it
  blades: number
  flat?: number                        // of the inlet, when the engine hangs low
  teeth?: number                       // how deep the end of the cowl is cut in teeth, for less noise
  nozzle?: number                      // the radius of the cowl's end, as a share; 0.8 if not given
}
export interface EngineLooks { cowl: Finish; lip: Finish; duct: Finish; dark: Finish; blade: Finish; spinner: Finish; mark: Finish; hot: Finish }
export function engine({ at, radius: r, fan, cowl, core, blades, flat = 0, teeth = 0, nozzle: share = 0.8 }: EnginePlan, looks: EngineLooks, around: number, detailed: boolean, uv: RoundPicture): Shell[] {
  const lipRadius = lerp(fan, r, 0.4), fanAt = -cowl * 0.24, exit = r * share
  // From the fan's hub out, forward along the duct, round the lip, back along the cowl, and into the fan's nozzle.
  const lip = (detailed ? [160, 130, 100, 70, 40, 15, 0] : [140, 90, 30]).map((deg): Turned => { const a = (deg * PI) / 180; return [0.13 * (sin(a) - 1), lipRadius + 0.075 * cos(a), looks.lip, flat] })
  const outer: [number, number][] = detailed ? [[0.12, 0.985], [0.2, 0.998], [0.3, 1], [0.42, 1], [0.56, 0.985], [0.7, lerp(share, 1, 0.725)], [0.85, lerp(share, 1, 0.425)], [1, share]] : [[0.16, 0.99], [0.38, 1], [0.65, lerp(share, 1, 0.8)], [1, share]]
  const profile: Turned[] = [
    [fanAt, 0, looks.dark], [fanAt, fan, looks.dark], ...(detailed ? [[fanAt * 0.55, fan * 0.985, looks.duct, flat * 0.4] as Turned] : []), [-0.2, fan * 0.965, looks.duct, flat * 0.8],
    ...lip, [-0.24, r * 0.965, looks.lip, flat],
    ...outer.map(([share, k]): Turned => [-cowl * share, r * k, looks.cowl, flat * Math.max(0, 1 - share * 1.1), detailed && share === 1 ? teeth : 0]),
    [-cowl, exit - 0.035, looks.dark, 0, detailed ? teeth : 0], ...(detailed ? [[-cowl * 0.8, exit - 0.07, looks.dark] as Turned] : []), [-cowl * 0.8, 0, looks.dark],
  ]
  const nozzle = Math.min(fan * 0.62, exit * 0.86), end = -cowl - core
  const middle = lerp(-cowl, end, 0.5), pipe: Turned[] = [[-cowl * 0.78, 0, looks.cowl], [-cowl * 0.78, nozzle * 1.19, looks.cowl], [-cowl, nozzle * 1.16, looks.cowl], [middle, nozzle, looks.hot]]
  const hot: Turned[] = [...pipe, ...(detailed ? [
    [middle, nozzle - 0.03, looks.dark], [lerp(-cowl, end, 0.35), nozzle * 0.66, looks.dark], [middle, nozzle * 0.62, looks.hot], [lerp(-cowl, end, 0.75), nozzle * 0.36, looks.hot], [end, 0.03, looks.hot], [end, 0, looks.hot],
  ] : [[middle, nozzle * 0.62, looks.dark], [end, 0, looks.hot]]) as Turned[]]
  const shells = [turned(at, 'y', profile, around, { finish: looks.cowl, uv: (along, turn) => uv(along / -cowl, turn) }), turned(at, 'y', hot, Math.max(8, around / 2))]
  const hub = fan * 0.31, nose = fanAt + fan * 0.62
  const cone: [number, number][] = [[fanAt, hub], [fanAt + fan * 0.16, hub * 0.86], [fanAt + fan * 0.38, hub * 0.52], [nose - 0.04, hub * 0.16]]
  shells.push(turned(at, 'y', [[fanAt, 0, looks.spinner], ...cone.map(([along, radius]): Turned => [along, radius, looks.spinner]), [nose, 0, looks.spinner]], detailed ? 20 : 6))
  if (detailed) shells.push(swirl(at, cone, looks.mark))
  if (detailed) for (let k = 0; k < blades; k++) shells.push(blade(at, fanAt, hub * 0.9, fan * 0.97, (k / blades) * 2 * PI, (2 * PI) / blades, looks.blade))
  return shells
}
// The white mark by which people on the ground see that the fan turns.
function swirl([x, y, z]: Vec3, cone: [number, number][], finish: Finish): Shell {
  const shell: Shell = [], steps = 10, rows = Array.from({ length: steps + 1 }, (_, i) => [0, 1].map((side): Point => {
    const t = 0.75 + (i / steps) * 1.9 + side * 0.22 * sin((PI * i) / steps), k = Math.min(cone.length - 2, Math.floor(t)), [y1, r1] = cone[k]!, [y2, r2] = cone[k + 1]!, r = lerp(r1, r2, t - k) + 0.012, a = (i / steps) * 4
    return { at: [x + sin(a) * r, y + lerp(y1, y2, t - k) + 0.006, z + cos(a) * r], finish }
  }))
  sheet(shell, rows)
  return facing(shell, [0, 1, 0])
}
// Twisted: nearly along the axis at the hub, nearly across it at the tip.
function blade([x, y, z]: Vec3, fanAt: number, from: number, to: number, turn: number, pitch: number, finish: Finish): Shell {
  const steps = 2, shell: Shell = [], rows = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, r = lerp(from, to, t), wide = pitch * (0.42 + 0.1 * t) * lerp(1, 0.95, t), deep = lerp(0.26, 0.1, t), lean = 0.1 * t * t
    const place = (side: -1 | 1, back: number): Point => { const a = turn + lean + side * wide; return { at: [x + sin(a) * r, y + fanAt + 0.05 + deep / 2 + (side * deep) / 2 - back, z + cos(a) * r], finish } }
    return [place(1, 0), place(-1, 0), place(-1, 0.015), place(1, 0.015)]
  })
  sheet(shell, rows, true)
  cap(shell, [...rows[0]!].reverse()); cap(shell, rows.at(-1)!)
  return closed(shell)
}

// ---------------------------------------------------------------- wheels

export interface WheelLooks { tyre: Finish; rim: Finish; hub: Finish }
export function wheel(at: Vec3, r: number, width: number, looks: WheelLooks, around: number, detailed: boolean): Shell {
  const w = width / 2, { tyre, rim, hub } = looks
  const side = (detailed ? [[w * 0.5, 0, hub], [w * 0.5, r * 0.16, hub], [w * 0.42, r * 0.2, rim], [w * 0.36, r * 0.44, rim], [w * 0.86, r * 0.54, rim], [w * 0.98, r * 0.62, tyre], [w, r * 0.76, tyre], [w * 0.88, r * 0.91, tyre], [w * 0.6, r * 0.985, tyre]]
    : [[w * 0.75, 0, rim], [w * 0.75, r * 0.54, rim], [w, r * 0.66, tyre], ...(around > 6 ? [[w * 0.8, r * 0.95, tyre]] : [])]) as Turned[]
  // A finish belongs to the stretch before its ring, so the second half takes that of the ring it comes from.
  const back = [...side].reverse().map(([along, radius], i, all): Turned => [-along, radius, i ? all[i - 1]![2] : tyre])
  return turned(at, 'x', [...side, [0, r, tyre], ...back], around)
}
