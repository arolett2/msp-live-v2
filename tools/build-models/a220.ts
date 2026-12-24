// The Airbus A220. Length, span and height are from Airbus's web pages, the width of the body from Wikipedia. The
// wheelbase, the track and the sizes of the tail are not published there: recalled, and checked by eye.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

export interface A220 { length: number; main: number; exits: number[] }

export const a220 = (one: A220) => (): Shape => jet(plan(one))

function plan({ length, main, exits }: A220): JetPlan {
  return {
    span: 35.1,
    body: {
      length, belly: 1.5, height: 3.7,
      // One smooth line from the tip over the windscreen, without a step.
      nose: [
        [0, -0.62, -0.62, 0, -0.62], [0.05, -0.43, -0.81, 0.2, -0.61], [0.2, -0.2, -1.01, 0.43, -0.58], [0.5, 0.08, -1.22, 0.71, -0.51], [1, 0.42, -1.43, 1.01, -0.41], [1.5, 0.71, -1.57, 1.21, -0.31],
        [2, 0.98, -1.66, 1.36, -0.22], [2.5, 1.23, -1.73, 1.47, -0.15], [3, 1.43, -1.78, 1.56, -0.1], [3.6, 1.62, -1.82, 1.64, -0.05], [4.4, 1.77, -1.845, 1.71, -0.02], [5.2, 1.835, -1.85, 1.745, 0], [6, 1.85, -1.85, 1.75, 0],
      ],
      tail: [
        [0, 1.1, 0.72, 0.18, 0.91], [0.5, 1.22, 0.57, 0.31, 0.9], [1.4, 1.4, 0.29, 0.55, 0.86], [2.8, 1.59, -0.12, 0.85, 0.74], [4.6, 1.73, -0.65, 1.17, 0.54], [6.4, 1.81, -1.13, 1.43, 0.33], [8.2, 1.842, -1.53, 1.63, 0.14], [10.2, 1.85, -1.85, 1.75, 0],
      ],
    },
    // Four large panes and two small ones behind them.
    glass: { front: [[0.045, 0.7], [1.05, 0.58], [0.9, 1.16], [0.045, 1.34]], side: [[[1.92, 0.54], [3.0, 0.46], [3.0, 1.06], [2.5, 1.14]], [[3.09, 0.46], [3.55, 0.56], [3.42, 0.94], [3.09, 1.05]]] },
    windows: { from: 6.6, to: length - 7.6, pitch: 0.81, z: 0.5, wide: 0.29, high: 0.42 },
    doors: [{ station: 5.15, z: 0.34, wide: 0.81, high: 1.88 }, { station: length - 6.4, z: 0.34, wide: 0.76, high: 1.7 }, ...exits.map((station) => ({ station, z: 0.38, wide: 0.51, high: 0.97, exit: true }))],
    wing: {
      lead: main - 4.35, side: 1.72, z: 2.2, root: 6.0, kink: [5.7, 3.75], tip: 1.35, half: 16.6, sweep: 28, dihedral: 5.5, thick: [0.145, 0.12, 0.105], twist: [2.8, 0.8, -1],
      winglet: { height: 1.55, bend: 0.8, cant: 66, sweep: 48, top: 0.45 },
      flaps: { slats: [5.2, 8.0, 10.8, 13.4], from: 1.9, split: 5.7, to: 12 }, aileron: { from: 12.2, to: 15.2 }, tracks: [{ x: 4.0, length: 2.4 }, { x: 7.6, length: 2.4 }, { x: 11.0, length: 2.0 }],
    },
    fairing: { ahead: 1.6, behind: 2, wide: 1.74, high: 0.78, z: 2.12 },
    // Large engines for a small aircraft.
    engines: [{ x: 5.3, clear: 0.5, ahead: 3.9, radius: 1.19, fan: 0.925, cowl: 3.45, core: 1.05, blades: 18 }],
    fin: { lead: length - 7.6, top: 11.5, root: 5.6, tip: 2.1, sweep: 39, fillet: 1.3, statusFrom: 0.42 },
    plane: { lead: length - 5.6, z: 4.35, span: 11.6, root: 3.6, tip: 1.35, sweep: 32, dihedral: 6 },
    gear: { main, nose: 4.7, track: 6.7, mainR: 0.53, mainWidth: 0.38, mainGap: 0.8, noseR: 0.34, noseWidth: 0.2, noseGap: 0.44 },
  }
}
