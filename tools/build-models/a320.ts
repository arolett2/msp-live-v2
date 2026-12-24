// The Airbus A320 family: one plan, longer or shorter before and behind the wing. Its figures (length, span, height, body,
// tail, track, wheelbase, engines) are from Airbus's web page of the A320ceo, Wikipedia, and the aircraft data file of
// Jenkinson, Simpkin and Rhodes, "Civil Jet Aircraft Design". The stations of the nose wheel and the doors are not published there.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

/** `ahead`, `behind`: metres of cabin more than an A320 has, before the wing and after it. */
export interface A320 { length: number; ahead: number; neo: boolean; exits: { station: number; full?: boolean }[] }

export const a320 = ({ length, ahead, neo, exits }: A320) => (): Shape => jet(plan({ length, ahead, neo, exits }))

function plan({ length, ahead, neo, exits }: A320): JetPlan {
  const wing = 13.35 + ahead, main = 17.71 + ahead, cabinDoor = { z: 0.385, wide: 0.81, high: 1.85 }
  return {
    span: 35.8,
    body: {
      length, belly: 1.88, height: 4.14,
      nose: [
        [0, -0.5, -0.5, 0, -0.5], [0.04, -0.27, -0.71, 0.25, -0.49], [0.15, -0.05, -0.94, 0.48, -0.49], [0.4, 0.14, -1.18, 0.76, -0.47], [0.8, 0.35, -1.39, 1.03, -0.43], [1.2, 0.51, -1.53, 1.22, -0.39],
        [1.45, 0.61, -1.6, 1.3, -0.35], [1.8, 0.89, -1.69, 1.41, -0.3], [2.2, 1.2, -1.77, 1.51, -0.23], [2.55, 1.435, -1.83, 1.595, -0.18], [3, 1.655, -1.89, 1.68, -0.14], [3.6, 1.835, -1.965, 1.775, -0.09],
        [4.4, 1.97, -2.03, 1.88, -0.05], [5.3, 2.045, -2.06, 1.945, -0.02], [6.2, 2.07, -2.07, 1.975, 0],
      ],
      tail: [
        [0, 1.22, 0.8, 0.21, 1.01], [0.5, 1.36, 0.62, 0.36, 0.99], [1.2, 1.52, 0.4, 0.55, 0.96], [2.5, 1.72, 0.02, 0.86, 0.87], [4, 1.87, -0.42, 1.17, 0.72], [6, 1.99, -0.98, 1.51, 0.5],
        [8, 2.045, -1.47, 1.77, 0.28], [10, 2.065, -1.84, 1.92, 0.1], [12, 2.07, -2.03, 1.97, 0.02], [13.2, 2.07, -2.07, 1.975, 0],
      ],
    },
    // The rear side window has its upper corner cut off, which tells an Airbus from a Boeing.
    glass: {
      front: [[0.05, 0.62], [0.92, 0.57], [0.8, 1.13], [0.05, 1.25]],
      side: [[[1.93, 0.55], [2.98, 0.52], [2.98, 1.1], [2.56, 1.11]], [[3.08, 0.52], [3.38, 0.51], [3.38, 1.0], [3.08, 1.09]], [[3.38, 0.51], [3.72, 0.5], [3.72, 0.68], [3.38, 1.0]]],
    },
    windows: { from: 7, to: length - 8, pitch: 0.533, z: 0.52, wide: 0.24, high: 0.34 },
    doors: [{ station: 5.02, ...cabinDoor }, ...exits.map(({ station, full }) => (full ? { station, ...cabinDoor } : { station, z: 0.4, wide: 0.51, high: 1.02, exit: true })), { station: length - 7.1, ...cabinDoor }],
    wing: {
      lead: wing, side: 1.975, z: 2.62, root: 6.1, kink: [6.4, 3.84], tip: 1.5, half: 16.6, sweep: 27, dihedral: 5.1, thick: [0.15, 0.12, 0.11], twist: [3.4, 1, -1],
      winglet: { height: 2.43, bend: 0.9, cant: 80, sweep: 38, top: 0.62 },
      flaps: { slats: [4.9, 6.7, 9.5, 12.3], from: 2.1, split: 6.4, to: 12.9 }, aileron: { from: 13.1, to: 16 }, tracks: [{ x: 7.1, length: 3.1 }, { x: 9.9, length: 2.7 }, { x: 12.9, length: 2.2 }],
    },
    fairing: { ahead: 1.9, behind: 2.3, wide: 1.99, high: 0.92, z: 2.5 },
    engines: [neo ? { x: 5.75, clear: 0.46, ahead: 4.1, radius: 1.28, fan: 1.0, cowl: 3.75, core: 1.15, blades: 20 } : { x: 5.75, clear: 0.56, ahead: 3.6, radius: 1.185, fan: 0.87, cowl: 3.34, core: 1.1, blades: 36 }],
    fin: { lead: length - 7.5, top: 11.76, root: 5.85, tip: 1.95, sweep: 40, fillet: 1.4, statusFrom: 0.42 },
    plane: { lead: length - 5.75, z: 4.66, span: 12.45, root: 3.95, tip: 1.35, sweep: 33, dihedral: 6 },
    gear: { main, nose: 5.07, track: 7.59, mainR: 0.585, mainWidth: 0.42, mainGap: 0.93, noseR: 0.38, noseWidth: 0.22, noseGap: 0.5 },
  }
}
