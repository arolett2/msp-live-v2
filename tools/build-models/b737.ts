// The Boeing 737: Next Generation and MAX. Its figures (length, span, height, body, tail, track, engines) are from
// Wikipedia, Boeing's web page of the 737 MAX, and the aircraft data file of Jenkinson, Simpkin and Rhodes, "Civil Jet
// Aircraft Design"; the wheelbases from modernairliners.com. The station of the nose wheel is not published there.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

/** `fuselage`: without the tailplane, which reaches behind it. `wing`: where it begins. */
export interface B737 { length: number; main: number; max?: boolean; exits: { station: number; middle?: boolean }[] }

export const b737 = (one: B737) => (): Shape => jet(plan(one))

function plan({ length, main, max = false, exits }: B737): JetPlan {
  const over = max ? 0.6 : 1.4, body = length - over, lift = max ? 0.1 : 0 // the MAX stands higher on its nose wheel
  return {
    span: max ? 35.9 : 35.8,
    body: {
      length: body, over, belly: 1.3 + lift, height: 4.01,
      // Pointed, with a straight chin, and a windscreen that stands steeper than the nose before it.
      nose: [
        [0, -0.72, -0.72, 0, -0.72], [0.05, -0.53, -0.89, 0.2, -0.71], [0.2, -0.32, -1.07, 0.42, -0.7], [0.5, -0.06, -1.26, 0.7, -0.65], [0.9, 0.16, -1.43, 0.95, -0.57], [1.3, 0.34, -1.56, 1.14, -0.48],
        [1.6, 0.46, -1.63, 1.25, -0.42], [1.9, 0.78, -1.69, 1.35, -0.35], [2.25, 1.15, -1.76, 1.45, -0.27], [2.55, 1.42, -1.81, 1.53, -0.21], [3, 1.63, -1.87, 1.62, -0.15], [3.7, 1.81, -1.93, 1.73, -0.09],
        [4.6, 1.94, -1.98, 1.82, -0.04], [5.6, 1.995, -2, 1.87, 0], [6.4, 2.005, -2.005, 1.88, 0],
      ],
      tail: max ? [
        [0, 0.95, 0.62, 0.17, 0.79], [0.6, 1.12, 0.46, 0.32, 0.8], [1.5, 1.32, 0.2, 0.53, 0.78], [3, 1.56, -0.2, 0.84, 0.7], [5, 1.76, -0.72, 1.18, 0.52],
        [7, 1.89, -1.2, 1.47, 0.34], [9, 1.965, -1.62, 1.71, 0.17], [11, 2, -1.9, 1.84, 0.05], [12.6, 2.005, -2.005, 1.88, 0],
      ] : [
        [0, 1.02, 0.42, 0.24, 0.74], [0.5, 1.14, 0.27, 0.38, 0.74], [1.3, 1.32, 0.03, 0.6, 0.71], [2.6, 1.54, -0.33, 0.89, 0.62], [4.4, 1.74, -0.81, 1.22, 0.46],
        [6.2, 1.88, -1.26, 1.5, 0.29], [8, 1.96, -1.64, 1.72, 0.14], [9.8, 2, -1.9, 1.84, 0.04], [11.2, 2.005, -2.005, 1.88, 0],
      ],
    },
    // The lower edge of the side windows drops towards the back.
    glass: { front: [[0.05, 0.5], [0.96, 0.44], [0.84, 1.08], [0.05, 1.18]], side: [[[1.98, 0.42], [2.78, 0.27], [2.78, 1.0], [2.46, 1.06]], [[2.88, 0.27], [3.36, 0.4], [3.26, 0.86], [2.88, 0.98]]] },
    windows: { from: 6.0, to: body - 6.7, pitch: 0.508, z: 0.5, wide: 0.25, high: 0.36 },
    doors: [
      { station: 4.75, z: 0.36, wide: 0.86, high: 1.83 }, { station: body - 5.4, z: 0.36, wide: 0.76, high: 1.65 },
      ...exits.map(({ station, middle }) => (middle ? { station, z: 0.3, wide: 0.81, high: 1.55 } : { station, z: 0.4, wide: 0.51, high: 0.97, exit: true })),
    ],
    wing: {
      lead: main - 4.95, side: 1.85, z: 2.02 + lift, root: 6.7, kink: [5.9, 3.95], tip: 1.45, half: 16.4, sweep: 27.5, dihedral: 6, thick: [0.15, 0.12, 0.105], twist: [2.5, 1, -1],
      winglet: max ? { height: 2.35, bend: 0.75, cant: 74, sweep: 44, top: 0.55, lower: { height: 0.95, cant: 58, chord: 0.35 } } : { height: 2.49, bend: 0.95, cant: 80, sweep: 42, top: 0.6 },
      flaps: { slats: [5.6, 8.2, 10.8, 13.4], from: 2.1, split: 5.7, to: 11.8 }, aileron: { from: 12, to: 15 }, tracks: [{ x: 3.6, length: 2.6 }, { x: 7.2, length: 2.7 }, { x: 10.4, length: 2.3 }],
    },
    fairing: { ahead: 1.6, behind: 1.9, wide: 1.86, high: 0.78, z: 2.02 + lift },
    // It hangs low, so its inlet is flat underneath.
    engines: [max ? { x: 4.84, clear: 0.43, ahead: 4.0, radius: 1.15, fan: 0.88, cowl: 3.5, core: 1.15, blades: 18, flat: 0.08, teeth: 0.13 } : { x: 4.84, clear: 0.48, ahead: 3.3, radius: 1.03, fan: 0.775, cowl: 3.05, core: 1.2, blades: 24, flat: 0.13 }],
    // A long low fin runs up to the real one.
    fin: { lead: body - 7, top: max ? 12.3 : 12.5, root: 5.8, tip: 1.75, sweep: 38, fillet: 3.3, dorsal: 1.35, statusFrom: 0.42 },
    plane: { lead: body - 4.75, z: 4.2 + lift, span: 14.35, root: 3.75, tip: 1.05, sweep: 33, dihedral: 7 },
    gear: { main, nose: 4, track: 5.72, mainR: 0.565, mainWidth: 0.4, mainGap: 0.86, noseR: 0.345, noseWidth: 0.2, noseGap: 0.4, bare: true },
  }
}
