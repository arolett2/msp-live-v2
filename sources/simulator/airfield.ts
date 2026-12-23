// The ground a scenario plays on, worked out from a pack: metres east and north of the airport's centre.
import { angleBetweenDeg, createField, latLon, NM_M } from '@msp-live/model'
import type { AirportPack, Field, LonLat, RunwayEnd, XY } from '@msp-live/model'

const RAD = Math.PI / 180
export const toward = (from: XY, courseDeg: number, metres: number): XY =>
  ({ x: from.x + metres * Math.sin(courseDeg * RAD), y: from.y + metres * Math.cos(courseDeg * RAD) })
export const courseTo = (from: XY, to: XY): number => (Math.atan2(to.x - from.x, to.y - from.y) / RAD + 360) % 360
export const apart = (a: XY, b: XY): number => Math.hypot(a.x - b.x, a.y - b.y)

export interface Pose extends XY { courseDeg: number }
export interface Path { lengthM: number; at(alongM: number): Pose }

export const pathThrough = (through: XY[]): Path & { upTo: number[] } => {
  const points = through.map(({ x, y }) => ({ x, y })) // a copy: one of them may be the aircraft that will move along it
  const upTo = [0]
  points.slice(1).forEach((p, i) => upTo.push(upTo[i]! + apart(points[i]!, p)))
  const lengthM = upTo.at(-1)!
  return { lengthM, upTo, at: (alongM) => {
    let i = 1
    while (i < points.length - 1 && upTo[i]! < alongM) i++
    const a = points[i - 1]!, b = points[i]!, f = (alongM - upTo[i - 1]!) / (upTo[i]! - upTo[i - 1]! || 1)
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, courseDeg: courseTo(a, b) }
  } }
}

// Straight lines and arcs of a circle, one after the other; `turnDeg` is to the right.
export const curve = (from: Pose, legs: { lengthM: number; turnDeg?: number }[]): Path => {
  const starts = [{ at: 0, from: { x: from.x, y: from.y, courseDeg: from.courseDeg } }]
  const along = (leg: { lengthM: number; turnDeg?: number }, start: Pose, s: number): Pose => {
    const turned = (leg.turnDeg ?? 0) * s / leg.lengthM, half = turned / 2 * RAD
    const chord = half === 0 ? s : s * Math.sin(half) / half
    return { ...toward(start, start.courseDeg + turned / 2, chord), courseDeg: (start.courseDeg + turned + 360) % 360 }
  }
  for (const leg of legs) {
    const last = starts.at(-1)!
    starts.push({ at: last.at + leg.lengthM, from: along(leg, last.from, leg.lengthM) })
  }
  return { lengthM: starts.at(-1)!.at, at: (s) => {
    let i = 0
    while (i < legs.length - 1 && starts[i + 1]!.at < s) i++
    return along(legs[i]!, starts[i]!.from, s - starts[i]!.at)
  } }
}

export interface Runway extends XY { name: string; strip: string; courseDeg: number; lengthM: number; widthM: number } // x, y: the threshold
export const seenFrom = (runway: Runway, p: XY): { alongM: number; rightM: number } => {
  const dx = p.x - runway.x, dy = p.y - runway.y, east = Math.sin(runway.courseDeg * RAD), north = Math.cos(runway.courseDeg * RAD)
  return { alongM: dx * east + dy * north, rightM: dx * north - dy * east }
}
export const placeOn = (runway: Runway, alongM: number): Pose => ({ ...toward(runway, runway.courseDeg, alongM), courseDeg: runway.courseDeg })

export interface Taxiway { points: XY[]; path: ReturnType<typeof pathThrough> }
export interface Airfield {
  pack: AirportPack
  field: Field
  runways: Runway[]                    // one for each end
  taxiways: Taxiway[]                  // clear of every runway and over 250 m long
  taxiwaysM: number                    // the length of them all
  stands: Pose[]                       // no two within 40 m
  runway(name: string): Runway
  alignedOn(at: Pose): string | undefined // the runway whose pavement this is on, pointing along it
  // Where to turn off after `alongM`: `leaveM` past the threshold, straight to a point `fromM` along the taxiway.
  exit(runway: Runway, alongM: number): { leaveM: number; taxiway: Path; fromM: number } | undefined
  crossing(runway: Runway): Path       // 500 m, from one side to the other, away from the other runways
  // The course nearest to `wanted` that, flown past `at`, is never on the way in to one of the runways here.
  courseClearOfFinals(at: XY, wanted: number, fromM: number, toM: number): number
}

// Far enough for a rule that asks whether something is on a runway, up to 60 m beside it and 150 m beyond its ends.
const clearOf = (runway: Runway, p: XY, marginM = 75): boolean => {
  const { alongM, rightM } = seenFrom(runway, p)
  return Math.abs(rightM) > marginM || alongM < -160 || alongM > runway.lengthM + 160
}
const EXIT_DEG = 50

export const createAirfield = (pack: AirportPack): Airfield => {
  const field = createField(pack.center)
  const at = (place: LonLat): XY => field.toXY(latLon(place))
  const runways = pack.runwayEnds.map((end: RunwayEnd): Runway => ({
    name: end.name, strip: end.runway, courseDeg: end.trueBearingDeg, lengthM: end.lengthM, ...at(end.threshold),
    widthM: pack.geometry.runways.find((r) => r.ref === end.runway)?.widthM ?? 45,
  }))
  const clear = (p: XY): boolean => runways.every((r) => clearOf(r, p))

  // Taxiways cross runways or end on them. Only the stretches between are used, so nobody parks on a runway.
  const lines = pack.simulator.taxiPaths.length > 0 ? pack.simulator.taxiPaths : pack.geometry.taxiways.map((t) => t.coords)
  const taxiways: Taxiway[] = []
  const addClearParts = (whole: Path): void => {
    const pieces = Math.ceil(whole.lengthM / 20)
    let points: XY[] = []
    const keep = (): void => {
      const path = points.length > 1 ? pathThrough(points) : undefined
      if (path && path.lengthM > 250) taxiways.push({ points, path })
      points = []
    }
    for (let i = 0; i <= pieces && pieces > 0; i++) {
      const { x, y } = whole.at(whole.lengthM * i / pieces)
      if (clear({ x, y })) points.push({ x, y })
      else keep()
    }
    keep()
  }
  for (const line of lines) addClearParts(pathThrough(line.map(at)))
  // A pack may have no usable taxiways: then there is one beside each runway.
  if (taxiways.length === 0) for (const r of runways) addClearParts(curve({ ...toward(r, r.courseDeg + 90, 200), courseDeg: r.courseDeg }, [{ lengthM: r.lengthM }]))

  const middles = pack.geometry.terminals.map((t) => t.coords.map(at))
    .map((p) => ({ x: p.reduce((sum, q) => sum + q.x, 0) / p.length, y: p.reduce((sum, q) => sum + q.y, 0) / p.length }))
  const stands: Pose[] = []
  for (const gate of pack.geometry.gates) { // a map can have the same stand twice
    const p = at(gate.at)
    if (stands.some((s) => apart(s, p) <= 40)) continue
    const terminal = [...middles].sort((a, b) => apart(a, p) - apart(b, p))[0]
    stands.push({ ...p, courseDeg: terminal ? courseTo(p, terminal) : 0 }) // nose in
  }

  return {
    pack, field, runways, taxiways, stands,
    taxiwaysM: taxiways.reduce((sum, t) => sum + t.path.lengthM, 0),
    runway: (name) => {
      const found = runways.find((r) => r.name === name)
      if (!found) throw new Error(`The airport ${pack.id} has no runway "${name}".`)
      return found
    },
    alignedOn: (p) => runways.find((r) => {
      if (angleBetweenDeg(r.courseDeg, p.courseDeg) >= 25) return false
      const { alongM, rightM } = seenFrom(r, p)
      return Math.abs(rightM) <= r.widthM / 2 && alongM >= 0 && alongM <= r.lengthM
    })?.name,
    exit: (runway, alongM) => {
      let best: { cost: number; leaveM: number; taxiway: Path; fromM: number } | undefined
      const others = runways.filter((r) => r.strip !== runway.strip)
      for (const { points, path } of taxiways) {
        points.forEach((p, i) => {
          const seen = seenFrom(runway, p), beside = Math.abs(seen.rightM), leaveM = seen.alongM - beside / Math.tan(EXIT_DEG * RAD)
          if (beside > 600 || leaveM < alongM || leaveM > runway.lengthM - 60) return
          const cost = leaveM + beside
          if (best && best.cost <= cost) return
          const way = pathThrough([placeOn(runway, leaveM), p])
          for (let s = 0; s < way.lengthM; s += 20) if (others.some((r) => !clearOf(r, way.at(s)))) return
          best = { cost, leaveM, taxiway: path, fromM: path.upTo[i]! }
        })
      }
      return best
    },
    crossing: (runway) => {
      const others = runways.filter((r) => r.strip !== runway.strip)
      for (const part of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        for (const turnDeg of [75, -75, 85, -85, 65, -65]) {
          const courseDeg = (runway.courseDeg + turnDeg + 360) % 360, middle = placeOn(runway, runway.lengthM * part)
          const path = curve({ ...toward(middle, courseDeg, -250), courseDeg }, [{ lengthM: 500 }])
          let good = true
          for (let s = 0; s <= 500; s += 20) if (others.some((r) => !clearOf(r, path.at(s), 150))) good = false
          if (good) return path
        }
      }
      throw new Error(`No place at ${pack.id} to cross runway ${runway.name} away from the others.`)
    },
    courseClearOfFinals: (from, wanted, fromM, toM) => {
      const clearCourse = (courseDeg: number): boolean => {
        for (let s = fromM; s <= toM; s += 500) {
          const p = toward(from, courseDeg, s)
          for (const r of runways) {
            const { alongM, rightM } = seenFrom(r, p)
            // Wider than any rule for "lined up with": 20 degrees and 1,000 m, or a funnel of 1.35 nm at 15 nm.
            if (angleBetweenDeg(r.courseDeg, courseDeg) < 30 && alongM < 1000 && alongM > -30 * NM_M && Math.abs(rightM) < 1500 + 0.08 * Math.abs(alongM)) return false
          }
        }
        return true
      }
      for (let turn = 0; turn <= 60; turn += 10) {
        for (const courseDeg of [wanted + turn, wanted - turn]) if (clearCourse(courseDeg)) return (courseDeg + 360) % 360
      }
      throw new Error(`Traffic near ${pack.id} cannot keep clear of its runways.`)
    },
  }
}
