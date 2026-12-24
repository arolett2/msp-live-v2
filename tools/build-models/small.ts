// The light aircraft and the helicopter: small enough for one file each. Their sizes are round numbers in the middle of
// their kind, and their shapes nobody's.
import type { Vec3 } from '@msp-live/model'
import { FAR, finShells, planeShell, wingRibs, wingShells } from './airframe.ts'
import type { Airframe, Detail } from './airframe.ts'
import { bodyShell, createBody, fromFront, fromSide, plate } from './fuselage.ts'
import type { Body } from './fuselage.ts'
import { liftingShell } from './lifting.ts'
import type { Rib } from './lifting.ts'
import { LOOKS, paintLivery, uvOf } from './livery.ts'
import { Mesh, add, disc, lerp } from './parts.ts'
import { pod, slab, tube, wheel } from './round.ts'
import type { Shape } from './shapes.ts'
import { both, openness, toMesh } from './skin.ts'
import type { Shell } from './skin.ts'

const DETAIL: Detail = { ...FAR, around: 32, rings: 14, step: 0.6, ribs: 3, points: 10 }
const NO_FLAPS = { slats: [], from: 0, split: 0, to: 0 }

const skin = (plan: Pick<Airframe, 'body' | 'glass'>, body: Body): Shell[] => [
  bodyShell(body, { noseEnd: plan.body.nose.at(-1)![0], tailStart: body.length - plan.body.tail.at(-1)![0], ...DETAIL }, LOOKS.pictured, LOOKS.white, uvOf.body(body.length)),
  ...[fromFront(body, plan.glass.front), ...plan.glass.side.map((corners) => fromSide(body, corners))].flatMap((pane) => both(plate(body, pane, 0.008, LOOKS.glass, 8, 5))),
]
/** A thin strut with the section of a wing, from `from` to `to`. */
const vane = (from: Vec3, to: Vec3, chord: number, thick: number): Shell => {
  const cant = Math.atan2(to[2] - from[2], to[0] - from[0]), rib = (at: Vec3): Rib => ({ at: add(at, [0, chord / 2, 0]), chord, thick, camber: 0, twist: 0, cant, along: 0 })
  return liftingShell([rib(from), rib(to)], 5, LOOKS.white)
}

/** A high wing on struts, one propeller, wheels that stay out. */
export function light(): Shape {
  const length = 8.3, span = 11, half = span / 2, R = 0.25, plan: Airframe = {
    span,
    body: {
      length: 7.9, belly: 0.66, height: 1.36,
      nose: [
        [0, 0.02, -0.4, 0.3, -0.18], [0.04, 0.07, -0.45, 0.36, -0.18], [0.2, 0.11, -0.5, 0.42, -0.18], [0.6, 0.15, -0.56, 0.46, -0.17], [1.1, 0.19, -0.62, 0.5, -0.15], [1.35, 0.23, -0.64, 0.52, -0.13],
        [1.6, 0.39, -0.66, 0.53, -0.1], [1.9, 0.57, -0.67, 0.54, -0.07], [2.15, 0.66, -0.68, 0.55, -0.04], [2.5, 0.68, -0.68, 0.55, 0],
      ],
      tail: [[0, 0.26, 0.02, 0.035, 0.14], [0.5, 0.27, -0.05, 0.08, 0.12], [1.4, 0.29, -0.2, 0.17, 0.08], [2.6, 0.35, -0.4, 0.31, 0.03], [3.4, 0.47, -0.54, 0.42, 0.01], [4, 0.62, -0.63, 0.5, 0], [4.5, 0.68, -0.68, 0.55, 0]],
    },
    glass: { front: [[0.02, 0.24], [0.36, 0.2], [0.29, 0.52], [0.02, 0.6]], side: [[[1.78, 0.1], [2.62, 0.08], [2.62, 0.5], [2.1, 0.5]], [[2.72, 0.08], [3.45, 0.1], [3.4, 0.46], [2.72, 0.5]], [[3.55, 0.12], [4.25, 0.2], [4.05, 0.36], [3.55, 0.44]]] },
    windows: { from: 9, to: 0, pitch: 1, z: 0, wide: 0, high: 0 },
    doors: [{ station: 2.65, z: -0.02, wide: 0.92, high: 1.0 }],
    wing: { lead: 1.95, side: 0.6, z: 2.03, root: 1.62, kink: [2.7, 1.62], tip: 1.15, half: 5.3, sweep: 0.8, dihedral: 1.7, thick: [0.13, 0.13, 0.11], twist: [1.5, 1.5, 0], flaps: { ...NO_FLAPS, from: 0.65, split: 1.6, to: 2.7 }, aileron: { from: 2.8, to: 5 }, tracks: [], plain: true },
    fin: { lead: 6.55, top: 2.72, root: 1.35, tip: 0.72, sweep: 36, fillet: 1.1, dorsal: 0.2, statusFrom: 0.36 },
    plane: { lead: 6.75, z: 1.42, span: 3.4, root: 1.0, tip: 0.68, sweep: 6, dihedral: 0 },
  }
  const body = createBody(plan.body), ribs = wingRibs(plan, DETAIL), y = (station: number): number => body.front - station, main = y(3.05), front = y(0.95), looks = { tyre: LOOKS.rubber, rim: LOOKS.white, hub: LOOKS.steel }
  const reach = Math.max(...wingShells(plan, ribs, DETAIL).flat().map(({ at }) => at[0])), exact = { ...plan, wing: { ...plan.wing, half: plan.wing.half + half - reach } }
  const { fin, status } = finShells(plan, body, DETAIL), back = length / 2 + Math.min(...[fin, status].flat().map(({ at }) => at[1])), end = { ...exact, fin: { ...plan.fin, lead: plan.fin.lead + back } }, tail = finShells(end, body, DETAIL)
  const shells = [
    ...skin(plan, body), tail.fin, ...both(planeShell(plan, DETAIL)), ...wingShells(exact, wingRibs(exact, DETAIL), DETAIL).flatMap(both),
    ...both(vane([0.46, main + 0.35, 0.86], [2.45, main + 0.42, 2.02], 0.17, 0.3)),
    ...both(vane([0.3, main, 0.76], [1.16, main, R + 0.06], 0.17, 0.16)), // a spring of flat steel
    ...both(wheel([1.24, main, R], R, 0.16, looks, 20, true)), ...both(tube([1.12, main, R], [1.3, main, R], 0.045, 8, LOOKS.steel)),
    ...both(pod([0, 0.15, 0.45, 0.75, 1].map((t) => { const full = Math.sin(Math.PI * (0.08 + t * 0.86)) ** 0.7; return { at: [1.24, main + 0.36 - t * 0.86, R + 0.08], wide: 0.115 * full, high: 0.2 * full } }), 14, LOOKS.white)),
    wheel([0, front, 0.22], 0.22, 0.13, looks, 18, true), tube([0, front, 0.22], [0, front - 0.06, 0.95], 0.035, 10, LOOKS.chrome), ...both(tube([0.085, front, 0.22], [0.03, front - 0.03, 0.52], 0.022, 8, LOOKS.strut)),
    pod([0, 0.12, 0.35, 0.7, 1].map((t) => ({ at: [0, y(-0.2 + t * 0.26), body.middle - 0.18], wide: 0.02 + 0.13 * Math.sqrt(t), high: 0.02 + 0.13 * Math.sqrt(t) })), 18, LOOKS.metal),
    ...both(pod([0, 1].map((t) => ({ at: [0.24, y(0.0 + t * 0.03) + 0.012, body.middle - 0.1], wide: 0.085, high: 0.07 })), 14, LOOKS.dark)), // the air for the cylinders
    ...both(tube([0.14, y(0.95), 0.86], [0.17, y(1.25), 0.6], 0.035, 8, LOOKS.hot)),
    slab([[0, y(3.6), 2.1], [0, y(3.72), 2.1], [0, y(3.86), 2.42], [0, y(3.8), 2.42]], 0.015, LOOKS.white),
  ]
  const propellers = new Mesh(), tip = [half - 0.1, y(2.4), exact.wing.z + 0.16] as Vec3, solid = openness([...shells, tail.status])
  disc(propellers, [0, y(-0.08), body.middle - 0.18], 0.94, LOOKS.dark.colour, 28)
  return {
    length, span, body: toMesh(shells, solid), status: toMesh([tail.status], solid), propellers, picture: paintLivery(plan, body, (x) => x / half).reduced(2),
    wheels: [{ at: [-1.24, main, 0], main: true }, { at: [1.24, main, 0], main: true }, { at: [0, front, 0], main: false }],
    lights: { leftWing: [-tip[0], tip[1], tip[2]], rightWing: tip, tail: [0, -length / 2, 1.6], beacon: [0, -length / 2 + 0.4, plan.fin.top], landing: [0, y(0), body.middle - 0.4] },
  }
}

/** A round cabin, a thin boom, skids, and a rotor that turns. Its length runs from the front of the rotor to the tail. */
export function helicopter(): Shape {
  const length = 12.2, R = 5.1, hub = length / 2 - R, high = 3.2, plan: Omit<Airframe, 'fin' | 'plane'> = {
    span: 2 * R,
    body: {
      length: 9.1, over: 2 * (hub + 3) - 9.1, belly: 0.62, height: 1.72,
      nose: [[0, -0.25, -0.25, 0, -0.25], [0.04, -0.09, -0.4, 0.18, -0.25], [0.15, 0.09, -0.53, 0.35, -0.24], [0.4, 0.33, -0.67, 0.55, -0.2], [0.8, 0.57, -0.78, 0.73, -0.14], [1.3, 0.76, -0.84, 0.83, -0.07], [1.9, 0.85, -0.86, 0.88, -0.02], [2.5, 0.86, -0.86, 0.88, 0]],
      tail: [[0, 0.68, 0.46, 0.09, 0.57], [2, 0.7, 0.4, 0.13, 0.55], [3.6, 0.73, 0.33, 0.18, 0.53], [4.3, 0.77, 0.2, 0.26, 0.48], [4.9, 0.82, -0.12, 0.45, 0.34], [5.5, 0.85, -0.5, 0.67, 0.16], [6.1, 0.86, -0.78, 0.83, 0.04], [6.5, 0.86, -0.86, 0.88, 0]],
    },
    glass: { front: [[0.03, -0.12], [0.5, -0.1], [0.44, 0.52], [0.03, 0.62]], side: [[[0.82, -0.3], [1.5, -0.34], [1.5, 0.48], [1.05, 0.46]], [[1.6, -0.2], [2.5, -0.2], [2.5, 0.48], [1.6, 0.48]]] },
    windows: { from: 9, to: 0, pitch: 1, z: 0, wide: 0, high: 0 }, doors: [{ station: 2.05, z: -0.08, wide: 1.04, high: 1.3 }],
    wing: { lead: 0, side: 0, z: 0, root: 0, kink: [0, 0], tip: 0, half: 1, sweep: 0, dihedral: 0, thick: [0, 0, 0], twist: [0, 0, 0], flaps: NO_FLAPS, aileron: { from: 0, to: 0 }, tracks: [], plain: true },
  }
  const body = createBody(plan.body), { middle } = body, y = (station: number): number => body.front - station, boom = body.at(8.5, 0)[2] - 0.11, RIGHT = Math.PI / 2
  const rib = (at: Vec3, chord: number, thick = 0.12, cant = RIGHT): Rib => ({ at, chord, thick, camber: 0, twist: 0, cant, along: 0 }), finRib = (t: number): Rib => rib([0, y(7.75) - 0.95 * t, boom + 1.35 * t], lerp(0.95, 0.55, t))
  // The end of the fin is the end of the length.
  const behind = y(7.75) - 0.95 - 0.55 + length / 2, status = liftingShell([0.32, 0.65, 1].map(finRib).map((r) => ({ ...r, at: add(r.at, [0, -behind, 0]) })), 10, LOOKS.white)
  const lower = [-0.45, -0.1, 0.1, 0.32].map((t) => finRib(Math.abs(t))).map((r, i) => ({ ...r, at: add(r.at, [0, -behind, i < 2 ? 2 * (boom - r.at[2]) : 0]) as Vec3 }))
  const shells: Shell[] = [
    ...skin(plan, body), liftingShell(lower, 10, LOOKS.white),
    ...both(liftingShell([rib([0.05, y(6.9), boom + 0.02], 0.5, 0.12, 0), rib([1.0, y(6.95), boom + 0.02], 0.42, 0.12, 0)], 8, LOOKS.white)),
    // The engine's housing on the roof, with its intake and exhaust.
    pod([0, 0.12, 0.35, 0.65, 0.88, 1].map((t) => { const full = Math.sin(Math.PI * (0.1 + t * 0.82)) ** 0.6; return { at: [0, y(1.85 + t * 2.7), middle + 0.86 - 0.08 * t], wide: 0.5 * full, high: 0.36 * full } }), 24, LOOKS.white, 2.6),
    ...both(tube([0.27, y(3.75), middle + 0.98], [0.42, y(4.35), middle + 1.12], 0.09, 12, LOOKS.hot)), pod([0, 1].map((t) => ({ at: [0, y(1.98 + t * 0.05), middle + 0.95], wide: 0.26, high: 0.11 })), 14, LOOKS.dark),
    tube([0, hub, middle + 1.05], [0, hub, high], 0.06, 12, LOOKS.steel), pod([0, 1].map((t) => ({ at: [0, hub + 0.16 - t * 0.32, middle + 1.2], wide: 0.13, high: 0.16 })), 12, LOOKS.dark),
    // The small rotor at the tail, on the left.
    tube([-0.04, y(8.72), boom + 0.02], [-0.26, y(8.72), boom + 0.02], 0.045, 10, LOOKS.steel),
    ...[0, 1].map((k) => { const a = 0.5 + k * RIGHT, c = Math.cos(a) * 0.82, s = Math.sin(a) * 0.82, w: [number, number] = [-Math.sin(a) * 0.07, Math.cos(a) * 0.07], at = (way: number, side: number): Vec3 => [-0.24, y(8.72) + way * c + side * w[0], boom + 0.02 + way * s + side * w[1]]; return slab([at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], 0.02, LOOKS.dark) }),
    // The skids: two tubes that bend up in front, on two bows.
    ...both(tube([1.05, hub - 1.55, 0.05], [1.05, hub + 1.95, 0.05], 0.05, 12, LOOKS.strut)), ...both(tube([1.05, hub + 1.93, 0.052], [1.05, hub + 2.3, 0.24], 0.048, 12, LOOKS.strut)),
    ...[1.15, -0.75].flatMap((at) => [...both(tube([1.05, hub + at, 0.06], [0.72, hub + at, 0.58], 0.04, 10, LOOKS.strut)), ...both(tube([0.73, hub + at, 0.57], [0, hub + at, 0.7], 0.04, 10, LOOKS.strut))]),
  ]
  const blades: Shell[] = [tube([0, 0, -0.09], [0, 0, 0.09], 0.17, 16, LOOKS.steel), ...[0, 1, 2, 3].flatMap((k) => {
    const a = k * RIGHT, turnedBy = ([x, y, z]: Vec3): Vec3 => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z]
    const droop = (x: number): number => -0.012 * (x - 0.6) ** 1.6, blade = liftingShell([0.6, 2.2, 3.8, R].map((x) => rib([x, 0.13, droop(x)], 0.32, 0.1, 0)), 5, LOOKS.dark)
    return [blade, tube([0.1, 0, 0], [0.75, 0, 0], 0.055, 8, LOOKS.steel)].map((shell) => shell.map((point) => ({ ...point, at: turnedBy(point.at) })))
  })]
  const solid = openness([...shells, status]), open = (): number => 1
  return {
    length, span: 2 * R, body: toMesh(shells, solid), status: toMesh([status], solid), picture: paintLivery(plan, body, () => 0.5).reduced(2), rotor: { mesh: toMesh(blades, open), at: [0, hub, high], turnsPerSecond: 6.5 },
    wheels: [{ at: [-1.05, hub - 1.5, 0], main: true }, { at: [1.05, hub - 1.5, 0], main: true }, { at: [0, hub + 1.9, 0], main: false }], // the ends of the skids
    lights: { leftWing: [-1.0, y(7.1), boom + 0.05], rightWing: [1.0, y(7.1), boom + 0.05], tail: [0, -length / 2, boom + 0.9], beacon: [0, y(4.4), middle + 1.05], landing: [0, y(0.5), 0.75] },
  }
}
