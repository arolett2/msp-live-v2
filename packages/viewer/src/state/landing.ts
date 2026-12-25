// The arrivals that are lined up with a runway, soonest first, and about how long each still needs.
import type { AircraftId, AirportPack, Flight, Ms } from '@msp-live/model'
import { KT_MS, NM_M, createField, runwayOffset } from '@msp-live/model'
import { nameOf } from './list.ts'

export interface NextToLand { aircraftId: AircraftId; name: string; inMs: Ms; distanceNm: number }
export interface LandingQueue { runway: string; next: NextToLand[] }

const FAR_NM = 25, ACROSS_M = 1000, TURNED_DEG = 20 // the engine's own limits for being lined up. It keeps the runway of one that has turned away
const OLD_MS = 20_000                  // a report this old says little about now
const SLOWEST_KT = 40                  // slower than any aeroplane lands: hovering, or a wrong speed
const FINAL_KT = 140                   // about what an airliner comes in at. A faster one is taken to slow down evenly until the threshold
const EACH = 3

/** By runway, in the airport's order. A runway that nobody is lined up with is left out. */
export function nextToLand(flights: Iterable<Flight>, { center, runwayEnds }: Pick<AirportPack, 'center' | 'runwayEnds'>, now: Ms): LandingQueue[] {
  const field = createField(center), queues = new Map(runwayEnds.map((end) => [end.name, { end, next: [] as NextToLand[] }]))
  for (const flight of flights) {
    const { aircraftId, role, phase, runway, position } = flight, { groundSpeedKt: speedKt = 0, observedAt, trackDeg } = position
    const queue = role.value === 'arriving' && phase.value !== 'climbing' && runway.state === 'known' && runway.value.relation === 'aligned' ? queues.get(runway.value.name) : undefined
    if (!queue || speedKt < SLOWEST_KT || now - observedAt > OLD_MS) continue
    const { alongM, acrossM, offHeadingDeg = 180 } = runwayOffset(field, queue.end, position, trackDeg)
    if (alongM >= 0 || alongM < -FAR_NM * NM_M || acrossM > ACROSS_M || offHeadingDeg > TURNED_DEG) continue
    const meanKt = (speedKt + Math.min(speedKt, FINAL_KT)) / 2
    queue.next.push({ aircraftId, name: nameOf(flight), inMs: Math.max(0, -alongM / (meanKt * KT_MS) * 1000 - (now - observedAt)), distanceNm: -alongM / NM_M })
  }
  return [...queues].flatMap(([runway, { next }]) => next.length ? [{ runway, next: next.sort((a, b) => a.inMs - b.inMs).slice(0, EACH) }] : [])
}

/** '<1 min', '~4 min'; for the ear 'less than a minute', 'about 4 minutes' */
export function minutesWords(ms: Ms): { text: string; spoken: string } {
  const minutes = Math.round(ms / 60_000)
  return ms < 60_000 ? { text: '<1 min', spoken: 'less than a minute' } : { text: `~${minutes} min`, spoken: `about ${minutes} minute${minutes === 1 ? '' : 's'}` }
}
