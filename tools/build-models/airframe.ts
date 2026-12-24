// What every aircraft with wings has: the plan of its body, wing and tail, and the skins of the wing and the tail.
import type { Vec3 } from '@msp-live/model'
import { frontOf } from './fuselage.ts'
import type { Body, BodyPlan } from './fuselage.ts'
import { liftingShell, onRib, ribBetween } from './lifting.ts'
import type { Rib } from './lifting.ts'
import { LOOKS, uvOf } from './livery.ts'
import { add, lerp, tan } from './parts.ts'
import { pod } from './round.ts'
import type { Shell, Vec2 } from './skin.ts'

type Corners = [Vec2, Vec2, Vec2, Vec2]
export interface Winglet { height: number; bend: number /* radius */; cant: number; sweep: number; top: number /* chord */; lower?: { height: number; cant: number; chord: number } /* a second one, downwards */ }
interface Windows { from: number; to: number; pitch: number; z: number; wide: number; high: number }
interface Panel { station: number; z: number; wide: number; high: number } // its middle; z above the middle of the cabin
/** What every aircraft with wings has. */
export interface Airframe {
  span: number
  body: BodyPlan
  glass: { front: Corners; side: Corners[]; mask?: boolean /* black round the panes */ } // the right-hand half: seen from the front, and from the side
  windows: Windows; upperWindows?: Windows
  doors: (Panel & { exit?: boolean })[]
  wing: {
    lead: number; side: number         // where its front meets the body: the station, and metres from the middle
    z: number                          // there, above the ground
    root: number; kink: [x: number, chord: number]; tip: number; half: number /* to where the winglet rises */; sweep: number; dihedral: number
    thick: [root: number, kink: number, tip: number]; twist: [root: number, kink: number, tip: number] // degrees
    winglet?: Winglet
    plain?: boolean                    // white, without slats
    flaps: { slats: number[]; from: number; split: number; to: number }; aileron: { from: number; to: number }; tracks: { x: number; length: number }[]
  }
  fin: { lead: number; top: number; root: number; tip: number; sweep: number; fillet: number; statusFrom: number
    dorsal?: number                    // the fillet is a straight fin of its own, this high
    foot?: number }                    // where it begins, if not on the body
  plane: { lead: number; z: number; span: number; root: number; tip: number; sweep: number; dihedral: number; bullet?: number /* the length of the fairing where it crosses the fin's top */ }
}

// How finely each file is drawn. The two have the same measures and the same picture.
export const NEAR = { near: true, around: 48, rings: 19, step: 1.05, ribs: 5, points: 12, bend: 7, engine: 40 }
export const FAR = { near: false, around: 20, rings: 7, step: 2.8, ribs: 2, points: 5, bend: 3, engine: 14 }
export type Detail = typeof NEAR
export const RAD = Math.PI / 180

/** The right wing from inside the body to the end of the winglet; its widest point is at half the span. */
export function wingRibs(plan: Pick<Airframe, 'body' | 'wing'>, { ribs: between, bend: steps }: Detail): Rib[] {
  const { wing } = plan, { side, kink, winglet } = wing, xs = [side, kink[0], wing.half], profile = (of: readonly number[]) => (x: number): number => (x < kink[0] ? lerp(of[0]!, of[1]!, (x - side) / (kink[0] - side)) : lerp(of[1]!, of[2]!, (x - kink[0]) / (wing.half - kink[0])))
  const chord = profile([wing.root, kink[1], wing.tip]), thick = profile(wing.thick), twist = profile(wing.twist)
  const ribAt = (x: number): Rib => ({
    at: [x, frontOf(plan.body) - wing.lead - tan(wing.sweep) * (x - side), wing.z + tan(wing.dihedral) * (x - side)],
    chord: chord(x), thick: thick(x), camber: 0.018, twist: twist(x) * RAD, cant: wing.dihedral * RAD, along: 0,
  })
  const flat = [side - 0.9, ...xs.slice(1).flatMap((x, i) => Array.from({ length: between }, (_, k) => lerp(xs[i]!, x, k / between))), wing.half].map(ribAt)
  let last = flat.at(-1)!
  if (!winglet) {                      // a plain tip, cut back at its front
    flat.push({ ...last, at: add(last.at, [0.18, -last.chord * 0.2, 0.01]), chord: last.chord * 0.75, thick: 0.08 })
    return measured(flat)
  }
  // The winglet: the wing bends up along an arc, then goes on straight; its front runs back all the way.
  const arc = (winglet.cant - wing.dihedral) * RAD, risen = winglet.bend * (Math.cos(wing.dihedral * RAD) - Math.cos(winglet.cant * RAD)), straight = (winglet.height - risen) / Math.sin(winglet.cant * RAD), whole = winglet.bend * arc + straight
  let gone = 0
  const step = (length: number, cant: number, next: number): void => {
    gone += length
    const share = gone / whole, lean = tan(lerp(wing.sweep, winglet.sweep, Math.min(1, share * 3)))
    last = { ...last, at: add(last.at, [Math.cos(cant) * length, -lean * length, Math.sin(cant) * length]), chord: lerp(wing.tip, winglet.top, share ** 0.8), thick: lerp(wing.thick[2], 0.09, share), twist: lerp(wing.twist[2] * RAD, 0, share), cant: next }
    flat.push(last)
  }
  for (let i = 1; i <= steps; i++) { const next = wing.dihedral * RAD + (arc * i) / steps; step((winglet.bend * arc) / steps, next - arc / steps / 2, next) }
  for (const share of steps > 4 ? [0.3, 0.6, 0.9, 1] : [0.9, 1]) { const from = whole - straight; step(from + straight * share - gone, winglet.cant * RAD, winglet.cant * RAD) }
  const end = flat.at(-1)!             // the tip is cut back, not square
  flat[flat.length - 1] = { ...end, at: add(end.at, [0, -end.chord * 0.22, 0]), chord: end.chord * 0.72 }
  return measured(flat)
}
/** How far along each rib is, for the picture: metres of wing, not of span. */
function measured(ribs: Rib[]): Rib[] {
  let metres = 0
  const at = ribs.map((rib, i) => { const before = ribs[i - 1]; return (metres += before ? Math.hypot(rib.at[0] - before.at[0], rib.at[2] - before.at[2]) : 0) })
  return ribs.map((rib, i) => ({ ...rib, along: at[i]! / metres }))
}
export const ribAt = (ribs: Rib[], x: number): Rib => { const i = Math.max(1, ribs.findIndex((rib) => rib.at[0] >= x)), a = ribs[i - 1]!, b = ribs[i]!; return ribBetween(a, b, (x - a.at[0]) / (b.at[0] - a.at[0])) }

export function wingShells(plan: Pick<Airframe, 'body' | 'wing'>, ribs: Rib[], { near, points }: Detail): Shell[] {
  const shells = [liftingShell(ribs, points, LOOKS.pictured, uvOf.wing)], lower = plan.wing.winglet?.lower
  if (lower) {
    const root = ribAt(ribs, plan.wing.half - 0.02), cant = -lower.cant * RAD, blade = (t: number, chord: number): Rib => {
      const out = (t * lower.height) / Math.sin(-cant)
      return { at: add(root.at, [Math.cos(cant) * out, -root.chord * (0.22 + 0.62 * t), Math.sin(cant) * out - 0.02]), chord, thick: 0.09, camber: 0, twist: 0, cant, along: 0 }
    }
    shells.push(liftingShell([blade(0, root.chord * 0.7), blade(0.5, lerp(root.chord * 0.7, lower.chord, 0.6)), blade(1, lower.chord)], points, LOOKS.white))
  }
  for (const { x, length } of plan.wing.tracks) { // the fairings over the rails of the flaps
    const rib = ribAt(ribs, x), size = Math.min(1, 0.3 + length * 0.28), front = 1 - (length * 0.72) / rib.chord, stations = near ? [0, 0.06, 0.18, 0.36, 0.56, 0.76, 0.92, 1] : [0, 0.3, 0.7, 1]
    shells.push(pod(stations.map((t) => {
      const share = Math.min(1, front + (t * length) / rib.chord), [, y, z] = onRib(rib, share, 'lower'), past = Math.max(0, front * rib.chord + t * length - rib.chord), full = Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.09)) ** 0.7
      return { at: [x, y - past, z - 0.13 * full * size - past * 0.1], wide: 0.17 * full * size, high: 0.24 * full * size }
    }), near ? 12 : 6, LOOKS.grey))
  }
  return shells
}

export function finShells(plan: Pick<Airframe, 'fin'>, body: Body, { near, points }: Detail): { fin: Shell; status: Shell } {
  const { fin } = plan, base = fin.foot ?? body.crownAt(fin.lead + fin.root * 0.5) - 0.25, high = fin.top - base
  const ribAt = (f: number): Rib => { // f: up the fin
    const up = f * high, fillet = fin.fillet * (fin.dorsal ? Math.max(0, 1 - up / fin.dorsal) : Math.max(0, 1 - up / 1.5) ** 2.2)
    return { at: [0, body.front - fin.lead - tan(fin.sweep) * up + fillet, base + up], chord: lerp(fin.root, fin.tip, f) + fillet, thick: lerp(0.105, 0.095, f), camber: 0, twist: 0, cant: Math.PI / 2, along: f }
  }
  const tip = ribAt(1), top: Rib = { ...tip, at: add(tip.at, [0, -tip.chord * 0.12, 0]), chord: tip.chord * 0.86 }, split = fin.statusFrom
  const kink = fin.dorsal ? fin.dorsal / high : 0, low = (kink ? [0, kink * 0.5, kink, lerp(kink, split, 0.5), split] : near ? [0, 0.04, 0.08, 0.13, 0.19, 0.26, split] : [0, 0.1, 0.2, split]).map(ribAt), upper = [...(near ? [split, 0.7, 0.96] : [split, 0.95]).map(ribAt), top]
  return { fin: liftingShell(low, points, LOOKS.pictured, uvOf.fin), status: liftingShell(upper, points, LOOKS.white) }
}
export function planeShell({ plane, body }: Pick<Airframe, 'plane' | 'body'>, { points }: Detail): Shell {
  const out = plane.span / 2, ribAt = (x: number, cut = 0): Rib => {
    const t = x / out, chord = lerp(plane.root, plane.tip, t)
    return { at: [x, frontOf(body) - plane.lead - tan(plane.sweep) * x - cut * chord, plane.z + tan(plane.dihedral) * x], chord: chord * (1 - cut * 1.2), thick: 0.1, camber: -0.006, twist: 0, cant: plane.dihedral * RAD, along: t }
  }
  return liftingShell([ribAt(0.1), ribAt(out * 0.35), ribAt(out * 0.7), ribAt(out * 0.95), ribAt(out - 0.02, 0.16)], points, LOOKS.pictured, uvOf.plane)
}
