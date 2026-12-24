// The generic airliners: ordinary shapes of nobody's, stretched to the length and span of each type that has no model of
// its own. Their sizes are round numbers in the middle of their kind.
import type { Shape } from './shapes.ts'
import { crjPlan } from './crj.ts'
import type { Outline } from './fuselage.ts'
import { jet } from './jet.ts'
import type { Engine, JetPlan } from './jet.ts'

// A nose and a tail for a body of radius 1.
const NOSE: Outline[] = [
  [0, -0.32, -0.32, 0, -0.32], [0.02, -0.2, -0.44, 0.13, -0.31], [0.08, -0.07, -0.56, 0.26, -0.3], [0.23, 0.09, -0.69, 0.43, -0.27], [0.45, 0.23, -0.8, 0.58, -0.22], [0.65, 0.33, -0.86, 0.67, -0.17],
  [0.8, 0.43, -0.89, 0.73, -0.14], [0.98, 0.59, -0.92, 0.78, -0.1], [1.18, 0.74, -0.94, 0.83, -0.07], [1.45, 0.86, -0.96, 0.89, -0.04], [1.9, 0.95, -0.985, 0.95, -0.01], [2.4, 0.99, -1, 0.985, 0], [2.95, 1, -1, 1, 0],
]
const TAIL: Outline[] = [
  [0, 0.56, 0.36, 0.09, 0.46], [0.27, 0.63, 0.27, 0.16, 0.46], [0.7, 0.73, 0.12, 0.28, 0.43], [1.4, 0.84, -0.1, 0.44, 0.38], [2.4, 0.925, -0.37, 0.62, 0.27], [3.5, 0.975, -0.64, 0.79, 0.15], [4.7, 0.995, -0.86, 0.92, 0.05], [5.9, 1, -1, 1, 0],
]
const sized = (outlines: Outline[], long: number, high: number, wide: number): Outline[] => outlines.map(([s, crown, keel, half, widest]) => [s * long, crown * high, keel * high, half * wide, widest * high])

export const narrowbody = (): Shape => jet({
  span: 35.8,
  body: { length: 38, belly: 1.65, height: 4, nose: sized(NOSE, 2, 2, 1.95), tail: sized(TAIL, 2, 2, 1.95) },
  glass: { front: [[0.05, 0.74], [0.95, 0.68], [0.83, 1.22], [0.05, 1.33]], side: [[[1.88, 0.66], [2.65, 0.6], [2.65, 1.18], [2.3, 1.22]], [[2.74, 0.6], [3.2, 0.62], [3.1, 1.04], [2.74, 1.17]]] },
  windows: { from: 6.9, to: 31.2, pitch: 0.53, z: 0.48, wide: 0.24, high: 0.34 },
  doors: [{ station: 5.2, z: 0.33, wide: 0.81, high: 1.85 }, { station: 32.4, z: 0.33, wide: 0.81, high: 1.8 }, { station: 16.6, z: 0.4, wide: 0.51, high: 0.97, exit: true }],
  wing: {
    lead: 13.6, side: 1.9, z: 2.3, root: 6.2, kink: [6.2, 3.8], tip: 1.45, half: 17, sweep: 27, dihedral: 5.5, thick: [0.15, 0.12, 0.105], twist: [2.8, 0.8, -1],
    winglet: { height: 1.5, bend: 0.5, cant: 72, sweep: 42, top: 0.6 },
    flaps: { slats: [5.6, 8.4, 11.2, 13.8], from: 2.1, split: 6.2, to: 12.6 }, aileron: { from: 12.8, to: 15.9 }, tracks: [{ x: 4.2, length: 2.6 }, { x: 7.8, length: 2.6 }, { x: 11.2, length: 2.2 }],
  },
  fairing: { ahead: 1.8, behind: 2, wide: 1.93, high: 0.85, z: 2.3 },
  engines: [{ x: 5.6, clear: 0.55, ahead: 3.6, radius: 1.13, fan: 0.87, cowl: 3.4, core: 1.1, blades: 26 }],
  fin: { lead: 30.6, top: 11.9, root: 5.8, tip: 2, sweep: 37, fillet: 1.4, statusFrom: 0.42 },
  plane: { lead: 32.4, z: 4.5, span: 12.8, root: 3.7, tip: 1.3, sweep: 32, dihedral: 6 },
  gear: { main: 18.2, nose: 4.9, track: 7, mainR: 0.56, mainWidth: 0.4, mainGap: 0.88, noseR: 0.37, noseWidth: 0.22, noseGap: 0.48 },
})

const wideDoor = { z: 0.32, wide: 1.07, high: 1.93 }
/** What the three wide ones share. `main`: the station of the wheels under the wings. */
function wide({ length, span, main, winglet, engines, fin, plane, body }: Pick<JetPlan, 'span' | 'engines'> & { length: number; main: number; winglet: number; fin?: Partial<JetPlan['fin']>; plane?: Partial<JetPlan['plane']>; body?: JetPlan['gear']['body'] }): JetPlan {
  const half = span / 2 - 0.9, share = (part: number): number => part * half
  return {
    span,
    body: { length, belly: 2.2, height: 6, nose: sized(NOSE, 3.1, 3, 2.95), tail: sized(TAIL, 2.95, 3, 2.95) },
    glass: { front: [[0.06, 1.12], [1.1, 1.05], [0.97, 1.67], [0.06, 1.8]], side: [[[2.85, 1.0], [3.7, 0.95], [3.7, 1.55], [3.35, 1.6]], [[3.8, 0.95], [4.3, 0.97], [4.2, 1.42], [3.8, 1.54]]] },
    windows: { from: 9.6, to: length - 10.6, pitch: 0.53, z: 0.62, wide: 0.27, high: 0.4 },
    doors: [7.4, main - 12.8, main + 6.6, length - 9.2].map((station) => ({ station, ...wideDoor })),
    wing: {
      lead: main - 8.3, side: 2.9, z: 3.35, root: 11, kink: [share(0.33), 7.2], tip: 2.5, half, sweep: 33, dihedral: 5.5, thick: [0.15, 0.12, 0.105], twist: [3.2, 1, -1.5],
      winglet: { height: winglet, bend: 0.5, cant: 66, sweep: 48, top: 0.85 },
      flaps: { slats: [0.29, 0.45, 0.61, 0.76, 0.89].map(share), from: 3.2, split: share(0.33), to: share(0.73) }, aileron: { from: share(0.74), to: share(0.95) }, tracks: [0.24, 0.42, 0.55, 0.68].map((at, i) => ({ x: share(at), length: 4.6 - i * 0.4 })),
    },
    fairing: { ahead: 3, behind: 3.4, wide: 2.92, high: 1.35, z: 3.35 },
    engines,
    fin: { lead: length - 13.2, top: 17.4, root: 9.4, tip: 3.3, sweep: 43, fillet: 2, statusFrom: 0.42, ...fin },
    plane: { lead: length - 10.2, z: 6.7, span: 19.8, root: 5.8, tip: 2.1, sweep: 34, dihedral: 6, ...plane },
    gear: { main, nose: 6.8, track: 10.7, mainR: 0.66, mainWidth: 0.48, mainGap: 1.35, axles: 1.75, noseR: 0.52, noseWidth: 0.35, noseGap: 0.72, ...(body ? { body } : {}) },
  }
}
const small: Omit<Engine, 'x' | 'clear'> = { ahead: 4.6, radius: 1.3, fan: 1.02, cowl: 4.2, core: 1.3, blades: 18 }
export const widebody = (): Shape => jet(wide({ length: 64, span: 61, main: 32.6, winglet: 1.7, engines: [{ x: 9.8, clear: 0.8, ahead: 5.2, radius: 1.68, fan: 1.35, cowl: 5, core: 1.5, blades: 22 }] }))
export const widebody4 = (): Shape => jet(wide({ length: 68, span: 63, main: 34.4, winglet: 1.7, engines: [{ x: 9.9, clear: 1.05, ...small }, { x: 19.6, clear: 2.05, ...small }], body: { x: 0, station: 36.4 } }))
// The third engine stands on the body, and the fin on the engine.
export const widebody3 = (): Shape => jet(wide({
  length: 60, span: 50, main: 31.5, winglet: 1.4, body: { x: 0, station: 32.6, single: true },
  engines: [{ x: 8.4, clear: 0.8, ahead: 4.8, radius: 1.42, fan: 1.15, cowl: 4.9, core: 1.4, blades: 24 }, { x: 0, clear: 0, ahead: 0, radius: 1.4, fan: 1.15, cowl: 9.6, core: 1.1, blades: 24, nozzle: 0.72, rear: { station: 46.2, z: 9.95 } }],
  fin: { lead: 48.8, foot: 11, top: 17.6, root: 6.6, tip: 3, sweep: 40, fillet: 1.2, statusFrom: 0.34 }, plane: { span: 18 },
}))

const by = (k: number) => (outlines: Outline[]): Outline[] => outlines.map(([s, ...of]) => [s * k, ...of.map((v) => (v ?? 0) * k)] as Outline)
/** A small jet with engines at its tail, from the plan of a larger one: `k` times as thick. */
function rearEngined(k: number, { length, span, main, engine, windows, tip, door }: { length: number; span: number; main: number; engine: number; windows: Partial<JetPlan['windows']>; tip: number; door: number }): JetPlan {
  const plan = crjPlan({ length, span, main, engine, exits: [] }), { body, glass, wing, fairing, gear, fin, plane } = plan, end = length - 0.6, up = (z: number): number => z * k, pane = (corners: [number, number][]) => corners.map((c) => c.map(up)) as JetPlan['glass']['front']
  const half = span / 2 - 0.8, share = (part: number): number => part * half
  return {
    ...plan, body: { ...body, belly: 0.85, height: up(body.height), nose: by(k)(body.nose), tail: by(k)(body.tail) }, glass: { front: pane(glass.front), side: glass.side.map(pane) },
    windows: { ...plan.windows, from: door + 0.9, to: engine - 0.3, z: 0.3, ...windows }, doors: [{ station: door, z: 0.08, wide: 0.78, high: up(1.75) }],
    wing: {
      ...wing, lead: main - 3.1, side: 1.1, z: 1.16, root: 4.2, kink: [share(0.34), 2.55], tip: 1.05, half, sweep: 27, winglet: { height: tip, bend: 0.45, cant: 74, sweep: 42, top: 0.45 },
      flaps: { slats: [0.42, 0.62, 0.82].map(share), from: 1.25, split: share(0.34), to: share(0.68) }, aileron: { from: share(0.7), to: share(0.93) }, tracks: [0.3, 0.47, 0.65].map((at) => ({ x: share(at), length: 1.1 })),
    },
    fairing: { ...fairing, wide: 1.09, high: 0.46, z: 1.13 },
    engines: [{ ...plan.engines[0]!, x: 2.08, radius: 0.66, fan: 0.5, cowl: 2.6, core: 0.5, nozzle: 0.74, rear: { station: engine, z: 2.42 } }],
    fin: { ...fin, lead: end - 5.4, top: 6.4, root: 3.9, tip: 2.5, sweep: 40 }, plane: { ...plane, lead: end - 2.6, z: 6.32, span: 7.4, root: 2.1, tip: 1, bullet: 3 },
    gear: { ...gear, nose: up(3.4), track: 3.7, mainR: 0.39, mainWidth: 0.26, mainGap: 0.52, noseR: 0.26, noseWidth: 0.15, noseGap: 0.31 },
  }
}
export const regional = (): Shape => jet(rearEngined(0.86, { length: 29.9, span: 20, main: 16.6, engine: 20.4, tip: 0.95, door: 3.5, windows: {} }))
// Fewer and larger windows than an airliner's.
export const bizjet = (): Shape => jet(rearEngined(0.9, { length: 20, span: 19.5, main: 10.9, engine: 12.1, tip: 1.25, door: 3.7, windows: { from: 5, pitch: 1.0, wide: 0.52, high: 0.4 } }))

/** A high wing, engines in slim pods that also hold the main wheels, and the tailplane on top of the fin. */
export function turboprop(): Shape {
  const plan = rearEngined(1, { length: 27, span: 27, main: 13.4, engine: 19.6, tip: 0, door: 3.9, windows: {} }), { winglet: _, ...wing } = plan.wing, end = plan.body.length
  return jet({
    ...plan, body: { ...plan.body, belly: 0.95 },
    windows: { ...plan.windows, from: 5, to: 19.4, pitch: 0.78 }, doors: [...plan.doors, { station: 20.4, z: 0.12, wide: 0.72, high: 1.6 }],
    wing: { ...wing, lead: 11, side: 0.95, z: 3.62, root: 2.9, kink: [4.6, 2.85], tip: 1.5, half: 13.3, sweep: 3.5, dihedral: 1.6, thick: [0.17, 0.16, 0.13], twist: [2, 2, 0], flaps: { slats: [], from: 1.1, split: 4.3, to: 9 }, aileron: { from: 9.3, to: 12.8 }, tracks: [{ x: 2.7, length: 0.9 }, { x: 6.6, length: 0.9 }, { x: 8.6, length: 0.8 }], plain: true },
    fairing: { ahead: 1.1, behind: 1.4, wide: 0.98, high: 0.42, z: 3.55, above: true },
    engines: [{ x: 4.25, clear: 1.3, ahead: 2.6, radius: 0.62, fan: 0, cowl: 6.6, core: 0, blades: 0, propeller: 1.98 }],
    fin: { ...plan.fin, lead: end - 6.4, top: 7.75, root: 4.5, tip: 2.7, sweep: 33, fillet: 2.4, dorsal: 0.9 }, plane: { ...plan.plane, lead: end - 2.9, z: 7.68, span: 8, root: 2.1, tip: 1.3, sweep: 9, dihedral: 0, bullet: 3 },
    gear: { ...plan.gear, main: 13.4, nose: 2.9, track: 8.5, mainR: 0.46, mainWidth: 0.29, mainGap: 0.5, straight: true, bare: false },
  })
}
