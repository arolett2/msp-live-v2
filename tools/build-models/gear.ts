// The landing gear of a detailed jet: main legs with two wheels or four, and a nose leg.
import type { Vec3 } from '@msp-live/model'
import type { Body } from './fuselage.ts'
import { LOOKS } from './livery.ts'
import { lerp } from './parts.ts'
import { slab, tube, wheel } from './round.ts'
import { both } from './skin.ts'
import type { Finish, Shell } from './skin.ts'

export interface GearPlan {
  main: number; nose: number; track: number; mainR: number; mainWidth: number; mainGap: number /* between the middles of the two tyres */; noseR: number; noseWidth: number; noseGap: number
  axles?: number                       // metres between two axles, if a leg has four wheels
  bare?: boolean                       // no doors over the wheels
  straight?: boolean                   // braced forwards, in a pod, not sideways to the body
  body?: { x: number; station: number; single?: boolean } // more legs, under the body; at x = 0 there is one. `single`: with one axle
}

/** `wingAt`: how high a leg may go at a place without coming out of the wing. */
export function landingGear(plan: GearPlan, body: Body, wingAt: (x: number, y: number) => number, near: boolean): Shell[] {
  const { mainR: R, noseR: r } = plan, x = plan.track / 2, y = body.front - plan.main, ny = body.front - plan.nose, around = near ? (plan.body ? 12 : plan.axles ? 16 : 20) : plan.body ? 6 : plan.axles ? 8 : 10, round = near ? (plan.body ? 8 : 12) : plan.axles ? 5 : 6
  const looks = { tyre: LOOKS.rubber, rim: LOOKS.strut, hub: LOOKS.steel }, bar = (from: Vec3, to: Vec3, radius: number, finish: Finish = LOOKS.strut): Shell => tube(from, to, radius, round, finish)

  // One main leg: a cylinder with a bright piston, a brace to the body, and the door that hangs on its outer side.
  // `apart`: metres between two axles. `simply`: each pair of tyres as one wide one.
  const top = wingAt(x, y), neck = lerp(R, top, 0.42), size = R / 0.585, wheels = (x: number, y: number, apart = plan.axles, detailed = near, simply = false): Shell[] => {
    const axles = apart ? [y + apart / 2, y - apart / 2] : [y], tyres = simply ? [0] : [-1, 1]
    return [
      ...axles.flatMap((y) => tyres.map((side) => wheel([x + (side * plan.mainGap) / 2, y, R], R, plan.mainWidth + (simply ? plan.mainGap : 0), looks, around, detailed))),
      ...(near || !apart ? axles.map((y) => bar([x - plan.mainGap / 2, y, R], [x + plan.mainGap / 2, y, R], R * 0.15)) : []), // not seen from far between four wheels
      ...(apart ? [bar([x, axles[0]! + 0.1, R], [x, axles[1]! - 0.1, R], R * 0.2)] : []),
    ]
  }
  const leg: Shell[] = [
    ...wheels(x, y), bar([x, y, R], [x, y, neck], R * 0.14, LOOKS.chrome), bar([x, y, neck - 0.03], [x, y, top], R * 0.24),
    slab([[x + 0.3 * size, y + 0.42 * size, plan.bare ? neck : R * 1.25], [x + 0.3 * size, y - 0.42 * size, plan.bare ? neck : R * 1.25], [x + 0.42 * size, y - 0.5 * size, top - 0.1], [x + 0.42 * size, y + 0.5 * size, top - 0.1]], 0.05, LOOKS.white),
    bar([x, y, neck + 0.1 * size], plan.straight ? [x, y + 1.1, top] : [x - 1.5 * size, y + 0.05, wingAt(x - 1.5 * size, y) - 0.1], R * 0.1),
  ]
  if (near) leg.push(
    slab([[x - 0.09, y - 0.1, R * 1.05], [x + 0.09, y - 0.1, R * 1.05], [x + 0.05, y - 0.4, neck * 0.86], [x - 0.05, y - 0.4, neck * 0.86]], 0.05, LOOKS.strut), // the links that keep it straight
    slab([[x - 0.05, y - 0.4, neck * 0.86], [x + 0.05, y - 0.4, neck * 0.86], [x + 0.09, y - 0.12, neck * 1.15], [x - 0.09, y - 0.12, neck * 1.15]], 0.05, LOOKS.strut),
    bar([x, y - 0.17, R * 1.1], [x, y - 0.17, top - 0.1], 0.018, LOOKS.dark), bar([x, y + 0.02, lerp(neck, top, 0.4)], [x - (plan.straight ? 0 : 0.75 * size), y + 0.6 * size, wingAt(x - 0.75 * size, y + 0.6 * size) - 0.05], 0.05 * size),
  )

  // The legs under the body go straight up into it, between two doors.
  const more = plan.body, under: Shell[] = [], by = more ? body.front - more.station : 0
  if (more) {
    const roof = body.at(more.station, 1)[2] + 0.4, neck = lerp(R, roof, 0.5)
    under.push(...wheels(more.x, by, more.single ? undefined : plan.axles, false, !near), bar([more.x, by, R], [more.x, by, neck], R * 0.14, LOOKS.chrome), bar([more.x, by, neck - 0.03], [more.x, by, roof], R * 0.26))
    if (near) under.push(bar([more.x, by, neck + 0.1], [more.x, by + 1.3, roof], R * 0.1),
      slab([[more.x + 0.62, by + 0.8, roof - 1.15], [more.x + 0.62, by - 0.8, roof - 1.15], [more.x + 0.5, by - 0.8, roof - 0.1], [more.x + 0.5, by + 0.8, roof - 0.1]], 0.05, LOOKS.white))
  }

  const belly = body.at(plan.nose, 1)[2], roof = belly + 0.35, k = r / 0.38, knee = lerp(r, belly, 0.5), noseLeg = [
    ...both(wheel([plan.noseGap / 2, ny, r], r, plan.noseWidth, looks, around, near)), bar([-plan.noseGap / 2, ny, r], [plan.noseGap / 2, ny, r], r * 0.16),
    bar([0, ny, r], [0, ny + 0.03, knee], r * 0.16, LOOKS.chrome), bar([0, ny + 0.03, knee - 0.03], [0, ny + 0.12, roof], r * 0.27), bar([0, ny + 0.05, knee + 0.15], [0, ny + 0.95, roof], r * 0.13),
    ...both(slab([[0.33 * k, ny + 0.25 * k, belly + 0.06], [0.33 * k, ny - 0.75 * k, belly + 0.06], [0.42 * k, ny - 0.72 * k, belly - 0.5 * k], [0.42 * k, ny + 0.2 * k, belly - 0.5 * k]], 0.03, LOOKS.white)), // the rear doors stay open
    slab([[-0.31 * k, ny + 0.3 * k, belly - 0.006], [0.31 * k, ny + 0.3 * k, belly - 0.006], [0.31 * k, ny - 0.8 * k, belly - 0.006], [-0.31 * k, ny - 0.8 * k, belly - 0.006]], 0.02, LOOKS.dark), // the open bay
  ]
  if (near) noseLeg.push(
    ...both(tube([0.16 * k, ny + 0.16, lerp(knee, belly, 0.55)], [0.16 * k, ny + 0.24, lerp(knee, belly, 0.55)], 0.075 * k, 12, LOOKS.lamp, 0.09 * k)), bar([-0.2 * k, ny + 0.12, lerp(knee, belly, 0.55)], [0.2 * k, ny + 0.12, lerp(knee, belly, 0.55)], 0.025),
    slab([[-0.05, ny - 0.07, r * 1.1], [0.05, ny - 0.07, r * 1.1], [0.04, ny - 0.27 * k, knee * 0.85], [-0.04, ny - 0.27 * k, knee * 0.85]], 0.03, LOOKS.strut),
  )
  return [...leg.flatMap(both), ...(more?.x ? under.flatMap(both) : under), ...noseLeg]
}
