// Builds a detailed airliner, near and far, from one plan. Every measure is a public figure or
// was judged by eye from photographs; none comes from a drawing.
import type { Vec3 } from '@msp-live/model'
import { landingGear } from './gear.ts'
import type { GearPlan } from './gear.ts'
import { FAR, NEAR, RAD, finShells, planeShell, ribAt, wingRibs, wingShells } from './airframe.ts'
import type { Airframe, Detail } from './airframe.ts'
import { bodyShell, createBody, curve, fromFront, fromSide, frontOf, plate } from './fuselage.ts'
import type { Body } from './fuselage.ts'
import { liftingShell, onRib } from './lifting.ts'
import type { Rib } from './lifting.ts'
import { LOOKS, paintLivery, uvOf } from './livery.ts'
import { Mesh, add, disc, lerp } from './parts.ts'
import { engine, pod, slab, tube } from './round.ts'
import type { Shape } from './shapes.ts'
import { both, openness, toMesh } from './skin.ts'
import type { Shell } from './skin.ts'

export interface Engine {
  x: number; clear: number /* above the ground */; ahead: number /* of the wing */; radius: number; fan: number; cowl: number; core: number; blades: number; flat?: number; nozzle?: number; teeth?: number
  propeller?: number                   // its radius; the engine is then a slim pod, and `cowl` the length of that
  rear?: { station: number; z: number } // not under the wing: its inlet and height; beside the body, or in the tail if x is 0
}
export interface JetPlan extends Airframe {
  fairing: { ahead: number; behind: number; wide: number; high: number; z: number; above?: boolean /* over the body, for a high wing */ }
  engines: Engine[]
  gear: GearPlan
}
/** Long bodies get longer pieces, and those with four engines rounder numbers too, so that every file stays small enough. */
const fitting = (plan: JetPlan, base: Detail): Detail => ({
  ...base, step: Math.max(base.step, plan.body.length / (base.near ? 40 : 18)),
  ...(plan.engines.length > 1 && plan.engines.every((e) => e.x) ? base.near ? { around: 40, engine: 20 } : { around: 16, engine: 8, points: 4 } : {}),
})

/** The right-hand one of a pair, or the one in the tail. */
function engineShells(plan: JetPlan, e: Engine, body: Body, ribs: Rib[], detail: Detail): Shell[] {
  if (e.rear) return rearEngine(e, e.rear, body, detail)
  if (e.propeller) return propellerEngine(e, ribs, detail)
  const z = e.clear + e.radius * (1 - (e.flat ?? 0)), lead = ribAt(ribs, e.x), front = lead.at[1] + e.ahead, { near } = detail
  const shells = nacelle(e, [e.x, front, z], detail)
  // The pylon: thin, from inside the cowl to inside the wing, further forward below than above.
  const top = onRib(lead, 0.12, 'lower')[2] + 0.12, foot = z + e.radius * 0.55, rib = (up: number, from: number, to: number, thick: number): Rib => ({ at: [e.x, from, up], chord: from - to, thick: thick / (from - to), camber: 0, twist: 0, cant: Math.PI / 2, along: 0 })
  shells.push(liftingShell([
    rib(foot, front - e.cowl * 0.3, front - e.cowl - e.core * 0.75, 0.4), rib(z + e.radius * 0.98, front - e.cowl * 0.4, front - e.cowl - e.core * 0.95, 0.42),
    ...(near ? [rib(lerp(z + e.radius, top, 0.6), lead.at[1] + 0.75, lead.at[1] - lead.chord * 0.52, 0.4)] : []), rib(top, lead.at[1] + 0.02, lead.at[1] - lead.chord * 0.62, 0.36),
  ], near ? 9 : 4, LOOKS.white))
  if (near) {                          // the strake on the inner side, which keeps the wing's flow calm
    const a = 50 * RAD, at = (r: number, back: number): Vec3 => [e.x - Math.sin(a) * r, front - back, z + Math.cos(a) * r]
    shells.push(slab([at(e.radius * 0.95, 0.95), at(e.radius * 0.95, 1.95), at(e.radius * 1.2, 1.9), at(e.radius * 1.14, 1.5)], 0.03, LOOKS.white))
  }
  return shells
}

const nacelle = (e: Engine, at: Vec3, detail: Detail): Shell[] => engine({ ...e, at }, { ...LOOKS, cowl: LOOKS.pictured, lip: LOOKS.metal, spinner: LOOKS.duct, mark: LOOKS.white }, detail.engine, detail.near, uvOf.cowl)
function rearEngine(e: Engine, { station, z }: { station: number; z: number }, body: Body, detail: Detail): Shell[] {
  const front = body.front - station, middle = station + e.cowl * 0.5, shells = nacelle(e, [e.x, front, z], detail), points = detail.near ? 9 : 5
  const rib = (at: Vec3, chord: number, cant: number): Rib => ({ at, chord, thick: 0.13, camber: 0, twist: 0, cant, along: 0 })
  if (e.x) { // a stub wing holds it
    const side = body.at(middle, body.turnAt(middle, z))[0], chord = e.cowl * 0.72
    shells.push(liftingShell([rib([side - 0.35, front - e.cowl * 0.24, z + 0.05], chord * 1.12, 0), rib([e.x - e.radius * 0.7, front - e.cowl * 0.26, z], chord, 0)], points, LOOKS.white))
  } else shells.push(liftingShell([rib([0, front - e.cowl * 0.1, body.crownAt(middle) - 0.6], e.cowl * 0.86, Math.PI / 2), rib([0, front - e.cowl * 0.12, z - e.radius * 0.6], e.cowl * 0.8, Math.PI / 2)], points, LOOKS.white))
  return shells
}

/** A slim pod under the wing, with an air intake under its nose, a spinner, and the wheels' bay in its rear half. */
function propellerEngine(e: Engine, ribs: Rib[], { near }: Detail): Shell[] {
  const [x, y, z] = propellerAt(e, ribs), r = e.radius, grow = curve([0, 0.03, 0.1, 0.25, 0.55, 0.8, 1], [0.6, 0.74, 0.9, 1, 1, 0.72, 0.12]), steps = near ? 14 : 7, around = near ? 28 : 12
  const at = (t: number): { at: Vec3; wide: number; high: number } => ({ at: [x, y - 0.12 - t * e.cowl, z + 0.18 * t], wide: r * 0.86 * grow(t), high: r * 1.1 * grow(t) })
  return [
    pod(Array.from({ length: steps + 1 }, (_, i) => at((i / steps) ** 1.3)), around, LOOKS.white, 2.4),
    pod((near ? [0, 0.1, 0.35, 0.7, 1] : [0, 0.4, 1]).map((t) => ({ at: [x, y + 0.5 - t * 0.62, z], wide: 0.03 + r * 0.44 * Math.sqrt(t), high: 0.03 + r * 0.44 * Math.sqrt(t) })), near ? 20 : 8, LOOKS.duct),
    pod([0, 0.3, 1].map((t) => ({ at: [x, y - 0.2 - t * 1.7, z - r * (0.98 - 0.12 * t)], wide: r * 0.42, high: r * (0.26 - 0.14 * t) })), near ? 16 : 8, LOOKS.white),
    pod([0, 1].map((t) => ({ at: [x, y - 0.17 - t * 0.04, z - r * 0.98], wide: r * 0.32, high: r * 0.17 })), near ? 16 : 8, LOOKS.dark),
    tube([x + r * 0.62, y - e.cowl * 0.42, z + r * 0.2], [x + r * 1.02, y - e.cowl * 0.56, z + r * 0.24], r * 0.2, near ? 14 : 6, LOOKS.hot),
  ]
}
const propellerAt = (e: Engine, ribs: Rib[]): Vec3 => [e.x, ribAt(ribs, e.x).at[1] + e.ahead, e.clear + e.propeller!]

/** The belly's fairing, round the wing's roots and the wheels when they are up. */
function fairingShell({ fairing: f, wing, body }: JetPlan, near: boolean): Shell {
  const front = frontOf(body), from = front - wing.lead + f.ahead, to = front - wing.lead - wing.root - f.behind, steps = near ? 18 : 6, grow = curve([0, 0.12, 0.3, 0.5, 0.68, 0.85, 1], [0.05, 0.62, 0.96, 1, 1, 0.74, 0.05])
  return pod(Array.from({ length: steps + 1 }, (_, i) => { const t = i / steps, k = grow(t); return { at: [0, lerp(from, to, t), f.z + (1 - k) * (f.above ? -0.25 : 0.25)], wide: f.wide * lerp(0.55, 1, k), high: f.high * lerp(0.35, 1, k) } }), near ? 40 : 16, f.above ? LOOKS.white : LOOKS.grey, 2.7)
}

/** The fairing on top of the fin of a T-tail. */
function bulletShell({ plane: { lead, z, root, bullet }, body }: JetPlan, near: boolean): Shell[] {
  if (!bullet) return []
  const front = frontOf(body) - lead + (bullet - root) * 0.55
  return [pod((near ? [0, 0.08, 0.25, 0.5, 0.75, 1] : [0, 0.2, 0.55, 1]).map((t) => { const full = Math.sin(Math.PI * (0.04 + t * 0.93)) ** 0.6; return { at: [0, front - t * bullet, z + 0.02], wide: bullet * 0.055 * full, high: bullet * 0.075 * full } }), near ? 14 : 8, LOOKS.white)]
}

/** Aerials, lights and probes. */
function smallShells(plan: JetPlan, body: Body): Shell[] {
  const { length } = body, y = (s: number): number => body.front - s, shells: Shell[] = [], k = Math.min(1, length / 32)
  const aerial = (s: number, up: 1 | -1, high: number, chord: number): Shell => { const z = up > 0 ? body.crownAt(s) - 0.02 : body.at(s, 1)[2] + 0.02; return slab([[0, y(s), z], [0, y(s) - chord * k, z], [0, y(s) - chord * 1.25 * k, z + up * high * k], [0, y(s) - chord * 0.6 * k, z + up * high * k]], 0.035, LOOKS.white) }
  shells.push(aerial(Math.min(7.6, length * 0.22), 1, 0.32, 0.36), aerial(length * 0.63, 1, 0.32, 0.36), aerial(Math.min(8.6, length * 0.25), -1, 0.3, 0.34), aerial(length * 0.7, -1, 0.3, 0.34))
  shells.push(pod([0, 0.2, 0.5, 0.8, 1].map((t) => { const s = length * 0.4 + t * 0.9, full = Math.sin(Math.PI * (0.06 + t * 0.88)); return { at: [0, y(s), body.crownAt(s) - 0.01], wide: 0.13 * full, high: 0.09 * full } }), 8, LOOKS.white)) // the satellite navigation aerial
  const under = plan.wing.lead + plan.wing.root * 0.45, { fairing: f } = plan // the red lights, on top and underneath
  for (const [s, z] of [[length * 0.46, Math.max(body.crownAt(length * 0.46), f.above ? f.z + f.high : 0)], [under, f.above ? body.at(under, 1)[2] : f.z - f.high]] as const) shells.push(pod([0, 0.3, 0.7, 1].map((t) => { const full = Math.sin(Math.PI * (0.1 + t * 0.8)); return { at: [0, y(s + t * 0.24), z], wide: 0.07 * full, high: 0.12 * full } }), 8, LOOKS.red))
  for (const [s, turn] of [[0.44, 0.62], [0.48, 0.68]] as const) { // pitot tubes
    const root = body.at(s * Math.min(6.2, plan.body.nose.at(-1)![0]), turn), out = add(root, [0.13, 0.02, -0.02])
    shells.push(...both(tube(root, out, 0.018, 6, LOOKS.steel)), ...both(tube(out, add(out, [0, 0.24, 0]), 0.018, 6, LOOKS.steel, 0.008)))
  }
  return shells
}

function build(plan: JetPlan, body: Body, detail: Detail): { body: Shell[]; status: Shell[]; gear: Shell[]; ribs: Rib[] } {
  const { near } = detail, ribs = wingRibs(plan, detail), { fin, status } = finShells(plan, body, detail), noseEnd = plan.body.nose.at(-1)![0], rings = Math.max(detail.rings, Math.min(near ? 28 : 8, Math.round((detail.rings * noseEnd) / 9))), tailStart = body.length - plan.body.tail.at(-1)![0]
  const shells = [
    bodyShell(body, { noseEnd, tailStart, rings, step: detail.step, around: detail.around }, LOOKS.pictured, LOOKS.dark, uvOf.body(body.length)),
    fairingShell(plan, near), fin, ...both(planeShell(plan, detail)), ...wingShells(plan, ribs, detail).flatMap(both), ...plan.engines.flatMap((e) => { const shells = engineShells(plan, e, body, ribs, detail); return e.x ? shells.flatMap(both) : shells }),
  ]
  shells.push(...bulletShell(plan, near))
  if (near) shells.push(...smallShells(plan, body))
  // Also in the far file: in the picture alone the cockpit would fade from dark to grey just where the files change over.
  const panes = [fromFront(body, plan.glass.front), ...plan.glass.side.map((corners) => fromSide(body, corners))], [across, down] = near ? [6, 4] : [3, 2]
  shells.push(...panes.flatMap((pane) => both(plate(body, pane, 0.014, LOOKS.glass, across!, down!))))
  return { body: shells, status: [status], gear: landingGear(plan.gear, body, (x, y) => { const rib = ribAt(ribs, x), share = Math.max(0.05, Math.min(0.95, (rib.at[1] - y) / rib.chord)); return plan.engines[0]?.propeller ? propellerAt(plan.engines[0], ribs)[2] - 0.3 : x < plan.wing.side ? plan.fairing.z - plan.fairing.high * 0.6 : onRib(rib, share, 'lower')[2] + 0.12 }, near), ribs }
}

/** The near file and the far one, and the picture that both use. */
export function jet(plan: JetPlan): Shape {
  const body = createBody(plan.body), length = body.length
  // A published span counts the winglets, so the wing ends as much earlier as they lean out.
  const reach = Math.max(...wingShells(plan, wingRibs(plan, NEAR), NEAR).flat().map(({ at }) => at[0]))
  // So does a length the tail, if that reaches further back than the body.
  const { fin, status } = finShells(plan, body, NEAR), back = plan.body.over ? body.front + Math.min(...[fin, status, planeShell(plan, NEAR), ...bulletShell(plan, true)].flat().map(({ at }) => at[1])) : 0
  const exact: JetPlan = { ...plan, wing: { ...plan.wing, half: plan.wing.half + plan.span / 2 - reach }, fin: { ...plan.fin, lead: plan.fin.lead + back }, plane: { ...plan.plane, lead: plan.plane.lead + back } }
  const [near, far] = [build(exact, body, fitting(plan, NEAR)), build(exact, body, fitting(plan, FAR))], inAir = openness([...far.body, ...far.status]), onWheels = openness([...far.body, ...far.gear])
  const meshes = ({ body, status, gear }: typeof near) => ({ body: toMesh(body, inAir), status: toMesh(status, inAir), gear: toMesh(gear, onWheels) })
  const propellers = new Mesh()
  for (const e of plan.engines) if (e.propeller) for (const side of [1, -1]) { const [x, y, z] = propellerAt(e, near.ribs); disc(propellers, [side * x, y + 0.1, z], e.propeller, LOOKS.dark.colour, 28) }
  const turning = propellers.indices.length > 0 ? { propellers } : {}
  const tip = ribAt(near.ribs, Math.max(exact.wing.half, plan.span * 0.46)), { gear } = plan, y = (s: number): number => body.front - s
  return {
    length: length + (plan.body.over ?? 0), span: plan.span, ...meshes(near), ...turning, far: { ...meshes(far), ...turning }, picture: paintLivery(exact, body, (x) => ribAt(near.ribs, x).along),
    wheels: [
      ...[1, -1].map((side) => ({ at: [(side * gear.track) / 2, y(gear.main), 0] as Vec3, main: true })),
      ...(gear.body ? (gear.body.x ? [1, -1] : [0]).map((side) => ({ at: [side * gear.body!.x, y(gear.body!.station), 0] as Vec3, main: true })) : []),
      { at: [0, y(gear.nose), 0], main: false },
    ],
    lights: {
      leftWing: [-tip.at[0], tip.at[1], tip.at[2]], rightWing: tip.at, tail: body.at(length, 0.5).map((v, i) => (i ? v : 0)) as Vec3,
      beacon: [0, y(length * 0.46), Math.max(body.crownAt(length * 0.46), plan.fairing.above ? plan.fairing.z + plan.fairing.high : 0) + 0.1], landing: [0, y(gear.nose) + 0.4, gear.noseR * 2 + 0.7],
    },
  }
}
