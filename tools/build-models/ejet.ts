// The Embraer E175 with its two kinds of wing tip. Its figures (length, span, height, body width, wheelbase, track,
// tailplane) are from Wikipedia and from Embraer's "Aircraft areas and dimensions" as shown on slideshare.net.
import type { Shape } from './shapes.ts'
import { jet } from './jet.ts'
import type { Winglet } from './airframe.ts'
import type { JetPlan } from './jet.ts'

export const e175 = (span: number, winglet: Winglet) => (): Shape => jet(plan(span, winglet))
export const FIRST_TIPS: Winglet = { height: 1.55, bend: 0.2, cant: 77, sweep: 38, top: 0.55 }
export const WIDE_TIPS: Winglet = { height: 1.95, bend: 1.5, cant: 58, sweep: 48, top: 0.42 } // since 2014: longer, and leaning out

function plan(span: number, winglet: Winglet): JetPlan {
  const length = 31.68, main = 14.8
  return {
    span,
    body: {
      length, belly: 1.3, height: 3.35,
      // Short and round, taller than wide.
      nose: [
        [0, -0.52, -0.52, 0, -0.52], [0.05, -0.3, -0.76, 0.26, -0.51], [0.2, -0.05, -0.99, 0.51, -0.48], [0.5, 0.19, -1.2, 0.78, -0.42], [0.9, 0.4, -1.37, 1.02, -0.34], [1.25, 0.55, -1.47, 1.16, -0.27],
        [1.5, 0.74, -1.52, 1.23, -0.23], [1.85, 1.02, -1.57, 1.31, -0.17], [2.2, 1.26, -1.61, 1.37, -0.12], [2.6, 1.45, -1.635, 1.42, -0.07], [3.2, 1.59, -1.66, 1.47, -0.03], [4, 1.655, -1.675, 1.5, 0], [4.8, 1.675, -1.675, 1.505, 0],
      ],
      tail: [
        [0, 0.95, 0.55, 0.18, 0.75], [0.5, 1.07, 0.42, 0.31, 0.75], [1.3, 1.22, 0.2, 0.5, 0.71], [2.6, 1.41, -0.16, 0.78, 0.6], [4.2, 1.55, -0.62, 1.05, 0.42], [5.8, 1.63, -1.04, 1.27, 0.25], [7.4, 1.665, -1.4, 1.43, 0.09], [9, 1.675, -1.675, 1.505, 0],
      ],
    },
    glass: { front: [[0.05, 0.56], [0.92, 0.52], [0.8, 1.08], [0.05, 1.2]], side: [[[1.56, 0.5], [2.5, 0.44], [2.5, 1.0], [2.1, 1.07]], [[2.6, 0.44], [3.05, 0.5], [2.95, 0.88], [2.6, 0.98]]] },
    windows: { from: 5.6, to: length - 6.6, pitch: 0.8, z: 0.42, wide: 0.28, high: 0.39 },
    doors: [{ station: 4.35, z: 0.3, wide: 0.76, high: 1.82 }, { station: length - 5.6, z: 0.3, wide: 0.73, high: 1.62 }],
    wing: {
      lead: main - 3.85, side: 1.48, z: 1.9, root: 5.3, kink: [4.6, 3.35], tip: 1.3, half: span / 2 - 0.6, sweep: 26, dihedral: 5, thick: [0.14, 0.12, 0.105], twist: [2.5, 0.8, -1], winglet,
      flaps: { slats: [3.9, 6.2, 8.5], from: 1.7, split: 4.7, to: 9 }, aileron: { from: 9.2, to: 11.4 }, tracks: [{ x: 3.2, length: 1.9 }, { x: 5.9, length: 1.8 }, { x: 8.3, length: 1.5 }],
    },
    fairing: { ahead: 1.4, behind: 1.6, wide: 1.47, high: 0.62, z: 1.82 },
    engines: [{ x: 4.3, clear: 0.42, ahead: 2.75, radius: 0.83, fan: 0.6, cowl: 2.55, core: 0.95, blades: 28 }],
    fin: { lead: length - 6.7, top: 9.73, root: 4.75, tip: 1.75, sweep: 38, fillet: 1.7, dorsal: 0.95, statusFrom: 0.42 },
    plane: { lead: length - 4.6, z: 3.65, span: 10, root: 3.0, tip: 1.2, sweep: 31, dihedral: 6 },
    gear: { main, nose: 3.4, track: 5.2, mainR: 0.48, mainWidth: 0.33, mainGap: 0.68, noseR: 0.31, noseWidth: 0.19, noseGap: 0.4, bare: true },
  }
}
