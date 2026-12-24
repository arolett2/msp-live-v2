// The landing gear of a detailed jet: two main legs with two wheels each, and a nose leg.
import type { Vec3 } from '@msp-live/model'
import type { Body } from './fuselage.ts'
import { LOOKS } from './livery.ts'
import { lerp } from './parts.ts'
import { slab, tube, wheel } from './round.ts'
import { both } from './skin.ts'
import type { Finish, Shell } from './skin.ts'

export interface GearPlan { main: number; nose: number; track: number; mainR: number; mainWidth: number; mainGap: number /* between the middles of the two tyres */; noseR: number; noseWidth: number; noseGap: number }

/** `wingAt`: how high a leg may go at a place without coming out of the wing. */
export function landingGear(plan: GearPlan, body: Body, wingAt: (x: number, y: number) => number, near: boolean): Shell[] {
  const { mainR: R, noseR: r } = plan, x = plan.track / 2, y = body.length / 2 - plan.main, ny = body.length / 2 - plan.nose, n = near ? 24 : 10, round = near ? 12 : 6
  const looks = { tyre: LOOKS.rubber, rim: LOOKS.strut, hub: LOOKS.steel }, bar = (from: Vec3, to: Vec3, radius: number, finish: Finish = LOOKS.strut): Shell => tube(from, to, radius, round, finish)

  // One main leg: a cylinder with a bright piston, a brace to the body, and the door that hangs on its outer side.
  const top = wingAt(x, y), neck = lerp(R, top, 0.42), leg: Shell[] = [
    ...[-1, 1].map((side) => wheel([x + (side * plan.mainGap) / 2, y, R], R, plan.mainWidth, looks, n, near)),
    bar([x - plan.mainGap / 2, y, R], [x + plan.mainGap / 2, y, R], R * 0.15), bar([x, y, R], [x, y, neck], R * 0.14, LOOKS.chrome), bar([x, y, neck - 0.03], [x, y, top], R * 0.24),
    slab([[x + 0.3, y + 0.42, R * 1.25], [x + 0.3, y - 0.42, R * 1.25], [x + 0.42, y - 0.5, top - 0.1], [x + 0.42, y + 0.5, top - 0.1]], 0.05, LOOKS.white),
    bar([x, y, neck + 0.1], [x - 1.5, y + 0.05, wingAt(x - 1.5, y) - 0.1], R * 0.1),
  ]
  if (near) leg.push(
    slab([[x - 0.09, y - 0.1, R * 1.05], [x + 0.09, y - 0.1, R * 1.05], [x + 0.05, y - 0.4, neck * 0.86], [x - 0.05, y - 0.4, neck * 0.86]], 0.05, LOOKS.strut), // the links that keep it straight
    slab([[x - 0.05, y - 0.4, neck * 0.86], [x + 0.05, y - 0.4, neck * 0.86], [x + 0.09, y - 0.12, neck * 1.15], [x - 0.09, y - 0.12, neck * 1.15]], 0.05, LOOKS.strut),
    bar([x, y - 0.17, R * 1.1], [x, y - 0.17, top - 0.1], 0.018, LOOKS.dark), bar([x, y + 0.02, neck + 0.45], [x - 0.75, y + 0.6, wingAt(x - 0.75, y + 0.6) - 0.05], 0.05),
  )

  const belly = body.at(plan.nose, 1)[2], roof = belly + 0.35, knee = lerp(r, belly, 0.5), noseLeg = [
    ...both(wheel([plan.noseGap / 2, ny, r], r, plan.noseWidth, looks, n, near)), bar([-plan.noseGap / 2, ny, r], [plan.noseGap / 2, ny, r], r * 0.16),
    bar([0, ny, r], [0, ny + 0.03, knee], r * 0.16, LOOKS.chrome), bar([0, ny + 0.03, knee - 0.03], [0, ny + 0.12, roof], r * 0.27), bar([0, ny + 0.05, knee + 0.15], [0, ny + 0.95, roof], r * 0.13),
    ...both(slab([[0.33, ny + 0.25, belly + 0.06], [0.33, ny - 0.75, belly + 0.06], [0.42, ny - 0.72, belly - 0.5], [0.42, ny + 0.2, belly - 0.5]], 0.03, LOOKS.white)), // the rear doors stay open
    slab([[-0.31, ny + 0.3, belly - 0.006], [0.31, ny + 0.3, belly - 0.006], [0.31, ny - 0.8, belly - 0.006], [-0.31, ny - 0.8, belly - 0.006]], 0.02, LOOKS.dark), // the open bay
  ]
  if (near) noseLeg.push(
    ...both(tube([0.16, ny + 0.16, knee + 0.42], [0.16, ny + 0.24, knee + 0.42], 0.075, 12, LOOKS.lamp, 0.09)), bar([-0.2, ny + 0.12, knee + 0.42], [0.2, ny + 0.12, knee + 0.42], 0.025),
    slab([[-0.05, ny - 0.07, r * 1.1], [0.05, ny - 0.07, r * 1.1], [0.04, ny - 0.27, knee * 0.85], [-0.04, ny - 0.27, knee * 0.85]], 0.03, LOOKS.strut),
  )
  return [...leg.flatMap(both), ...noseLeg]
}
