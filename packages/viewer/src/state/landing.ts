// The arrivals that are lined up with a runway, soonest first, and about how long each still needs.
import type { AirportPack, Flight, Ms } from '@msp-live/model'
import { KT_MS, NM_M, createField, runwayOffset } from '@msp-live/model'

export interface Landing { runway: string; inMs: Ms }

const FAR_NM = 25, ACROSS_M = 1000, TURNED_DEG = 20 // the engine's own limits for being lined up. It keeps the runway of one that has turned away
const OLD_MS = 20_000                  // a report this old says little about now
const SLOWEST_KT = 40                  // slower than any aeroplane lands: hovering, or a wrong speed
const FINAL_KT = 125                   // a faster one is taken to slow down evenly to this. Airliners cross the threshold a little faster, but are that slow miles before it

export function nextToLand<T extends { flight: Flight }>(rows: Iterable<T>, { center, runwayEnds }: Pick<AirportPack, 'center' | 'runwayEnds'>, now: Ms): (T & { landing: Landing })[] {
  const field = createField(center), ends = new Map(runwayEnds.map((end) => [end.name, end]))
  return [...rows].flatMap((row) => {
    const { role, phase, runway, position } = row.flight, { groundSpeedKt: speedKt = 0, observedAt, trackDeg } = position
    const end = role.value === 'arriving' && phase.value !== 'climbing' && runway.state === 'known' && runway.value.relation === 'aligned' ? ends.get(runway.value.name) : undefined
    if (!end || speedKt < SLOWEST_KT || now - observedAt > OLD_MS) return []
    const { alongM, acrossM, offHeadingDeg = 180 } = runwayOffset(field, end, position, trackDeg)
    if (alongM >= 0 || alongM < -FAR_NM * NM_M || acrossM > ACROSS_M || offHeadingDeg > TURNED_DEG) return []
    const meanKt = (speedKt + Math.min(speedKt, FINAL_KT)) / 2
    return [{ ...row, landing: { runway: end.name, inMs: Math.max(0, -alongM / (meanKt * KT_MS) * 1000 - (now - observedAt)) } }]
  }).sort((a, b) => a.landing.inMs - b.landing.inMs)
}

/** '<1 min', '~4 min'; for the ear 'less than a minute', 'about 4 minutes' */
export function minutesWords(ms: Ms): { text: string; spoken: string } {
  const minutes = Math.round(ms / 60_000)
  return ms < 60_000 ? { text: '<1 min', spoken: 'less than a minute' } : { text: `~${minutes} min`, spoken: `about ${minutes} minute${minutes === 1 ? '' : 's'}` }
}
