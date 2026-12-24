// The Bombardier CRJ700 and CRJ900. Length, span, height and body are from Wikipedia and flyradius.com. The wheelbase, the
// track and the sizes of the tail are not published there: they are recalled figures, checked by eye against photographs.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

export interface Crj { length: number; span: number; main: number; engine: number /* the station of its inlet */; exits: number[] }

export const crj = (one: Crj) => (): Shape => jet(crjPlan(one))

export function crjPlan({ length, span, main, engine, exits }: Crj): JetPlan {
  const over = 0.6, body = length - over
  return {
    span,
    body: {
      length: body, over, belly: 1.12, height: 2.69,
      nose: [
        [0, -0.5, -0.5, 0, -0.5], [0.05, -0.36, -0.64, 0.16, -0.49], [0.2, -0.2, -0.79, 0.34, -0.48], [0.5, -0.01, -0.94, 0.56, -0.43], [0.9, 0.17, -1.08, 0.77, -0.36], [1.3, 0.31, -1.17, 0.92, -0.28],
        [1.6, 0.43, -1.22, 1.01, -0.23], [1.9, 0.68, -1.26, 1.08, -0.18], [2.2, 0.92, -1.29, 1.14, -0.13], [2.5, 1.1, -1.31, 1.19, -0.1], [3, 1.23, -1.33, 1.26, -0.06], [3.7, 1.31, -1.345, 1.32, -0.02], [4.6, 1.345, -1.345, 1.345, 0],
      ],
      tail: [
        [0, 0.7, 0.36, 0.16, 0.53], [0.5, 0.8, 0.26, 0.27, 0.53], [1.3, 0.94, 0.08, 0.44, 0.51], [2.5, 1.1, -0.2, 0.68, 0.44], [4, 1.23, -0.56, 0.93, 0.32], [5.5, 1.3, -0.89, 1.13, 0.19], [7, 1.335, -1.16, 1.27, 0.07], [8.6, 1.345, -1.345, 1.345, 0],
      ],
    },
    glass: { front: [[0.04, 0.42], [0.8, 0.36], [0.68, 0.86], [0.04, 0.93]], side: [[[1.72, 0.34], [2.72, 0.28], [2.62, 0.74], [2.2, 0.83]]] },
    windows: { from: 5.3, to: engine - 0.4, pitch: 0.78, z: 0.36, wide: 0.27, high: 0.36 },
    doors: [{ station: 4.0, z: 0.12, wide: 0.89, high: 1.75 }, ...exits.map((station) => ({ station, z: 0.25, wide: 0.51, high: 0.9, exit: true }))],
    wing: {
      lead: main - 3.75, side: 1.3, z: 1.46, root: 5.2, kink: [3.9, 3.05], tip: 1.2, half: span / 2 - 0.9, sweep: 28.5, dihedral: 2.6, thick: [0.13, 0.11, 0.1], twist: [2, 0.5, -1.5],
      winglet: { height: 1.2, bend: 0.12, cant: 72, sweep: 42, top: 0.5 }, // it stands up from a sharp corner
      flaps: { slats: [4.2, 6.6, 9.0], from: 1.5, split: 3.9, to: 7.8 }, aileron: { from: 8, to: 10.3 }, tracks: [{ x: 3.4, length: 1.5 }, { x: 5.4, length: 1.3 }, { x: 7.6, length: 1.1 }],
    },
    fairing: { ahead: 1.3, behind: 1.4, wide: 1.3, high: 0.55, z: 1.44 },
    engines: [{ x: 2.42, clear: 0, ahead: 0, radius: 0.76, fan: 0.6, cowl: 2.7, core: 0.8, blades: 28, rear: { station: engine, z: 3.02 } }],
    fin: { lead: body - 6.6, top: 7.3, root: 4.5, tip: 2.95, sweep: 41, fillet: 0.8, statusFrom: 0.3 },
    plane: { lead: body - 3.3, z: 7.22, span: 8.54, root: 2.45, tip: 1.15, sweep: 31, dihedral: -2.5, bullet: 3.6 },
    gear: { main, nose: 3.5, track: 4.11, mainR: 0.45, mainWidth: 0.3, mainGap: 0.6, noseR: 0.3, noseWidth: 0.17, noseGap: 0.36, bare: true },
  }
}
