// The Airbus A330, with its first engines and as the A330neo. Its figures (length, span, height, body, tail, track,
// wheelbase, engines) are from Airbus's web pages of the A330-200 and -300, Wikipedia, and the aircraft data file of
// Jenkinson, Simpkin and Rhodes, "Civil Jet Aircraft Design". The station of the nose wheel is not published there.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

export interface A330 { long: boolean; neo: boolean }

export const a330 = (one: A330) => (): Shape => jet(plan(one))

function plan({ long, neo }: A330): JetPlan {
  const over = 1.15, body = (long ? 63.7 : 58.8) - over, nose = 6.67, main = nose + (long ? 25.38 : 22.18), cabinDoor = { z: 0.32, wide: 1.07, high: 1.93 }
  return {
    span: neo ? 64 : 60.3,
    body: {
      length: body, over, belly: 2.05, height: 5.64,
      nose: [
        [0, -0.75, -0.75, 0, -0.75], [0.06, -0.44, -1.05, 0.35, -0.73], [0.22, -0.13, -1.36, 0.67, -0.72], [0.6, 0.21, -1.69, 1.08, -0.66], [1.2, 0.53, -1.99, 1.48, -0.56], [1.8, 0.78, -2.19, 1.75, -0.46], [2.1, 0.91, -2.27, 1.86, -0.41],
        [2.5, 1.27, -2.36, 1.99, -0.34], [3, 1.68, -2.46, 2.13, -0.27], [3.5, 1.99, -2.54, 2.25, -0.2], [4.2, 2.28, -2.62, 2.38, -0.13], [5.2, 2.54, -2.71, 2.55, -0.07], [6.5, 2.72, -2.78, 2.7, -0.03], [8, 2.805, -2.815, 2.79, 0], [9.2, 2.82, -2.82, 2.82, 0],
      ],
      tail: [
        [0, 1.72, 1.2, 0.25, 1.46], [0.8, 1.9, 0.92, 0.47, 1.42], [2, 2.12, 0.5, 0.78, 1.33], [4, 2.38, -0.12, 1.21, 1.13], [6.6, 2.6, -0.86, 1.69, 0.83], [9.4, 2.74, -1.56, 2.13, 0.51], [12.4, 2.805, -2.17, 2.51, 0.22], [15.4, 2.82, -2.62, 2.74, 0.05], [18, 2.82, -2.82, 2.82, 0],
      ],
    },
    glass: {
      front: [[0.06, 0.92], [1.1, 0.86], [0.97, 1.48], [0.06, 1.62]],
      side: [[[2.42, 0.84], [3.55, 0.78], [3.55, 1.42], [3.05, 1.45]], [[3.65, 0.78], [4.05, 0.77], [4.05, 1.3], [3.65, 1.41]], [[4.05, 0.77], [4.5, 0.76], [4.5, 0.96], [4.05, 1.3]]],
      mask: neo,
    },
    windows: { from: 8.4, to: body - 9.2, pitch: 0.533, z: 0.62, wide: 0.26, high: 0.39 },
    doors: [{ station: 6.4, ...cabinDoor }, { station: main - 12.6, ...cabinDoor }, { station: main + 6.3, z: 0.25, wide: 0.71, high: 1.65 }, { station: body - 8.1, ...cabinDoor }],
    wing: {
      lead: main - 7.7, side: 2.78, z: 3.3, root: 10.6, kink: [9.2, 6.9], tip: neo ? 2.0 : 2.45, half: neo ? 28.8 : 28.4, sweep: 32, dihedral: 5.4, thick: [0.15, 0.12, 0.105], twist: [3.4, 1, -1.5],
      winglet: neo ? { height: 3.2, bend: 2.6, cant: 68, sweep: 52, top: 0.6 } : { height: 2.2, bend: 0.25, cant: 62, sweep: 50, top: 0.85 },
      flaps: { slats: [9.0, 13.2, 17.4, 21.6, 25.4], from: 3.1, split: 9.2, to: 20.6 }, aileron: { from: 20.9, to: 27.2 }, tracks: [{ x: 6.6, length: 4.6 }, { x: 11.2, length: 4.4 }, { x: 15.2, length: 4.0 }, { x: 19.2, length: 3.5 }],
    },
    fairing: { ahead: 2.9, behind: 3.4, wide: 2.8, high: 1.3, z: 3.25 },
    engines: [neo ? { x: 9.37, clear: 0.72, ahead: 5.7, radius: 1.86, fan: 1.42, cowl: 5.5, core: 1.6, blades: 20 } : { x: 9.37, clear: 0.95, ahead: 4.7, radius: 1.55, fan: 1.23, cowl: 6.1, core: 0.8, blades: 26, nozzle: 0.7 }],
    fin: { lead: body - 11.7, top: long ? 16.79 : 17.39, root: 8.7, tip: 3.3, sweep: 44, fillet: 1.9, statusFrom: 0.42 },
    plane: { lead: body - 8.8, z: 6.35, span: 19.4, root: 5.7, tip: 2.1, sweep: 33, dihedral: 6 },
    gear: { main, nose, track: 10.68, mainR: 0.69, mainWidth: 0.5, mainGap: 1.4, axles: 1.98, noseR: 0.52, noseWidth: 0.36, noseGap: 0.71 },
  }
}
