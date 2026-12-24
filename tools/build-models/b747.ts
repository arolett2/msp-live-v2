// The Boeing 747-400. Its figures (length, body, height, tail, track, wheelbase, engines) are from the aircraft data file of
// Jenkinson, Simpkin and Rhodes, "Civil Jet Aircraft Design", Wikipedia and ultimatespecs.com. The stations of its wheels
// are not published there; the wheelbase is that to the middle between the two pairs of main legs.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { JetPlan } from './jet.ts'

const LENGTH = 70.66, BODY = 68.63, NOSE = 7.9, MAIN = NOSE + 25.6, cabinDoor = { z: 0.2, wide: 1.07, high: 1.93 }
const engine = { radius: 1.45, fan: 1.18, cowl: 4.35, core: 1.3, blades: 18 }
const plan: JetPlan = {
  span: 64.4,
  body: {
    length: BODY, over: LENGTH - BODY, belly: 2.05, height: 6.7, // the main deck's tube; the upper deck stands on it
    nose: [
      [0, -0.75, -0.75, 0, -0.75], [0.1, -0.22, -1.27, 0.55, -0.74], [0.4, 0.35, -1.76, 1.07, -0.69], [1, 1.02, -2.22, 1.6, -0.58], [1.8, 1.66, -2.56, 2.04, -0.45], [2.6, 2.16, -2.8, 2.37, -0.33, 0.02], [3.4, 2.6, -2.95, 2.61, -0.23, 0.04], [4, 2.96, -3.03, 2.75, -0.17, 0.07],
      [4.7, 3.5, -3.11, 2.88, -0.11, 0.1], [5.5, 3.94, -3.19, 2.99, -0.07, 0.14], [6.6, 4.28, -3.26, 3.1, -0.03, 0.17], [8, 4.52, -3.32, 3.19, 0, 0.2], [10, 4.69, -3.35, 3.25, 0, 0.22], [13, 4.75, -3.35, 3.25, 0, 0.225], [19.5, 4.75, -3.35, 3.25, 0, 0.225],
      [22, 4.62, -3.35, 3.25, 0, 0.21], [24.5, 4.2, -3.35, 3.25, 0, 0.14], [27, 3.68, -3.35, 3.25, 0, 0.05], [29, 3.41, -3.35, 3.25, 0], [30.5, 3.35, -3.35, 3.25, 0],
    ],
    tail: [
      [0, 2.0, 1.3, 0.3, 1.65], [1, 2.25, 0.95, 0.58, 1.6], [2.4, 2.52, 0.45, 0.95, 1.48], [4.6, 2.83, -0.3, 1.46, 1.24], [7.6, 3.09, -1.15, 2.02, 0.9], [10.8, 3.25, -1.94, 2.52, 0.55], [14, 3.325, -2.6, 2.92, 0.23], [17.4, 3.35, -3.12, 3.17, 0.05], [20.5, 3.35, -3.35, 3.25, 0],
    ],
  },
  glass: { front: [[0.05, 2.98], [1.0, 2.86], [0.88, 3.4], [0.05, 3.56]], side: [[[4.62, 2.84], [5.4, 2.8], [5.4, 3.34], [5.12, 3.36]], [[5.5, 2.8], [6.05, 2.84], [5.95, 3.22], [5.5, 3.33]]] },
  windows: { from: 4.6, to: BODY - 10.4, pitch: 0.508, z: 0.62, wide: 0.27, high: 0.39 },
  upperWindows: { from: 8.3, to: 21.6, pitch: 0.508, z: 3.0, wide: 0.25, high: 0.36 },
  doors: [{ station: 9.4, ...cabinDoor }, { station: 18.2, ...cabinDoor }, { station: 29.6, ...cabinDoor }, { station: 42.3, ...cabinDoor }, { station: BODY - 11.8, ...cabinDoor }, { station: 17.4, z: 2.95, wide: 0.95, high: 1.6 }],
  wing: {
    lead: 20.4, side: 3.1, z: 3.45, root: 14.6, kink: [12.2, 8.9], tip: 3.9, half: 31, sweep: 41, dihedral: 6.5, thick: [0.13, 0.09, 0.08], twist: [3, 1, -2],
    winglet: { height: 1.83, bend: 0.15, cant: 61, sweep: 58, top: 1.15 },
    flaps: { slats: [8, 14.6, 18.2, 23.6, 27.4], from: 3.6, split: 11.4, to: 21.4 }, aileron: { from: 23.6, to: 29.8 }, tracks: [{ x: 5.8, length: 5.2 }, { x: 9.6, length: 4.8 }, { x: 15, length: 4.4 }, { x: 19, length: 4.0 }],
  },
  fairing: { ahead: 4.4, behind: 3.6, wide: 3.22, high: 1.5, z: 3.4 },
  engines: [{ x: 11.71, clear: 1.0, ahead: 5.4, ...engine }, { x: 20.78, clear: 1.72, ahead: 5.2, ...engine }],
  fin: { lead: BODY - 14.4, top: 19.4, root: 11.3, tip: 3.9, sweep: 49, fillet: 2.4, statusFrom: 0.42 },
  plane: { lead: BODY - 11.6, z: 7.0, span: 22.17, root: 7.9, tip: 2.4, sweep: 38, dihedral: 7 },
  gear: { main: MAIN - 1.53, nose: NOSE, track: 11, mainR: 0.62, mainWidth: 0.47, mainGap: 1.12, axles: 1.47, body: { x: 1.92, station: MAIN + 1.53 }, noseR: 0.62, noseWidth: 0.42, noseGap: 0.91 },
}
export const b744 = (): Shape => jet(plan)
