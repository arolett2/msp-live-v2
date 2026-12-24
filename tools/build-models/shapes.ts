// The 33 bundled models. 23 are built from one type's published dimensions; 10 are generic shapes, stretched to the
// length and span of each type that has no model of its own.
import type { Vec3 } from '@msp-live/model'
import { airliner } from './airliner.ts'
import type { Airliner } from './airliner.ts'
import { BELLY, DARK, Mesh, ROTOR, VEHICLE, WHITE, WING, add, box, disc, fin, loft, nacelle, strut, sub, surface, tan, wheel, wings } from './parts.ts'
import type { Colour, Section } from './parts.ts'

export interface Shape {
  length: number; span: number
  body: Mesh
  status: Mesh                         // shows arriving or departing
  gear?: Mesh                          // hidden in cruise; without it the wheels always show
  propellers?: Mesh                    // see-through discs
  rotor?: { mesh: Mesh; at: Vec3; turnsPerSecond: number }
  wheels: { at: Vec3; main: boolean }[]
  lights: Record<'leftWing' | 'rightWing' | 'tail' | 'beacon' | 'landing', Vec3>
}
/** `type`: the one it is built for. `relatives`: close types that are drawn as this one, stretched. */
export type Bundled = { id: string; build: () => Shape } & ({ type: string; relatives?: string[] } | { generic: string; name: string })

type Doors = Airliner['doors']
type Engines = Airliner['engines']

// ---------------------------------------------------------------- one type each, at true size

const CEO: Engines = { x: [5.75], diameter: 2.15, length: 4.4, clear: 0.56, forward: 2.6 }
const NEO: Engines = { x: [5.75], diameter: 2.45, length: 4.9, clear: 0.5, forward: 3.0 }
const a320 = (length: number, main: number, engines: Engines, lastWindow: number, doors: Doors) => () => airliner({
  length, span: 35.8, width: 3.95, height: 4.14, belly: 1.88, nose: 'airbus', noseLength: 5.2, tailLength: 7.6, tailUp: 0.5,
  wing: { lead: main - 6.3, root: 6.4, tip: 1.55, sweep: 27, dihedral: 5.1, z: 0.62, tipStyle: 'sharklet', tipHeight: 2.4 },
  engines, tail: { lead: length - 8.6, height: 5.9, root: 5.7, tip: 2.0, sweep: 34, plane: { lead: length - 6.4, z: 0.1 }, planeSpan: 12.45, planeRoot: 3.3, planeTip: 1.3, planeSweep: 30 },
  gear: { main, nose: 5.96, track: 7.59, mainR: 0.585, mainWidth: 0.42, noseR: 0.38, noseWidth: 0.25 },
  doors, windows: { from: 7, to: lastWindow, pitch: 0.533, width: 0.24, height: 0.33 },
})
const A319: Doors = [[5.6, 0.81, 1.85], [14.3, 0.5, 0.95], [29.3, 0.81, 1.85]]
const A320: Doors = [[5.6, 0.81, 1.85], [15.5, 0.5, 0.95], [16.3, 0.5, 0.95], [33.0, 0.81, 1.85]]
const A321: Doors = [[5.6, 0.81, 1.85], [13.0, 0.81, 1.85], [27.5, 0.81, 1.85], [39.6, 0.81, 1.85]]

const b737 = (length: number, main: number, lastWindow: number, doors: Doors, max = false) => () => airliner({
  length, span: max ? 35.9 : 35.8, width: 3.76, height: 4.01, belly: 1.25, nose: 'boeing', noseLength: 5.6, tailLength: 7.9, tailUp: max ? 0.4 : 0.62,
  wing: { lead: main - 6.1, root: 6.0, tip: 1.35, sweep: 28, dihedral: 6, z: 0.55, tipStyle: max ? 'split' : 'blended', tipHeight: max ? 2.9 : 2.45 },
  engines: max ? { x: [4.9], diameter: 2.06, length: 4.6, clear: 0.43, forward: 3.3, flat: 0.08 } : { x: [4.9], diameter: 1.88, length: 4.2, clear: 0.46, forward: 3.0, flat: 0.12 },
  tail: { lead: length - 9.4, height: 6.6, root: 6.2, tip: 1.9, sweep: 35, dorsal: 3.2, plane: { lead: length - 6.6, z: 0.12 }, planeSpan: 14.35, planeRoot: 3.6, planeTip: 1.2, planeSweep: 30, planeDihedral: 7 },
  gear: { main, nose: 4.0, track: 5.72, mainR: 0.565, mainWidth: 0.4, noseR: 0.345, noseWidth: 0.23 },
  doors, windows: { from: 4.8, to: lastWindow, pitch: 0.508, width: 0.25, height: 0.35 },
})
const B737: Doors = [[4.4, 0.86, 1.83], [14.1, 0.51, 0.97], [29.9, 0.76, 1.66]]
const B738: Doors = [[4.4, 0.86, 1.83], [17.2, 0.51, 0.97], [18.0, 0.51, 0.97], [35.8, 0.76, 1.66]]
const B739: Doors = [[4.4, 0.86, 1.83], [17.2, 0.51, 0.97], [18.0, 0.51, 0.97], [26.3, 0.81, 1.5], [38.4, 0.76, 1.66]]

// Tall main gear with two axles, swept tips.
const b757 = (length: number, main: number) => () => airliner({
  length, span: 38, width: 3.76, height: 4.05, belly: 2.15, nose: 'boeing', noseLength: 5.9, tailLength: 9.3, tailUp: 0.52,
  wing: { lead: main - 7.9, root: 8.1, tip: 1.47, sweep: 29, dihedral: 5, z: 0.48, tipStyle: 'blended', tipHeight: 3.3 },
  engines: { x: [5.9], diameter: 2.55, length: 5.65, clear: 0.86, forward: 3.6 },
  tail: { lead: length - 10.7, height: 7.5, root: 7.3, tip: 2.1, sweep: 36, dorsal: 2.1, plane: { lead: length - 7 }, planeSpan: 15, planeRoot: 4.6, planeTip: 1.4, planeSweep: 32, planeDihedral: 7 },
  gear: { main, nose: 5.3, track: 7.32, wheels: 4, mainR: 0.57, mainWidth: 0.41, noseR: 0.4, noseWidth: 0.25 },
  doors: [[4.9, 0.88, 1.86], [main - 10, 0.88, 1.86], [main + 4, 0.83, 1.65], [length - 4.9, 0.88, 1.86]],
  windows: { from: 5.9, to: length - 5.6, pitch: 0.51, width: 0.25, height: 0.36 },
})
const a330 = (long: boolean, neo: boolean) => () => {
  const length = long ? 63.7 : 58.8, main = long ? 34.5 : 31.3
  return airliner({
    length, span: neo ? 64 : 60.3, width: 5.64, height: 5.64, belly: 2.05, nose: 'wide', noseLength: 7.8, tailLength: 12.8, tailUp: 0.46,
    wing: { lead: main - 10.9, root: 11.9, tip: neo ? 1.65 : 2.3, sweep: 33, dihedral: 5, z: 0.86, tipStyle: neo ? 'sharklet' : 'canted', tipHeight: neo ? 3.6 : 2.3 },
    engines: { x: [9.6], diameter: neo ? 3.55 : 3.06, length: neo ? 7.2 : 6.2, clear: 0.81, forward: neo ? 5 : 4 },
    tail: { lead: length - 14.2, height: long ? 8.8 : 9.55, root: 10.3, tip: 3.25, sweep: 41, plane: { lead: length - 10.3 }, planeSpan: 19.4, planeRoot: 5.8, planeTip: 1.8, planeSweep: 35 },
    gear: { main, nose: 5.7, track: 10.68, wheels: 4, mainR: 0.65, mainWidth: 0.46, noseR: 0.47, noseWidth: 0.31 },
    doors: [[6.7, 1.07, 1.94], [main - 14, 1.07, 1.94], [main + 6, 1.07, 1.94], [length - 6.3, 1.07, 1.94]],
    windows: { from: 7.8, to: length - 7.4, pitch: 0.53, width: 0.27, height: 0.4 },
  })
}
const a220 = (length: number, main: number, wheelbase: number, lastWindow: number, doors: Doors) => () => airliner({
  length, span: 35.1, width: 3.7, height: 3.7, belly: 1.5, nose: 'a220', noseLength: 5.0, tailLength: 7.2, tailUp: 0.55,
  wing: { lead: main - 5.8, root: 5.8, tip: 1.25, sweep: 26, dihedral: 5, z: 0.5 },
  engines: { x: [5.25], diameter: 2.3, length: 4.7, clear: 0.6, forward: 3.1 },
  tail: { lead: length - 8.3, height: 6.0, root: 5.9, tip: 2.3, sweep: 37, plane: { lead: length - 6.2, z: 0.12 }, planeSpan: 11.6, planeRoot: 3.2, planeTip: 1.2, planeSweep: 32 },
  gear: { main, nose: main - wheelbase, track: 6.7, mainR: 0.53, mainWidth: 0.37, noseR: 0.33, noseWidth: 0.22 },
  doors, windows: { from: 6.2, to: lastWindow, pitch: 0.55, width: 0.3, height: 0.42 },
})
interface Crj { length: number; span: number; main: number; wheelbase: number; engineStation: number; lastWindow: number; doors: Doors }
const crj = ({ length, span, main, wheelbase, engineStation, lastWindow, doors }: Crj) => () => airliner({
  length, span, width: 2.69, height: 2.69, belly: 0.95, nose: 'crj', noseLength: 5.4, tailLength: 6.4, tailUp: 0.45,
  wing: { lead: main - 3.9, root: 4.6, tip: 1.05, sweep: 27, dihedral: 2.5, z: 0.3, tipStyle: 'canted', tipHeight: 1.25 },
  engines: { station: engineStation, diameter: 1.45, length: 3.6, z: 0.42, gap: 0.42 },
  tail: { lead: length - 7.0, height: 4.1, root: 4.5, tip: 3.1, sweep: 43, statusFrom: 0.3, plane: 'on top', planeSpan: 8.5, planeRoot: 2.3, planeTip: 1.1, planeSweep: 30, planeDihedral: -3 },
  gear: { main, nose: main - wheelbase, track: 4.0, mainR: 0.43, mainWidth: 0.3, noseR: 0.3, noseWidth: 0.18 },
  doors, windows: { from: 4.6, to: lastWindow, pitch: 0.508, width: 0.24, height: 0.3 },
})
const e175 = (span: number, tipStyle: 'ejet' | 'fence') => () => airliner({
  length: 31.68, span, width: 3.01, height: 3.35, belly: 1.25, nose: 'ejet', noseLength: 4.6, tailLength: 6.6, tailUp: 0.5,
  wing: { lead: 13, root: 5.2, tip: 1.3, sweep: 25, dihedral: 5, z: 0.4, tipStyle, tipHeight: 2.0 },
  engines: { x: [4.35], diameter: 1.55, length: 3.4, clear: 0.5, forward: 2.2 },
  tail: { lead: 24.58, height: 5.2, root: 4.6, tip: 1.9, sweep: 38, plane: { lead: 26.28, z: 0.16 }, planeSpan: 10.0, planeRoot: 2.7, planeTip: 1.1, planeSweep: 31 },
  gear: { main: 18.0, nose: 3.5, track: 5.2, mainR: 0.47, mainWidth: 0.33, noseR: 0.31, noseWidth: 0.2 },
  doors: [[3.7, 0.86, 1.83], [13.9, 0.51, 0.92], [27.6, 0.76, 1.65]], windows: { from: 5.3, to: 26.6, pitch: 0.55, width: 0.28, height: 0.38 },
})
const b744 = () => airliner({
  length: 70.66, span: 64.44, width: 6.5, height: 7.0, belly: 2.6, nose: 'wide', noseLength: 9.5, tailLength: 15, tailUp: 0.4, hump: { to: 26, height: 2.3 },
  wing: { lead: 26.0, root: 14.5, tip: 4.0, sweep: 40, dihedral: 7, z: 0.9, tipStyle: 'canted', tipHeight: 1.8 },
  engines: { x: [12.1, 21.4], diameter: 2.85, length: 6.8, clear: 1.3, forward: 4.0 },
  tail: { lead: 55.16, height: 10.0, root: 11.0, tip: 3.5, sweep: 45, plane: { lead: 59.16 }, planeSpan: 22.2, planeRoot: 6.5, planeTip: 2.2, planeSweep: 37 },
  gear: { main: 37.6, nose: 12.2, track: 11.0, wheels: 4, mainR: 0.62, mainWidth: 0.45, noseR: 0.62, noseWidth: 0.4, body: [[1.9, 40.5, 4], [-1.9, 40.5, 4]] },
  doors: [[11.8, 1.07, 1.93], [21.5, 1.07, 1.93], [35.0, 1.07, 1.93], [47.5, 1.07, 1.93], [58.5, 1.07, 1.93]], windows: { from: 10.5, to: 60, pitch: 0.51, width: 0.3, height: 0.42 },
})

// ---------------------------------------------------------------- generic shapes

const narrowbody = () => airliner({
  length: 38, span: 35.8, width: 3.9, height: 4.0, belly: 1.6, nose: 'airbus', noseLength: 5.2, tailLength: 7.6, tailUp: 0.55,
  wing: { lead: 13.2, root: 6.2, tip: 1.5, sweep: 27, dihedral: 5.5, z: 0.6 },
  engines: { x: [5.7], diameter: 2.1, length: 4.4, clear: 0.5, forward: 2.6 },
  tail: { lead: 29.6, height: 6.0, root: 5.6, tip: 2.0, sweep: 35, plane: { lead: 31.8 }, planeSpan: 12.8, planeRoot: 3.3, planeTip: 1.3, planeSweep: 30 },
  gear: { main: 19.4, nose: 5.5, track: 7.0, mainR: 0.57, mainWidth: 0.4, noseR: 0.37, noseWidth: 0.24 },
  doors: [[5.4, 0.81, 1.85], [33.5, 0.81, 1.85]], windows: { from: 7, to: 32, pitch: 0.53, width: 0.24, height: 0.33 },
})
const widebody = () => airliner({
  length: 64, span: 61, width: 5.9, height: 6.1, belly: 2.2, nose: 'wide', noseLength: 8.2, tailLength: 13, tailUp: 0.42,
  wing: { lead: 24.5, root: 11.5, tip: 2.9, sweep: 33, dihedral: 6, z: 0.8, tipStyle: 'sharklet', tipHeight: 3.2 },
  engines: { x: [9.9], diameter: 3.4, length: 6.6, clear: 0.8, forward: 4.2 },
  tail: { lead: 50, height: 9.2, root: 10.0, tip: 3.2, sweep: 43, plane: { lead: 53.5 }, planeSpan: 20.0, planeRoot: 5.6, planeTip: 2.0, planeSweep: 35 },
  gear: { main: 34.5, nose: 8.5, track: 10.7, wheels: 4, mainR: 0.63, mainWidth: 0.46, noseR: 0.5, noseWidth: 0.34 },
  doors: [[8.2, 1.07, 1.93], [20.5, 1.07, 1.93], [40.0, 1.07, 1.93], [57.5, 1.07, 1.93]], windows: { from: 9.8, to: 56, pitch: 0.53, width: 0.27, height: 0.4 },
})
const widebody4 = () => airliner({
  length: 68, span: 63, width: 5.9, height: 6.1, belly: 2.3, nose: 'wide', noseLength: 8.2, tailLength: 13.5, tailUp: 0.42,
  wing: { lead: 25.5, root: 12, tip: 3.0, sweep: 33, dihedral: 6, z: 0.8, tipStyle: 'canted', tipHeight: 2.2 },
  engines: { x: [10.5, 19.5], diameter: 2.6, length: 5.8, clear: 1.3, forward: 3.6 },
  tail: { lead: 53.5, height: 9.4, root: 10.0, tip: 3.2, sweep: 43, plane: { lead: 57 }, planeSpan: 21.0, planeRoot: 5.8, planeTip: 2.0, planeSweep: 35 },
  gear: { main: 36.5, nose: 9.0, track: 10.7, wheels: 4, mainR: 0.63, mainWidth: 0.46, noseR: 0.5, noseWidth: 0.34, body: [[0, 39.5, 4]] },
  doors: [[8.2, 1.07, 1.93], [21.0, 1.07, 1.93], [42.0, 1.07, 1.93], [60.5, 1.07, 1.93]], windows: { from: 9.8, to: 59, pitch: 0.53, width: 0.27, height: 0.4 },
})
const widebody3 = () => airliner({
  length: 60, span: 50, width: 6.0, height: 6.0, belly: 2.2, nose: 'wide', noseLength: 8.0, tailLength: 12, tailUp: 0.35,
  wing: { lead: 22.5, root: 10.5, tip: 2.6, sweep: 35, dihedral: 6, z: 0.8, tipStyle: 'fence' },
  engines: { x: [8.8], diameter: 2.9, length: 6.0, clear: 0.8, forward: 3.8, inTail: true },
  tail: { lead: 49, height: 8.5, root: 8.5, tip: 3.0, sweep: 42, plane: { lead: 51 }, planeSpan: 18.0, planeRoot: 5.0, planeTip: 1.8, planeSweep: 35 },
  gear: { main: 31.5, nose: 7.5, track: 10.6, wheels: 4, mainR: 0.63, mainWidth: 0.46, noseR: 0.5, noseWidth: 0.34, body: [[0, 33.5, 2]] },
  doors: [[8.0, 1.07, 1.93], [19.5, 1.07, 1.93], [37.5, 1.07, 1.93], [51.5, 1.07, 1.93]], windows: { from: 9.5, to: 50, pitch: 0.53, width: 0.27, height: 0.4 },
})
const regional = () => airliner({
  length: 29.9, span: 20.0, width: 2.28, height: 2.28, belly: 0.85, nose: 'crj', noseLength: 4.6, tailLength: 5.8, tailUp: 0.45,
  wing: { lead: 12.6, root: 3.9, tip: 1.0, sweep: 23, dihedral: 3, z: 0.25, tipStyle: 'canted', tipHeight: 0.9 },
  engines: { station: 20.6, diameter: 1.35, length: 3.6, z: 0.4, gap: 0.4 },
  tail: { lead: 23.6, height: 3.8, root: 4.2, tip: 2.8, sweep: 40, statusFrom: 0.3, plane: 'on top', planeSpan: 7.6, planeRoot: 2.1, planeTip: 1.0, planeSweep: 28 },
  gear: { main: 16.6, nose: 3.2, track: 4.1, mainR: 0.42, mainWidth: 0.28, noseR: 0.3, noseWidth: 0.18 },
  doors: [[3.2, 0.86, 1.7], [22.5, 0.6, 1.2]], windows: { from: 4.3, to: 21.5, pitch: 0.52, width: 0.24, height: 0.3 },
})
const bizjet = () => airliner({
  length: 20, span: 19.5, width: 2.4, height: 2.4, belly: 0.55, nose: 'crj', noseLength: 3.6, tailLength: 4.6, tailUp: 0.4,
  wing: { lead: 7.6, root: 3.6, tip: 1.1, sweep: 28, dihedral: 3, z: 0.25, tipStyle: 'canted', tipHeight: 1.0 },
  engines: { station: 13.0, diameter: 1.1, length: 2.9, z: 0.4, gap: 0.3 },
  tail: { lead: 15.0, height: 3.0, root: 3.3, tip: 2.2, sweep: 40, statusFrom: 0.3, plane: 'on top', planeSpan: 6.8, planeRoot: 1.7, planeTip: 0.9, planeSweep: 30 },
  gear: { main: 10.6, nose: 2.6, track: 3.3, mainR: 0.33, mainWidth: 0.2, noseR: 0.22, noseWidth: 0.14 },
  doors: [[2.6, 0.8, 1.5]], windows: { from: 4.2, to: 11.5, pitch: 0.85, width: 0.42, height: 0.34 },
})

// The simple fuselage of the turboprop and the light aircraft, with its cockpit glazing.
function fuselage(m: Mesh, length: number, r: number, zc: number, { nose, tail, up, droop }: { nose: number; tail: number; up: number; droop: number }): void {
  const sections: Section[] = []
  for (const [f, k] of [[0, 0.06], [0.08, 0.5], [0.25, 0.75], [0.5, 0.9], [0.75, 0.97], [1, 1]] as const)
    sections.push({ y: length / 2 - f * nose * length, z: zc - droop * r * (1 - f), rx: r * k, rz: r * k })
  for (const [f, k] of [[0, 1], [0.35, 0.86], [0.7, 0.55], [1, 0.16]] as const)
    sections.push({ y: -length / 2 + tail * length * (1 - f), z: zc + up * r * f, rx: r * k, rz: r * (k * 0.85 + 0.15 * (1 - f)) })
  loft(m, sections, { n: 18 })
  loft(m, sections.filter((q) => Math.abs(q.rx - r) < 1e-6), { n: 18, colour: BELLY, from: Math.PI * 1.2, to: Math.PI * 1.8, scale: 1.006, caps: false })
  loft(m, sections.slice(1, 4), { n: 18, colour: DARK, from: Math.PI * 0.12, to: Math.PI * 0.88, scale: 1.02, caps: false })
}
const PROPELLER: Colour = [0.12, 0.12, 0.13]

// High wing, underslung nacelles with the propellers and the main gear, T-tail.
function turboprop(): Shape {
  const body = new Mesh(), status = new Mesh(), gear = new Mesh(), propellers = new Mesh()
  const length = 27, span = 27, r = 1.35, zc = r * 1.2, half = span / 2
  fuselage(body, length, r, zc, { nose: 0.11, tail: 0.3, up: 0.7, droop: 0.12 })
  const wingY = length * 0.1, wingZ = zc + r * 0.95
  wings(body, { y: wingY, z: wingZ, half, root: 2.9, tip: 1.5, sweep: 3, dihedral: 2, thick: 0.16, x0: 0 })
  const engineX = half * 0.32, engineY = wingY + 2.6, engineZ = wingZ - 0.55
  for (const side of [1, -1]) {
    nacelle(body, side * engineX, engineY, engineZ, 6.2, 0.62, { fan: false })
    disc(propellers, [side * engineX, engineY + 0.15, engineZ], 1.95, PROPELLER, 28)
  }
  const finY = -length / 2 + 5.2, finZ = zc + r * 0.65, h = 4.4
  fin(body, status, { y: finY, z: finZ, h, root: 4.6, tip: 2.6, sweep: 32, statusFrom: 0.35 })
  wings(body, { y: finY - tan(32) * h + 0.6, z: finZ + h, half: 4.0, root: 2.0, tip: 1.2, sweep: 10, dihedral: 0, thick: 0.1, x0: 0 })
  const mainY = wingY - 2.4, noseY = length / 2 - 2.3, R = 0.45
  for (const side of [1, -1]) {
    strut(gear, side * engineX, mainY, R, engineZ - 0.3, 0.1)
    for (const k of [-1, 1]) wheel(gear, [side * engineX + k * 0.22, mainY, R], R, 0.28)
  }
  strut(gear, 0, noseY, 0.3, zc - r * 0.8, 0.07)
  for (const k of [-1, 1]) wheel(gear, [k * 0.14, noseY, 0.3], 0.3, 0.18)
  return {
    length, span, body, status, gear, propellers,
    wheels: [{ at: [engineX, mainY, 0], main: true }, { at: [-engineX, mainY, 0], main: true }, { at: [0, noseY, 0], main: false }],
    lights: { leftWing: [-half, wingY - 0.7, wingZ + 0.4], rightWing: [half, wingY - 0.7, wingZ + 0.4], tail: [0, -length / 2, zc + r * 0.7], beacon: [0, 0, wingZ + 0.4], landing: [0, noseY + 0.4, 1.0] },
  }
}
// High wing, nose propeller, fixed gear, ordinary tail.
function light(): Shape {
  const body = new Mesh(), status = new Mesh(), propellers = new Mesh()
  const length = 8.3, span = 11, r = 0.62, zc = 1.25, half = span / 2, wingY = 0.9, wingZ = zc + r * 0.98
  fuselage(body, length, r, zc, { nose: 0.16, tail: 0.45, up: 0.5, droop: 0 })
  wings(body, { y: wingY, z: wingZ, half, root: 1.6, tip: 1.2, sweep: 0, dihedral: 1.5, thick: 0.15, x0: 0 })
  for (const side of [1, -1]) {
    surface(body, [side * r * 0.8, 0.5, zc - r * 0.2], 0.25, [side * 2.0, 0.2, wingZ - 0.1], 0.25, 0.25, [1, 0, 0]) // wing strut
    wheel(body, [side * 1.15, 0.6, 0.25], 0.25, 0.16)
    surface(body, [side * 0.4, 0.66, zc - r * 0.6], 0.16, [side * 1.08, 0.66, 0.25], 0.12, 0.4, [1, 0, 0]) // from the cabin out to the wheel
  }
  const noseY = length / 2 - 0.6
  wheel(body, [0, noseY, 0.22], 0.22, 0.13); strut(body, 0, noseY, 0.22, zc - r * 0.5, 0.04)
  disc(propellers, [0, length / 2 + 0.05, zc - 0.05], 0.95, PROPELLER, 28)
  const finZ = zc + r * 0.4
  fin(body, status, { y: -length / 2 + 1.55, z: finZ, h: 1.3, root: 1.3, tip: 0.8, sweep: 30, statusFrom: 0.4 })
  wings(body, { y: -length / 2 + 1.25, z: zc + r * 0.35, half: 1.7, root: 0.9, tip: 0.65, sweep: 5, dihedral: 0, thick: 0.1, x0: 0 })
  return {
    length, span, body, status, propellers,
    wheels: [{ at: [-1.15, 0.6, 0], main: true }, { at: [1.15, 0.6, 0], main: true }, { at: [0, noseY, 0], main: false }],
    lights: { leftWing: [-half, wingY - 0.6, wingZ + 0.15], rightWing: [half, wingY - 0.6, wingZ + 0.15], tail: [0, -length / 2, zc + 0.4], beacon: [0, -length / 2 + 0.6, finZ + 1.3], landing: [0, wingY, wingZ] },
  }
}
// Teardrop cabin, tail boom, skids, and a rotor that turns. Its length runs from the front of the rotor to the tail.
function helicopter(): Shape {
  const body = new Mesh(), status = new Mesh(), blades = new Mesh(), zc = 1.55
  loft(body, [{ y: 3.1, z: zc - 0.15, rx: 0.08, rz: 0.08 }, { y: 2.8, z: zc - 0.12, rx: 0.65, rz: 0.6 }, { y: 2.2, z: zc, rx: 0.95, rz: 0.95 }, { y: 1.2, z: zc + 0.08, rx: 1.0, rz: 1.02 },
    { y: 0, z: zc + 0.1, rx: 0.95, rz: 0.95 }, { y: -1.0, z: zc + 0.25, rx: 0.6, rz: 0.7 }, { y: -1.8, z: zc + 0.45, rx: 0.3, rz: 0.35 },
    { y: -6.05, z: zc + 0.55, rx: 0.16, rz: 0.18 }, { y: -6.45, z: zc + 0.55, rx: 0.06, rz: 0.06 }])
  loft(body, [{ y: 2.75, z: zc - 0.1, rx: 0.7, rz: 0.65 }, { y: 2.2, z: zc + 0.02, rx: 0.97, rz: 0.97 }, { y: 1.5, z: zc + 0.06, rx: 1.02, rz: 1.04 }],
    { colour: DARK, from: -0.1, to: Math.PI + 0.1, scale: 1.02, caps: false })
  loft(body, [{ y: 0.8, z: zc + 0.95, rx: 0.45, rz: 0.3 }, { y: -0.9, z: zc + 0.85, rx: 0.4, rz: 0.25 }], { n: 10, colour: WING }) // engine fairing
  fin(body, status, { y: -5.45, z: zc + 0.4, h: 1.5, root: 1.0, tip: 0.6, sweep: 35, statusFrom: 0.3 })
  wings(body, { y: -4.65, z: zc + 0.55, half: 0.9, root: 0.55, tip: 0.4, sweep: 0, dihedral: 0, thick: 0.12, x0: 0 })
  for (const side of [1, -1]) {
    loft(body, [{ y: 2.4, z: 0.2, rx: 0.06, rz: 0.06 }, { y: 2.2, z: 0.06, rx: 0.06, rz: 0.06 }, { y: -1.6, z: 0.06, rx: 0.06, rz: 0.06 }], { n: 8, colour: ROTOR, x: side * 1.05 })
    for (const y of [1.2, -0.6]) box(body, [side * 0.8, y, 0.45], [0.55, 0.09, 0.75], ROTOR)
  }
  box(body, [0, 0, zc + 1.35], [0.16, 0.16, 0.55], ROTOR) // mast
  for (const a of [0, Math.PI / 2]) for (const side of [1, -1]) {
    const c = Math.cos(a), s = Math.sin(a), R = 5.1, end: Vec3 = [side * c * R, side * s * R, 0], w: Vec3 = [-s * 0.17, c * 0.17, 0]
    for (const z of [0.03, -0.03]) blades.quad(add([0, 0, z], w), add(end, w), sub(end, w), sub([0, 0, z], w), ROTOR, [0, 0, -z])
  }
  box(blades, [0, 0, 0], [0.4, 0.4, 0.2], ROTOR)
  return {
    length: 12.2, span: 10.2, body, status, rotor: { mesh: blades, at: [0, 0, zc + 1.65], turnsPerSecond: 6.5 },
    wheels: [{ at: [-1.05, -1.6, 0], main: true }, { at: [1.05, -1.6, 0], main: true }, { at: [0, 2.2, 0], main: false }], // the ends of the skids
    lights: { leftWing: [-1.1, 0, zc], rightWing: [1.1, 0, zc], tail: [0, -6.45, zc + 0.55], beacon: [0, -6.05, zc + 1.95], landing: [0, 2.9, zc - 0.3] },
  }
}
// Cab and body, with a light bar on the roof that shows the status colour.
function vehicle(): Shape {
  const body = new Mesh(), status = new Mesh()
  box(body, [0, -0.6, 1.35], [2.3, 4.2, 2.1], VEHICLE)
  box(body, [0, 2.15, 1.05], [2.3, 1.4, 1.5], VEHICLE)
  box(body, [0, 2.86, 1.35], [2.0, 0.04, 0.6], DARK) // windscreen
  box(status, [0, 2.0, 1.86], [1.4, 0.3, 0.14], WHITE)
  for (const side of [1, -1]) {
    box(body, [side * 1.16, 2.15, 1.4], [0.02, 1.0, 0.55], DARK)
    for (const y of [-2.0, 1.9]) box(body, [side * 1.0, y, 0.38], [0.35, 0.76, 0.76], [0.12, 0.12, 0.13])
  }
  return {
    length: 5.58, span: 2.35, body, status,
    wheels: [{ at: [-1.0, -2.0, 0], main: true }, { at: [1.0, -2.0, 0], main: true }, { at: [0, 1.9, 0], main: false }],
    lights: { leftWing: [-1.15, 2.6, 1.0], rightWing: [1.15, 2.6, 1.0], tail: [0, -2.7, 1.3], beacon: [0, 2.0, 2.0], landing: [0, 2.9, 1.0] },
  }
}

export const BUNDLED: Bundled[] = [
  { id: 'a319', type: 'A319', relatives: ['A318'], build: a320(33.84, 17.0, CEO, 27.5, A319) },
  { id: 'a320', type: 'A320', build: a320(37.57, 18.6, CEO, 31.3, A320) },
  { id: 'a321', type: 'A321', build: a320(44.5, 22.9, CEO, 38.2, A321) },
  { id: 'a20n', type: 'A20N', relatives: ['A19N'], build: a320(37.57, 18.6, NEO, 31.3, A320) },
  { id: 'a21n', type: 'A21N', build: a320(44.5, 22.9, NEO, 38.2, A321) },
  { id: 'b737', type: 'B737', relatives: ['B734'], build: b737(33.6, 16.6, 28.9, B737) },
  { id: 'b738', type: 'B738', build: b737(39.5, 19.6, 34.8, B738) },
  { id: 'b739', type: 'B739', build: b737(42.1, 21.2, 37.4, B739) },
  { id: 'b38m', type: 'B38M', relatives: ['B37M'], build: b737(39.5, 19.6, 34.8, B738, true) },
  { id: 'b39m', type: 'B39M', relatives: ['B3XM'], build: b737(42.16, 21.2, 37.4, B739, true) },
  { id: 'b752', type: 'B752', build: b757(47.3, 24.7) },
  { id: 'b753', type: 'B753', build: b757(54.4, 29) },
  { id: 'a332', type: 'A332', build: a330(false, false) },
  { id: 'a333', type: 'A333', build: a330(true, false) },
  { id: 'a338', type: 'A338', build: a330(false, true) },
  { id: 'a339', type: 'A339', build: a330(true, true) },
  { id: 'bcs1', type: 'BCS1', build: a220(35.0, 17.6, 12.9, 29.4, [[4.9, 0.81, 1.83], [30.9, 0.76, 1.68]]) },
  { id: 'bcs3', type: 'BCS3', build: a220(38.7, 19.8, 14.835, 33.1, [[4.9, 0.81, 1.83], [17.4, 0.51, 0.97], [34.6, 0.76, 1.68]]) },
  { id: 'crj7', type: 'CRJ7', relatives: ['CRJ1', 'CRJ2'], build: crj({ length: 32.5, span: 23.2, main: 18.5, wheelbase: 14.8, engineStation: 22.6, lastWindow: 23.5, doors: [[3.6, 0.86, 1.7], [12.4, 0.51, 0.92], [24.6, 0.6, 1.2]] }) },
  { id: 'crj9', type: 'CRJ9', relatives: ['CRJX'], build: crj({ length: 36.2, span: 24.9, main: 20.6, wheelbase: 17.3, engineStation: 26.2, lastWindow: 27.4, doors: [[3.6, 0.86, 1.7], [14.0, 0.51, 0.92], [14.8, 0.51, 0.92], [28.3, 0.6, 1.2]] }) },
  { id: 'e75s', type: 'E75S', relatives: ['E170'], build: e175(26.0, 'fence') },
  { id: 'e75l', type: 'E75L', relatives: ['E190', 'E195', 'E290', 'E295'], build: e175(28.7, 'ejet') },
  { id: 'b744', type: 'B744', relatives: ['B748'], build: b744 },
  { id: 'narrowbody', generic: 'narrowbody', name: 'Two-engined airliner', build: narrowbody },
  { id: 'widebody', generic: 'widebody', name: 'Two-engined wide airliner', build: widebody },
  { id: 'widebody3', generic: 'widebody3', name: 'Three-engined wide airliner', build: widebody3 },
  { id: 'widebody4', generic: 'widebody4', name: 'Four-engined wide airliner', build: widebody4 },
  { id: 'regional', generic: 'regional', name: 'Rear-engined regional jet', build: regional },
  { id: 'bizjet', generic: 'bizjet', name: 'Business jet', build: bizjet },
  { id: 'turboprop', generic: 'turboprop', name: 'Turboprop', build: turboprop },
  { id: 'light', generic: 'light', name: 'Light aircraft', build: light },
  { id: 'heli', generic: 'heli', name: 'Helicopter', build: helicopter },
  { id: 'vehicle', generic: 'vehicle', name: 'Airport vehicle', build: vehicle },
]
