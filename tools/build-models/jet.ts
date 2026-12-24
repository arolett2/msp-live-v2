// Builds a detailed jet with engines under its wings, near and far, from one plan. Every measure is a public figure or
// was judged by eye from photographs; none comes from a drawing.
import type { Vec3 } from '@msp-live/model'
import { landingGear } from './gear.ts'
import type { GearPlan } from './gear.ts'
import { bodyShell, createBody, curve, fromFront, fromSide, plate } from './fuselage.ts'
import type { Body, BodyPlan } from './fuselage.ts'
import { liftingShell, onRib, ribBetween } from './lifting.ts'
import type { Rib } from './lifting.ts'
import { LOOKS, paintLivery, uvOf } from './livery.ts'
import { add, lerp, tan } from './parts.ts'
import { engine, pod, slab, tube } from './round.ts'
import type { Shape } from './shapes.ts'
import { both, openness, toMesh } from './skin.ts'
import type { Shell, Vec2 } from './skin.ts'

type Corners = [Vec2, Vec2, Vec2, Vec2]
interface Panel { station: number; z: number; wide: number; high: number } // its middle; z above the middle of the cabin
export interface JetPlan {
  span: number
  body: BodyPlan
  glass: { front: Corners; side: Corners[] } // the right-hand half: seen from the front, and from the side
  windows: { from: number; to: number; pitch: number; z: number; wide: number; high: number }
  doors: (Panel & { exit?: boolean })[]
  wing: {
    lead: number; side: number         // where its front meets the body: the station, and metres from the middle
    z: number                          // there, above the ground
    root: number; kink: [x: number, chord: number]; tip: number; half: number /* to where the winglet rises */; sweep: number; dihedral: number
    thick: [root: number, kink: number, tip: number]; twist: [root: number, kink: number, tip: number] // degrees
    winglet: { height: number; bend: number /* radius */; cant: number; sweep: number; top: number /* chord */ }
    flaps: { slats: number[]; from: number; split: number; to: number }; aileron: { from: number; to: number }; tracks: { x: number; length: number }[]
  }
  fairing: { ahead: number; behind: number; wide: number; high: number; z: number }
  engine: { x: number; clear: number; ahead: number; radius: number; fan: number; cowl: number; core: number; blades: number }
  fin: { lead: number; top: number; root: number; tip: number; sweep: number; fillet: number; statusFrom: number }
  plane: { lead: number; z: number; span: number; root: number; tip: number; sweep: number; dihedral: number }
  gear: GearPlan
}

// How finely each file is drawn. The two have the same measures and the same picture.
const NEAR = { near: true, around: 52, rings: 19, step: 1.05, ribs: 5, points: 13, bend: 7, engine: 40 }
const FAR = { near: false, around: 22, rings: 7, step: 2.8, ribs: 2, points: 5, bend: 3, engine: 14 }
type Detail = typeof NEAR
const RAD = Math.PI / 180

/** The right wing from inside the body to the end of the winglet; its widest point is at half the span. */
function wingRibs(plan: JetPlan, { ribs: between, bend: steps }: Detail): Rib[] {
  const { wing } = plan, { side, kink, winglet } = wing, xs = [side, kink[0], wing.half], profile = (of: readonly number[]) => (x: number): number => (x < kink[0] ? lerp(of[0]!, of[1]!, (x - side) / (kink[0] - side)) : lerp(of[1]!, of[2]!, (x - kink[0]) / (wing.half - kink[0])))
  const chord = profile([wing.root, kink[1], wing.tip]), thick = profile(wing.thick), twist = profile(wing.twist)
  const ribAt = (x: number): Rib => ({
    at: [x, plan.body.length / 2 - wing.lead - tan(wing.sweep) * (x - side), wing.z + tan(wing.dihedral) * (x - side)],
    chord: chord(x), thick: thick(x), camber: 0.018, twist: twist(x) * RAD, cant: wing.dihedral * RAD, along: 0,
  })
  const flat = [side - 0.9, ...xs.slice(1).flatMap((x, i) => Array.from({ length: between }, (_, k) => lerp(xs[i]!, x, k / between))), wing.half].map(ribAt)
  // The winglet: the wing bends up along an arc, then goes on straight; its front runs back all the way.
  let last = flat.at(-1)!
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
  // How far along, for the picture: metres of wing, not of span.
  let metres = 0
  const at = flat.map((rib, i) => { const before = flat[i - 1]; return (metres += before ? Math.hypot(rib.at[0] - before.at[0], rib.at[2] - before.at[2]) : 0) })
  return flat.map((rib, i) => ({ ...rib, along: at[i]! / metres }))
}
const ribAt = (ribs: Rib[], x: number): Rib => { const i = Math.max(1, ribs.findIndex((rib) => rib.at[0] >= x)), a = ribs[i - 1]!, b = ribs[i]!; return ribBetween(a, b, (x - a.at[0]) / (b.at[0] - a.at[0])) }

function wingShells(plan: JetPlan, ribs: Rib[], { near, points }: Detail): Shell[] {
  const shells = [liftingShell(ribs, points, LOOKS.pictured, uvOf.wing)]
  for (const { x, length } of plan.wing.tracks) { // the fairings over the rails of the flaps
    const rib = ribAt(ribs, x), front = 1 - (length * 0.72) / rib.chord, stations = near ? [0, 0.06, 0.18, 0.36, 0.56, 0.76, 0.92, 1] : [0, 0.15, 0.5, 0.85, 1]
    shells.push(pod(stations.map((t) => {
      const share = Math.min(1, front + (t * length) / rib.chord), [, y, z] = onRib(rib, share, 'lower'), past = Math.max(0, front * rib.chord + t * length - rib.chord), full = Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.09)) ** 0.7
      return { at: [x, y - past, z - 0.13 * full - past * 0.1], wide: 0.17 * full, high: 0.24 * full }
    }), near ? 12 : 6, LOOKS.grey))
  }
  return shells
}

function finShells(plan: JetPlan, body: Body, { near, points }: Detail): { fin: Shell; status: Shell } {
  const { fin } = plan, base = body.crownAt(fin.lead + fin.root * 0.5) - 0.25, high = fin.top - base
  const ribAt = (f: number): Rib => { // f: up the fin
    const up = f * high, fillet = fin.fillet * Math.max(0, 1 - up / 1.5) ** 2.2
    return { at: [0, body.length / 2 - fin.lead - tan(fin.sweep) * up + fillet, base + up], chord: lerp(fin.root, fin.tip, f) + fillet, thick: lerp(0.105, 0.095, f), camber: 0, twist: 0, cant: Math.PI / 2, along: f }
  }
  const tip = ribAt(1), top: Rib = { ...tip, at: add(tip.at, [0, -tip.chord * 0.12, 0]), chord: tip.chord * 0.86 }, split = fin.statusFrom
  const low = (near ? [0, 0.04, 0.08, 0.13, 0.19, 0.26, split] : [0, 0.1, 0.2, split]).map(ribAt), upper = [...(near ? [split, 0.7, 0.96] : [split, 0.95]).map(ribAt), top]
  return { fin: liftingShell(low, points, LOOKS.pictured, uvOf.fin), status: liftingShell(upper, points, LOOKS.white) }
}
function planeShell({ plane, body }: JetPlan, { points }: Detail): Shell {
  const out = plane.span / 2, ribAt = (x: number, cut = 0): Rib => {
    const t = x / out, chord = lerp(plane.root, plane.tip, t)
    return { at: [x, body.length / 2 - plane.lead - tan(plane.sweep) * x - cut * chord, plane.z + tan(plane.dihedral) * x], chord: chord * (1 - cut * 1.2), thick: 0.1, camber: -0.006, twist: 0, cant: plane.dihedral * RAD, along: t }
  }
  return liftingShell([ribAt(0.1), ribAt(out * 0.35), ribAt(out * 0.7), ribAt(out * 0.95), ribAt(out - 0.02, 0.16)], points, LOOKS.pictured, uvOf.plane)
}

function engineShells(plan: JetPlan, ribs: Rib[], detail: Detail): Shell[] {
  const { engine: e } = plan, z = e.clear + e.radius, lead = ribAt(ribs, e.x), front = lead.at[1] + e.ahead, { near } = detail
  const shells = engine({ at: [e.x, front, z], radius: e.radius, fan: e.fan, cowl: e.cowl, core: e.core, blades: e.blades }, { ...LOOKS, cowl: LOOKS.pictured, lip: LOOKS.metal, spinner: LOOKS.duct, mark: LOOKS.white }, detail.engine, near, uvOf.cowl)
  // The pylon: thin, from inside the cowl to inside the wing, further forward below than above.
  const top = onRib(lead, 0.12, 'lower')[2] + 0.12, foot = z + e.radius * 0.55, rib = (up: number, from: number, to: number, thick: number): Rib => ({ at: [e.x, from, up], chord: from - to, thick: thick / (from - to), camber: 0, twist: 0, cant: Math.PI / 2, along: 0 })
  shells.push(liftingShell([
    rib(foot, front - e.cowl * 0.3, front - e.cowl - e.core * 0.75, 0.4), rib(z + e.radius * 0.98, front - e.cowl * 0.4, front - e.cowl - e.core * 0.95, 0.42),
    rib(lerp(z + e.radius, top, 0.6), lead.at[1] + 0.75, lead.at[1] - lead.chord * 0.52, 0.4), rib(top, lead.at[1] + 0.02, lead.at[1] - lead.chord * 0.62, 0.36),
  ], near ? 9 : 5, LOOKS.white))
  if (near) {                          // the strake on the inner side, which keeps the wing's flow calm
    const a = 50 * RAD, at = (r: number, back: number): Vec3 => [e.x - Math.sin(a) * r, front - back, z + Math.cos(a) * r]
    shells.push(slab([at(e.radius * 0.95, 0.95), at(e.radius * 0.95, 1.95), at(e.radius * 1.2, 1.9), at(e.radius * 1.14, 1.5)], 0.03, LOOKS.white))
  }
  return shells
}

/** The belly's fairing, round the wing's roots and the wheels when they are up. */
function fairingShell({ fairing: f, wing, body }: JetPlan, near: boolean): Shell {
  const from = body.length / 2 - wing.lead + f.ahead, to = body.length / 2 - wing.lead - wing.root - f.behind, steps = near ? 18 : 8, grow = curve([0, 0.12, 0.3, 0.5, 0.68, 0.85, 1], [0.05, 0.62, 0.96, 1, 1, 0.74, 0.05])
  return pod(Array.from({ length: steps + 1 }, (_, i) => { const t = i / steps, k = grow(t); return { at: [0, lerp(from, to, t), f.z + (1 - k) * 0.25], wide: f.wide * lerp(0.55, 1, k), high: f.high * lerp(0.35, 1, k) } }), near ? 40 : 20, LOOKS.grey, 2.7)
}

/** Aerials, lights and probes. */
function smallShells(plan: JetPlan, body: Body): Shell[] {
  const { length } = body, y = (s: number): number => length / 2 - s, shells: Shell[] = []
  const aerial = (s: number, up: 1 | -1, high: number, chord: number): Shell => { const z = up > 0 ? body.crownAt(s) - 0.02 : body.at(s, 1)[2] + 0.02; return slab([[0, y(s), z], [0, y(s) - chord, z], [0, y(s) - chord * 1.25, z + up * high], [0, y(s) - chord * 0.6, z + up * high]], 0.035, LOOKS.white) }
  shells.push(aerial(7.6, 1, 0.32, 0.36), aerial(length * 0.63, 1, 0.32, 0.36), aerial(8.6, -1, 0.3, 0.34), aerial(length * 0.7, -1, 0.3, 0.34))
  shells.push(pod([0, 0.2, 0.5, 0.8, 1].map((t) => { const s = length * 0.4 + t * 0.9, full = Math.sin(Math.PI * (0.06 + t * 0.88)); return { at: [0, y(s), body.crownAt(s) - 0.01], wide: 0.13 * full, high: 0.09 * full } }), 8, LOOKS.white)) // the satellite navigation aerial
  for (const z of [body.crownAt(length * 0.46), plan.fairing.z - plan.fairing.high]) shells.push(pod([0, 0.3, 0.7, 1].map((t) => { const full = Math.sin(Math.PI * (0.1 + t * 0.8)); return { at: [0, y(length * 0.46 + t * 0.24), z], wide: 0.07 * full, high: 0.12 * full } }), 8, LOOKS.red))
  for (const [s, turn] of [[2.7, 0.62], [3.0, 0.68]] as const) { // pitot tubes
    const root = body.at(s, turn), out = add(root, [0.13, 0.02, -0.02])
    shells.push(...both(tube(root, out, 0.018, 6, LOOKS.steel)), ...both(tube(out, add(out, [0, 0.24, 0]), 0.018, 6, LOOKS.steel, 0.008)))
  }
  return shells
}

function build(plan: JetPlan, body: Body, detail: Detail): { body: Shell[]; status: Shell[]; gear: Shell[]; ribs: Rib[] } {
  const { near } = detail, ribs = wingRibs(plan, detail), { fin, status } = finShells(plan, body, detail), noseEnd = plan.body.nose.at(-1)![0], tailStart = body.length - plan.body.tail.at(-1)![0]
  const shells = [
    bodyShell(body, { noseEnd, tailStart, rings: detail.rings, step: detail.step, around: detail.around }, LOOKS.pictured, LOOKS.dark, uvOf.body(body.length)),
    fairingShell(plan, near), fin, ...both(planeShell(plan, detail)), ...wingShells(plan, ribs, detail).flatMap(both), ...engineShells(plan, ribs, detail).flatMap(both),
  ]
  if (near) shells.push(...smallShells(plan, body))
  // Also in the far file: in the picture alone the cockpit would fade from dark to grey just where the files change over.
  const panes = [fromFront(body, plan.glass.front), ...plan.glass.side.map((corners) => fromSide(body, corners))], [across, down] = near ? [6, 4] : [3, 2]
  shells.push(...panes.flatMap((pane) => both(plate(body, pane, 0.014, LOOKS.glass, across!, down!))))
  return { body: shells, status: [status], gear: landingGear(plan.gear, body, (x, y) => { const rib = ribAt(ribs, x), share = Math.max(0.05, Math.min(0.95, (rib.at[1] - y) / rib.chord)); return onRib(rib, share, 'lower')[2] + 0.12 }, near), ribs }
}

/** The near file and the far one, and the picture that both use. */
export function jet(plan: JetPlan): Shape {
  const body = createBody(plan.body), length = body.length
  // A published span counts the winglets, so the wing ends as much earlier as they lean out.
  const reach = Math.max(...liftingShell(wingRibs(plan, NEAR), NEAR.points, LOOKS.pictured).map(({ at }) => at[0]))
  const exact: JetPlan = { ...plan, wing: { ...plan.wing, half: plan.wing.half + plan.span / 2 - reach } }
  const [near, far] = [build(exact, body, NEAR), build(exact, body, FAR)], inAir = openness([...far.body, ...far.status]), onWheels = openness([...far.body, ...far.gear])
  const meshes = ({ body, status, gear }: typeof near) => ({ body: toMesh(body, inAir), status: toMesh(status, inAir), gear: toMesh(gear, onWheels) })
  const tip = ribAt(near.ribs, exact.wing.half), { gear } = plan, y = (s: number): number => length / 2 - s
  return {
    length, span: plan.span, ...meshes(near), far: meshes(far), picture: paintLivery(exact, body, (x) => ribAt(near.ribs, x).along),
    wheels: [{ at: [gear.track / 2, y(gear.main), 0], main: true }, { at: [-gear.track / 2, y(gear.main), 0], main: true }, { at: [0, y(gear.nose), 0], main: false }],
    lights: {
      leftWing: [-tip.at[0], tip.at[1], tip.at[2]], rightWing: tip.at, tail: body.at(length, 0.5).map((v, i) => (i ? v : 0)) as Vec3,
      beacon: [0, y(length * 0.46), body.crownAt(length * 0.46) + 0.1], landing: [0, y(gear.nose) + 0.4, gear.noseR * 2 + 0.7],
    },
  }
}
