// Invented aircraft at each limit of the classifier, just inside and just outside. The answers are the old app's: its
// js/classify.js was run on these same reports. Heights are above the field; `off` is 0 toward the airport and 180 away.
import type { AirportPack, Role } from '@msp-live/model'
import type { ClassifierSample } from '@msp-live/engine'
import { placeIn } from './engine-tracks.ts'

export interface Seen { nm: number; off: number; heightFt: number; kt: number; fpm: number; ground?: true; bearing?: number; category?: string }
// North-north-east of MSP, where no nearby field is close.
export const seenFrom = (pack: AirportPack, t: number, { nm, off, heightFt, kt, fpm, ground, bearing = 20, category = 'A3' }: Seen): ClassifierSample => {
  const place = placeIn(pack), at = { t, ...place.out(place.center, bearing, nm), trackDeg: (bearing + 180 + off) % 360, groundSpeedKt: kt, category }
  return ground ? { ...at, onGround: true, verticalRateFpm: 0 } : { ...at, onGround: false, altFt: place.altFt(heightFt), verticalRateFpm: fpm }
}

const seen = (nm: number, off: number, heightFt: number, kt: number, fpm: number): Seen => ({ nm, off, heightFt, kt, fpm })
const down = (nm: number, off: number, heightFt: number, kt = 250): Seen => seen(nm, off, heightFt, kt, -1500)
const up = (nm: number, off: number, heightFt: number, kt = 280): Seen => seen(nm, off, heightFt, kt, 1500)
const level = (nm: number, off: number, heightFt: number, kt: number): Seen => seen(nm, off, heightFt, kt, 0)
const ARR = 'arriving', DEP = 'departing', NOT = 'passing'

// A first report is taken at its word, so one report shows one verdict.
export const FIRST_REPORTS: [what: string, seen: Seen, role: Role][] = [
  ['descending, 74 degrees off, 21 nm', down(21, 74, 7000), ARR], ['descending, 76 degrees off, 21 nm', down(21, 76, 7000), NOT],
  ['base leg at 19.5 nm', down(19.5, 100, 7000), ARR], ['base leg at 20.5 nm', down(20.5, 100, 7000), NOT],
  ['downwind at 7.5 nm, 3,900 ft', down(7.5, 110, 3900), NOT], ['downwind at 7.5 nm, 4,100 ft', down(7.5, 110, 4100), ARR],
  ['nearly abeam at 7.5 nm, 3,900 ft', down(7.5, 98, 3900), ARR], ['downwind at 8.1 nm, 3,900 ft', down(8.1, 110, 3900), ARR],
  ['under the arrivals at 21 nm', down(21, 0, 4080), NOT], ['at the foot of the arrivals', down(21, 0, 4180), ARR],
  ['at the top of the arrivals', down(21, 0, 16_300), ARR], ['above the arrivals', down(21, 0, 16_500), NOT],
  ['171 kt at 21 nm', down(21, 0, 7000, 171), ARR], ['169 kt at 21 nm', down(21, 0, 7000, 169), NOT],
  ['141 kt at 19.5 nm', down(19.5, 0, 7000, 141), ARR], ['139 kt at 19.5 nm', down(19.5, 0, 7000, 139), NOT],
  ['100 kt at 5.9 nm', down(5.9, 0, 1800, 100), ARR], ['100 kt at 6.1 nm', down(6.1, 0, 1800, 100), NOT],
  ['a helicopter on the way in', { ...down(21, 0, 7000), category: 'A7' }, NOT], ['the same in a jet', down(21, 0, 7000), ARR],
  ['climbing at 4.9 nm, 4,900 ft, any direction', up(4.9, 0, 4900), DEP], ['at 5.1 nm, toward the field', up(5.1, 0, 4900), NOT], ['at 4.9 nm, 5,100 ft, toward the field', up(4.9, 0, 5100), NOT],
  ['climbing at 7.9 nm, 61 degrees off', up(7.9, 61, 10_000), DEP], ['climbing at 7.9 nm, 59 degrees off', up(7.9, 59, 10_000), NOT],
  ['climbing at 8.1 nm, 89 degrees off', up(8.1, 89, 9000), NOT], ['climbing at 8.1 nm, 120 degrees off', up(8.1, 120, 5500), DEP],
  ['its track passes 11.8 nm from the field', up(15, 128, 9000), DEP], ['its track passes 12.1 nm from the field', up(15, 126, 9000), NOT],
  ['above the slowest climb at 10 nm', up(10, 180, 4100), DEP], ['under the slowest climb at 10 nm', up(10, 180, 3900), NOT],
  ['near the fastest climbs at 21 nm', up(21, 180, 15_500), DEP], ['above the fastest climbs at 21 nm', up(21, 180, 15_800), NOT], ['the same height at 19 nm', up(19, 180, 15_800), DEP],
  ['climbing at 10 nm, 17,900 ft', up(10, 180, 17_900), DEP], ['climbing at 10 nm, 18,100 ft', up(10, 180, 18_100), NOT],
  ['climbing at 141 kt, 10 nm', up(10, 180, 5000, 141), DEP], ['climbing at 139 kt, 10 nm', up(10, 180, 5000, 139), NOT],
  ['501 fpm up', seen(10, 180, 5000, 280, 501), DEP], ['499 fpm up', seen(10, 180, 5000, 280, 499), NOT],
  ['501 fpm down', seen(21, 0, 14_000, 280, -501), ARR], ['499 fpm down', seen(21, 0, 14_000, 280, -499), NOT],
  ['level straight out at 8.1 nm, 10,100 ft', level(8.1, 180, 10_100, 280), DEP], ['the same at 7.9 nm', level(7.9, 180, 10_100, 280), NOT], ['the same at 9,900 ft', level(8.1, 180, 9900, 280), NOT],
  ['level at 24,900 ft', level(20, 180, 24_900, 400), DEP], ['level at 25,100 ft', level(20, 180, 25_100, 400), NOT],
  ['level, its track passes 9.7 nm away', level(20, 151, 12_000, 400), DEP], ['level, its track passes 10.3 nm away', level(20, 149, 12_000, 400), NOT],
  ['level in the circuit', level(11.9, 149, 3900, 200), ARR], ['151 degrees off', level(11.9, 151, 3900, 200), NOT], ['at 12.1 nm', level(12.1, 149, 3900, 200), NOT], ['at 4,100 ft', level(11.9, 149, 4100, 200), NOT],
  ['close downwind at 5.9 nm', level(5.9, 170, 3900, 200), ARR], ['the same at 6.1 nm', level(6.1, 170, 3900, 200), NOT],
  ['level over the field, 1,400 ft', level(2.9, 80, 1400, 200), ARR], ['1,600 ft', level(2.9, 80, 1600, 200), NOT], ['leaving it', level(2.9, 100, 1400, 200), NOT],
  ['level toward us, 59 degrees off, 24.9 nm', level(24.9, 59, 8000, 250), ARR], ['61 degrees off', level(24.9, 61, 8000, 250), NOT], ['25.1 nm', level(25.1, 59, 8000, 250), NOT],
  ['level toward us, 11,400 ft at 20 nm', level(20, 30, 11_400, 250), ARR], ['11,600 ft', level(20, 30, 11_600, 250), NOT],
  ['level at 141 kt', level(20, 30, 8000, 141), ARR], ['level at 139 kt', level(20, 30, 8000, 139), NOT], ['level at 269 kt', level(20, 30, 8000, 269), ARR], ['level at 271 kt', level(20, 30, 8000, 271), NOT],
]

// Several reports, `at` seconds: the role after each, and whether a go-around is said at the end.
type Then = [at: number, seen: Seen, role: Role]
const low = (nm: number, off: number, heightFt: number): Seen => ({ ...seen(nm, off, heightFt, 160, -700) })
const onField = (kt: number): Seen => ({ ...seen(0.5, 0, 0, kt, 0), ground: true })
const away = (nm: number, heightFt: number): Seen => up(nm, 180, heightFt, 250)
export const STORIES: { what: string; reports: Then[]; goAround?: true }[] = [
  { what: 'a departure that turns back level, slow and low like an arrival, is still a departure', reports: [[0, up(9, 180, 5000), DEP], [20, level(10, 30, 5500, 250), DEP], [40, level(9, 30, 5500, 250), DEP], [60, level(8, 30, 5500, 250), DEP]] },
  { what: 'one that comes down toward the field again is an arrival after 10 s', reports: [[0, up(9, 180, 5000), DEP], [30, down(10, 0, 5500), DEP], [40, down(9.5, 0, 5200), ARR]] },
  { what: 'a missed approach is the arrival within 15 nm and a departure beyond', goAround: true, reports: [
    [0, low(4, 0, 1400), ARR], [20, low(3.5, 0, 1200), ARR], [40, away(5, 2500), ARR], [60, away(8, 4500), ARR], [80, away(11, 6500), ARR], [100, away(14.5, 8500), ARR], [120, away(15.5, 9300), ARR], [130, away(16.2, 9800), DEP]] },
  { what: 'low within 5 nm and then 1,400 ft higher is no go-around', reports: [[0, low(4, 0, 1400), ARR], [20, low(3.5, 0, 1200), ARR], [60, level(4, 60, 2600, 160), ARR]] },
  { what: 'low within 5 nm and then 1,600 ft higher is one', goAround: true, reports: [[0, low(4, 0, 1400), ARR], [20, low(3.5, 0, 1200), ARR], [60, level(4, 60, 2800, 160), ARR]] },
  { what: 'one report on the ground at 50 kt does not end a flight; two do', reports: [[0, low(4, 0, 1400), ARR], [20, onField(50), ARR], [25, onField(50), 'ground']] },
  { what: 'one at 49 kt does', reports: [[0, low(4, 0, 1400), ARR], [20, onField(49), 'ground']] },
  { what: 'a report on the ground ends the 10 s of the reports before it', reports: [[0, down(20, 0, 6500), ARR], [5, down(20, 0, 6500, 70), ARR], [10, { ...onField(60) }, ARR], [15, down(20, 0, 6500, 70), ARR], [25, down(20, 0, 6500, 70), NOT]] },
  { what: 'seen well under the arrivals, it is not one, until it is low over the field', reports: [
    [0, level(13, 0, 1900, 160), NOT], [30, down(11, 0, 4000), NOT], [60, down(9, 0, 3500), NOT], [90, low(3.8, 0, 2400), NOT], [100, low(3.4, 0, 2200), ARR]] },
  { what: 'under them by less than 300 ft it is', reports: [[0, level(13, 0, 2100, 160), NOT], [30, down(11, 0, 4000), NOT], [60, down(9, 0, 3500), ARR]] },
  { what: 'seen outbound well under the departures, it is not one', reports: [[0, level(13, 180, 3500, 250), NOT], [30, away(15, 8000), NOT], [60, away(18, 9500), NOT], [90, away(21, 10_800), NOT]] },
  { what: 'off the ground 3.9 nm away, it is ours', reports: [[0, { ...seen(3.9, 180, 0, 20, 0), ground: true }, 'ground'], [5, away(4, 300), 'ground'], [10, away(4.2, 600), DEP]] },
  { what: 'off the ground 4.1 nm away, it is not', reports: [[0, { ...seen(4.1, 180, 0, 20, 0), ground: true }, 'ground'], [5, away(4.2, 300), 'ground'], [10, away(4.4, 600), NOT]] },
  { what: 'level straight out at a departure\'s height starts nothing after the first report', reports: [[0, level(9, 180, 9500, 400), NOT], [30, level(12, 180, 12_000, 400), NOT], [60, level(15, 180, 12_000, 400), NOT]] },
]

// On the final of 30L at 100 kt, which is too slow for an arrival by any other rule: `nm` before the threshold, `aside`
// of the centreline and `off` its heading.
interface OnFinal { nm: number; heightFt: number; off?: number; aside?: number; fpm?: number }
export const finalFrom = (pack: AirportPack, t: number, { nm, heightFt, off = 0, aside = 0, fpm = -700 }: OnFinal): ClassifierSample => {
  const place = placeIn(pack), metres = 111_320 / 60
  return { t, ...place.onRunway('30L', -nm * metres, aside * metres), onGround: false, altFt: place.altFt(heightFt), trackDeg: place.end('30L').trueBearingDeg + off, groundSpeedKt: 100, verticalRateFpm: fpm, category: 'A3' }
}
export const FINALS: [what: string, seen: OnFinal, role: Role][] = [
  ['14.9 nm out', { nm: 14.9, heightFt: 4500 }, ARR], ['15.1 nm out', { nm: 15.1, heightFt: 4500 }, NOT],
  ['24 degrees off', { nm: 10, heightFt: 3200, off: 24 }, ARR], ['26 degrees off', { nm: 10, heightFt: 3200, off: 26 }, NOT],
  ['0.98 nm aside at 10 nm', { nm: 10, heightFt: 3200, aside: 0.98 }, ARR], ['1.02 nm aside at 10 nm', { nm: 10, heightFt: 3200, aside: -1.02 }, NOT],
  ['1,840 ft at 10 nm', { nm: 10, heightFt: 1840 }, ARR], ['1,800 ft at 10 nm, crossing under it', { nm: 10, heightFt: 1800 }, NOT],
  ['5,280 ft at 10 nm', { nm: 10, heightFt: 5280 }, ARR], ['5,320 ft at 10 nm', { nm: 10, heightFt: 5320 }, NOT],
  ['490 fpm up', { nm: 10, heightFt: 3200, fpm: 490 }, ARR], ['510 fpm up', { nm: 10, heightFt: 3200, fpm: 510 }, NOT],
]

// Near another field, where the same aircraft a little farther away, higher or faster would be one of ours. `out` and
// `bearing` from that field, `off` from straight toward it on the way down and straight away from it on the way up.
interface NearField { field: string; out: number; bearing: number; off?: number; aboveFt: number; kt?: number; fpm: number }
export const nearFieldFrom = (pack: AirportPack, t: number, { field, out, bearing, off = 0, aboveFt, kt = 200, fpm }: NearField): ClassifierSample => {
  const other = pack.nearbyFields.find(({ id }) => id === field)!
  return { t, ...placeIn(pack).out(other, bearing, out), onGround: false, altFt: other.elevationFt + aboveFt, trackDeg: (bearing + (fpm < 0 ? 180 : 0) + off) % 360, groundSpeedKt: kt, verticalRateFpm: fpm, category: 'A3' }
}
const into = (out: number, aboveFt: number, off = 0, kt = 200): NearField => ({ field: 'FCM', out, bearing: 150, off, aboveFt, kt, fpm: -900 })
const outOf = (aboveFt: number, off = 0, kt = 200): NearField => ({ field: 'SGS', out: 4, bearing: 270, off, aboveFt, kt, fpm: 1500 })
export const NEAR_FIELDS: [what: string, seen: NearField, role: Role][] = [
  ['into it, 34 degrees off', into(4, 2100, 34), NOT], ['into it, 36 degrees off', into(4, 2100, 36), ARR],
  ['into it, 2,150 ft at 4 nm', into(4, 2150), NOT], ['into it, 2,250 ft at 4 nm', into(4, 2250), ARR],
  ['into it, 219 kt', into(4, 2100, 0, 219), NOT], ['into it, 221 kt', into(4, 2100, 0, 221), ARR],
  ['into it, 5.9 nm', into(5.9, 2700), NOT], ['into it, 6.1 nm', into(6.1, 2700), ARR],
  ['its circuit, 2.9 nm', into(2.9, 1900, 90, 230), NOT], ['its circuit, 3.1 nm', into(3.1, 1900, 90, 230), ARR],
  ['out of it, 49 degrees off', outOf(2900, 49), NOT], ['out of it, 51 degrees off', outOf(2900, 51), DEP],
  ['out of it, 3,150 ft at 4 nm', outOf(3150), NOT], ['out of it, 3,250 ft at 4 nm', outOf(3250), DEP],
  ['out of it, 219 kt', outOf(3000, 0, 219), NOT], ['out of it, 221 kt', outOf(3000, 0, 221), DEP],
]
