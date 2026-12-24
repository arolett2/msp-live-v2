// The Boeing 757. Its figures (length, body, height, tail, track, wheelbase, engines, chords of the wing) are from b757.info
// and the aircraft data file of Jenkinson, Simpkin and Rhodes, "Civil Jet Aircraft Design". The span is that without
// winglets, as the app's catalog has it, though most that fly today have them; so its wing is a little short here.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

export interface B757 { length: number; wheelbase: number; doors: { station: number; small?: boolean }[] }

export const b757 = (one: B757) => (): Shape => jet(plan(one))

function plan({ length, wheelbase, doors }: B757): JetPlan {
  const over = 0.36, body = length - over, nose = 5.3, main = nose + wheelbase
  return {
    span: 38,
    body: {
      length: body, over, belly: 2.2, height: 4.05,
      // The nose hangs low and is blunt; the windscreen stands steeply on it.
      nose: [
        [0, -0.8, -0.8, 0, -0.8], [0.05, -0.57, -1.02, 0.25, -0.79], [0.2, -0.31, -1.24, 0.51, -0.77], [0.5, -0.03, -1.45, 0.82, -0.71], [0.9, 0.22, -1.62, 1.09, -0.62], [1.3, 0.41, -1.73, 1.28, -0.52],
        [1.65, 0.57, -1.79, 1.4, -0.44], [2, 0.94, -1.85, 1.5, -0.35], [2.4, 1.32, -1.9, 1.59, -0.26], [2.8, 1.56, -1.94, 1.67, -0.19], [3.4, 1.75, -1.98, 1.75, -0.11], [4.3, 1.91, -2.01, 1.83, -0.05], [5.4, 2, -2.025, 1.87, 0], [6.2, 2.025, -2.025, 1.88, 0],
      ],
      tail: [
        [0, 1.1, 0.7, 0.2, 0.9], [0.6, 1.24, 0.54, 0.34, 0.89], [1.6, 1.42, 0.26, 0.56, 0.85], [3.2, 1.63, -0.16, 0.88, 0.74], [5.4, 1.82, -0.7, 1.23, 0.54], [7.8, 1.94, -1.22, 1.54, 0.33], [10.2, 2, -1.66, 1.76, 0.14], [12.4, 2.025, -1.93, 1.86, 0.03], [14, 2.025, -2.025, 1.88, 0],
      ],
    },
    glass: { front: [[0.05, 0.62], [1.02, 0.56], [0.9, 1.2], [0.05, 1.3]], side: [[[2.08, 0.54], [2.95, 0.48], [2.95, 1.12], [2.6, 1.18]], [[3.04, 0.48], [3.55, 0.5], [3.42, 1.0], [3.04, 1.11]]] },
    windows: { from: 7, to: body - 7.4, pitch: 0.508, z: 0.5, wide: 0.25, high: 0.36 },
    doors: doors.map(({ station, small }) => (small ? { station, z: 0.3, wide: 0.61, high: 1.32 } : { station, z: 0.36, wide: 0.84, high: 1.83 })),
    wing: {
      lead: main - 5.6, side: 1.86, z: 2.98, root: 7.9, kink: [6.7, 4.85], tip: 1.73, half: 17.4, sweep: 28.5, dihedral: 5, thick: [0.14, 0.115, 0.105], twist: [2.5, 1, -1],
      winglet: { height: 2.45, bend: 1.05, cant: 78, sweep: 42, top: 0.65 },
      flaps: { slats: [6.4, 9.3, 12.2, 14.8], from: 2.1, split: 6.6, to: 13.2 }, aileron: { from: 13.4, to: 16.4 }, tracks: [{ x: 4.4, length: 3.2 }, { x: 8.2, length: 3.0 }, { x: 11.6, length: 2.6 }],
    },
    fairing: { ahead: 1.9, behind: 2.2, wide: 1.86, high: 0.85, z: 3.0 },
    // A long cowl, which mixes nearly all of the hot gas inside.
    engines: [{ x: 6.47, clear: 0.8, ahead: 3.9, radius: 1.3, fan: 0.95, cowl: 4.55, core: 0.7, blades: 22, nozzle: 0.7 }],
    fin: { lead: body - 9.4, top: 13.6, root: 7.1, tip: 2.2, sweep: 42, fillet: 1.9, statusFrom: 0.42 },
    plane: { lead: body - 6.6, z: 5.1, span: 15.22, root: 4.75, tip: 1.65, sweep: 31, dihedral: 7 },
    // Tall legs with two axles.
    gear: { main, nose, track: 7.32, mainR: 0.51, mainWidth: 0.37, mainGap: 0.86, axles: 1.14, noseR: 0.4, noseWidth: 0.24, noseGap: 0.5 },
  }
}
