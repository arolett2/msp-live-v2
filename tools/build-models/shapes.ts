// The 34 bundled models. 23 are built from one type's published dimensions; 11 are generic shapes, stretched to the
// length and span of each type that has no model of its own.
import type { Vec3 } from '@msp-live/model'
import { a220 } from './a220.ts'
import { a320 } from './a320.ts'
import { a330 } from './a330.ts'
import { b737 } from './b737.ts'
import { b744 } from './b747.ts'
import { b757 } from './b757.ts'
import { crj } from './crj.ts'
import { FIRST_TIPS, WIDE_TIPS, e175 } from './ejet.ts'
import { bizjet, narrowbody, regional, turboprop, widebody, widebody3, widebody4 } from './generic.ts'
import type { Mesh } from './parts.ts'
import type { Picture } from './picture.ts'
import type { Material } from './glb.ts'
import { helicopter, light } from './small.ts'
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
