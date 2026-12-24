// The 34 bundled models. 23 are built from one type's published dimensions; 11 are generic shapes, stretched to the
// length and span of each type that has no model of its own.
import type { Vec3 } from '@msp-live/model'
import { a320 } from './a320.ts'
import { b737 } from './b737.ts'
import { crj } from './crj.ts'
import { FIRST_TIPS, WIDE_TIPS, e175 } from './ejet.ts'
import { a220 } from './a220.ts'
import { b757 } from './b757.ts'
import { a330 } from './a330.ts'
import { bizjet, narrowbody, regional, widebody, widebody3, widebody4 } from './generic.ts'
import { airliner } from './airliner.ts'
import type { Airliner } from './airliner.ts'
import { BELLY, DARK, Mesh, ROTOR, WHITE, WING, add, box, disc, fin, loft, nacelle, strut, sub, surface, tan, wheel, wings } from './parts.ts'
import type { Colour, Section } from './parts.ts'
import type { Picture } from './picture.ts'
import type { Material } from './glb.ts'
import { emergencyVehicle, serviceVehicle } from './vehicles.ts'

export interface Shape {
  length: number; span: number
  body: Mesh
  status: Mesh                         // shows arriving or departing
  gear?: Mesh                          // hidden in cruise; without it the wheels always show
  propellers?: Mesh                    // see-through discs
  finishes?: { mesh: Mesh; material: Material }[] // glass, metal and rubber, for a body that is not all paint
  rotor?: { mesh: Mesh; at: Vec3; turnsPerSecond: number }
  wheels: { at: Vec3; main: boolean }[]
  lights: Record<'leftWing' | 'rightWing' | 'tail' | 'beacon' | 'landing', Vec3>
  // A detailed one: `body`, `status` and `gear` are for close by, `far` for the rest, and `picture` is on both.
  far?: { body: Mesh; status: Mesh; gear: Mesh; propellers?: Mesh }
  picture?: Picture
}
/** `type`: the one it is built for. `relatives`: close types that are drawn as this one, stretched. */
export type Bundled = { id: string; build: () => Shape } & ({ type: string; relatives?: string[] } | { generic: string; name: string })

type Doors = Airliner['doors']

// ---------------------------------------------------------------- one type each, at true size


// Tall main gear with two axles, swept tips.
const b744 = () => airliner({
  length: 70.66, span: 64.44, width: 6.5, height: 7.0, belly: 2.6, nose: 'wide', noseLength: 9.5, tailLength: 15, tailUp: 0.4, hump: { to: 26, height: 2.3 },
  wing: { lead: 26.0, root: 14.5, tip: 4.0, sweep: 40, dihedral: 7, z: 0.9, tipStyle: 'canted', tipHeight: 1.8 },
  engines: { x: [12.1, 21.4], diameter: 2.85, length: 6.8, clear: 1.3, forward: 4.0 },
  tail: { lead: 55.16, height: 10.0, root: 11.0, tip: 3.5, sweep: 45, plane: { lead: 59.16 }, planeSpan: 22.2, planeRoot: 6.5, planeTip: 2.2, planeSweep: 37 },
  gear: { main: 37.6, nose: 12.2, track: 11.0, wheels: 4, mainR: 0.62, mainWidth: 0.45, noseR: 0.62, noseWidth: 0.4, body: [[1.9, 40.5, 4], [-1.9, 40.5, 4]] },
  doors: [[11.8, 1.07, 1.93], [21.5, 1.07, 1.93], [35.0, 1.07, 1.93], [47.5, 1.07, 1.93], [58.5, 1.07, 1.93]], windows: { from: 10.5, to: 60, pitch: 0.51, width: 0.3, height: 0.42 },
})

// ---------------------------------------------------------------- generic shapes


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

export const BUNDLED: Bundled[] = [
  { id: 'a319', type: 'A319', relatives: ['A318'], build: a320({ length: 33.84, ahead: -1.6, neo: false, exits: [{ station: 14.3 }] }) },
  { id: 'a320', type: 'A320', build: a320({ length: 37.57, ahead: 0, neo: false, exits: [{ station: 15.5 }, { station: 16.3 }] }) },
  { id: 'a321', type: 'A321', build: a320({ length: 44.5, ahead: 4.27, neo: false, exits: [{ station: 13, full: true }, { station: 27.5, full: true }] }) },
  { id: 'a20n', type: 'A20N', relatives: ['A19N'], build: a320({ length: 37.57, ahead: 0, neo: true, exits: [{ station: 15.5 }, { station: 16.3 }] }) },
  { id: 'a21n', type: 'A21N', build: a320({ length: 44.5, ahead: 4.27, neo: true, exits: [{ station: 13, full: true }, { station: 27.5, full: true }] }) },
  { id: 'b737', type: 'B737', relatives: ['B734'], build: b737({ length: 33.6, main: 16.6, exits: [{ station: 14.7 }] }) },
  { id: 'b738', type: 'B738', build: b737({ length: 39.5, main: 19.6, exits: [{ station: 17.2 }, { station: 18.2 }] }) },
  { id: 'b739', type: 'B739', build: b737({ length: 42.1, main: 21.17, exits: [{ station: 18.7 }, { station: 19.7 }, { station: 28.6, middle: true }] }) },
  { id: 'b38m', type: 'B38M', relatives: ['B37M'], build: b737({ length: 39.5, main: 19.6, max: true, exits: [{ station: 17.2 }, { station: 18.2 }] }) },
  { id: 'b39m', type: 'B39M', relatives: ['B3XM'], build: b737({ length: 42.16, main: 21.17, max: true, exits: [{ station: 18.7 }, { station: 19.7 }, { station: 28.6, middle: true }] }) },
  { id: 'b752', type: 'B752', build: b757({ length: 47.3, wheelbase: 18.29, doors: [{ station: 5.2 }, { station: 14.2 }, { station: 30.6, small: true }, { station: 39.6 }] }) },
  { id: 'b753', type: 'B753', build: b757({ length: 54.4, wheelbase: 22.35, doors: [{ station: 5.2 }, { station: 14.2 }, { station: 34.8, small: true }, { station: 46.7 }] }) },
  { id: 'a332', type: 'A332', build: a330({ long: false, neo: false }) },
  { id: 'a333', type: 'A333', build: a330({ long: true, neo: false }) },
  { id: 'a338', type: 'A338', build: a330({ long: false, neo: true }) },
  { id: 'a339', type: 'A339', build: a330({ long: true, neo: true }) },
  { id: 'bcs1', type: 'BCS1', build: a220({ length: 35, main: 17.6, exits: [16.4] }) },
  { id: 'bcs3', type: 'BCS3', build: a220({ length: 38.7, main: 19.55, exits: [17.4, 18.3] }) },
  { id: 'crj7', type: 'CRJ7', relatives: ['CRJ1', 'CRJ2'], build: crj({ length: 32.5, span: 23.2, main: 18.5, engine: 21.5, exits: [16.9] }) },
  { id: 'crj9', type: 'CRJ9', relatives: ['CRJX'], build: crj({ length: 36.2, span: 24.9, main: 20.8, engine: 25.2, exits: [18.3, 19.1] }) },
  { id: 'e75s', type: 'E75S', relatives: ['E170'], build: e175(26, FIRST_TIPS) },
  { id: 'e75l', type: 'E75L', relatives: ['E190', 'E195', 'E290', 'E295'], build: e175(28.7, WIDE_TIPS) },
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
  { id: 'vehicle', generic: 'vehicle', name: 'Service vehicle', build: serviceVehicle },
  { id: 'emergency', generic: 'emergency', name: 'Emergency vehicle', build: emergencyVehicle },
]
