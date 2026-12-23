// Invented reports for the engine's tests, and small ways to read its answers. The geometry here is written out again
// on purpose: a fault in the product's own geometry must not move the track with it.
import assert from 'node:assert/strict'
import type { AcceptedPosition, AircraftId, AirportPack, Engine, EngineInput, Movement, Ms, RecordedStatus, Role, RunwayEnd, TakeoffState } from '@msp-live/model'

export const NM = 1852
const KT_MS = 0.514444, M_PER_DEG = 111320
const rad = (deg: number): number => (deg * Math.PI) / 180

export interface Point { lat: number; lon: number }
export interface Report extends Point {
  t: Ms
  ground: 'ground' | 'air' | 'unknown'
  altFt?: number                       // pressure altitude above sea level, as a feed gives it
  geomFt?: number
  kt?: number
  track?: number
  heading?: number
  fpm?: number
}
export interface Who { id: AircraftId; callsign?: string; registration?: string; typeCode?: string; category?: string }

export const JET: Who = { id: 'icao:f00001', callsign: 'TST101', registration: 'N0TEST', typeCode: 'A320', category: 'A3' }

// exactOptionalPropertyTypes: a missing value is an absent field.
export const given = <T extends object>(values: T): { [K in keyof T]: Exclude<T[K], undefined> } =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> }

export const accepted = (r: Report): AcceptedPosition => ({
  observedAt: r.t, receivedAt: r.t + 1000, movedAt: r.t, source: 'invented', method: 'adsb', lat: r.lat, lon: r.lon, ground: r.ground,
  ...given({ altBaroFt: r.altFt, altGeomHaeFt: r.geomFt, groundSpeedKt: r.kt, trackDeg: r.track, trueHeadingDeg: r.heading, verticalRateFpm: r.fpm }),
}) as AcceptedPosition

export const inputOf = (who: Who, r: Report): EngineInput => {
  const { id, ...identity } = who
  return { aircraftId: id, report: accepted(r), identity }
}

export const statusOf = (engine: Engine, id: AircraftId): RecordedStatus => {
  const status = engine.status(id)
  assert.ok(status, `the engine knows nothing of ${id}`)
  return status
}
export const roleOf = (engine: Engine, id: AircraftId): Role => statusOf(engine, id).role.value
export const takeoffOf = (status: RecordedStatus): TakeoffState['phase'] => status.takeoff?.phase ?? 'none'

// Gives the reports to the engine one by one. `each` sees the status after every one.
export const follow = (engine: Engine, who: Who, reports: Report[], each?: (status: RecordedStatus, report: Report, index: number) => void): RecordedStatus => {
  assert.ok(reports.length > 0, 'a track without reports')
  reports.forEach((report, index) => {
    engine.accept(inputOf(who, report))
    each?.(statusOf(engine, who.id), report, index)
  })
  return statusOf(engine, who.id)
}

// Where things are around one airport. North and east in metres from the centre, with the centre's own cosine.
export const placeIn = (pack: Pick<AirportPack, 'center' | 'runwayEnds' | 'elevationMslFt'>) => {
  const cos = Math.cos(rad(pack.center.lat))
  const move = (from: Point, bearing: number, metres: number): Point => ({
    lat: from.lat + (metres * Math.cos(rad(bearing))) / M_PER_DEG,
    lon: from.lon + (metres * Math.sin(rad(bearing))) / (M_PER_DEG * cos),
  })
  const end = (name: string): RunwayEnd => {
    const found = pack.runwayEnds.find((e) => e.name === name)
    assert.ok(found, `the pack has no runway end ${name}`)
    return found
  }
  return {
    center: { lat: pack.center.lat, lon: pack.center.lon } as Point,
    move,
    // Distances of the rules are in nautical miles of a sixtieth of a degree.
    out: (from: Point, bearing: number, nm: number): Point => ({
      lat: from.lat + (nm * Math.cos(rad(bearing))) / 60,
      lon: from.lon + (nm * Math.sin(rad(bearing))) / (60 * cos),
    }),
    end,
    // `along` metres past the threshold, `across` metres to the right of the centreline.
    onRunway: (name: string, along: number, across = 0): Point => {
      const e = end(name)
      return move(move({ lat: e.threshold[1], lon: e.threshold[0] }, e.trueBearingDeg, along), e.trueBearingDeg + 90, across)
    },
    // Where a point lies seen from a runway end: metres past the threshold and right of the centreline.
    from: (name: string, at: Point): { along: number; across: number } => {
      const e = end(name), x = (at.lon - e.threshold[0]) * M_PER_DEG * cos, y = (at.lat - e.threshold[1]) * M_PER_DEG, a = rad(e.trueBearingDeg)
      return { along: x * Math.sin(a) + y * Math.cos(a), across: x * Math.cos(a) - y * Math.sin(a) }
    },
    altFt: (heightFt: number): number => Math.round(pack.elevationMslFt + heightFt),
  }
}
export type Place = ReturnType<typeof placeIn>

export const metresIn = (kt: number, seconds: number): number => kt * KT_MS * seconds

// A straight approach that reports every `stepS`, on a 3 degree path to the threshold.
export const finalApproach = (place: Place, runway: string, t0: Ms, options: { fromNm: number; toNm: number; kt?: number; stepS?: number }): Report[] => {
  const { fromNm, toNm, kt = 140, stepS = 5 } = options, bearing = place.end(runway).trueBearingDeg, out: Report[] = []
  for (let i = 0; ; i++) {
    const nm = fromNm - (kt * i * stepS) / 3600
    if (nm < toNm) return out
    out.push({ t: t0 + i * stepS * 1000, ...place.onRunway(runway, -nm * NM), ground: 'air', altFt: place.altFt(nm * 318), kt, track: bearing, fpm: -740 })
  }
}

// Touchdown 400 m past the threshold, then braking to a taxi.
export const rollout = (place: Place, runway: string, t0: Ms, speeds = [125, 105, 80, 55, 35, 22, 18]): Report[] => {
  const bearing = place.end(runway).trueBearingDeg
  let along = 400
  return speeds.map((kt, i) => {
    if (i > 0) along += metresIn((kt + speeds[i - 1]!) / 2, 5)
    return { t: t0 + i * 5000, ...place.onRunway(runway, along), ground: 'ground' as const, kt, track: bearing, heading: bearing }
  })
}

// A departure as the feeds report one: the ground flag clears at 100 kt, and for the next 10 s the aircraft is still on
// the runway, with a flat altitude and no vertical rate. Then it climbs at `climbFpm`. Reports are 5 s apart.
export const takeOff = (place: Place, runway: string, t0: Ms, options: { flatFt?: number; climbFpm?: number; climbs?: number } = {}): { reports: Report[]; flagCleared: Ms; lastOnRunway: Ms; climbSeen: Ms } => {
  const { flatFt = 60, climbFpm = 2100, climbs = 24 } = options, bearing = place.end(runway).trueBearingDeg
  const speeds = [6, 14, 37, 61, 80, 101, 122, 141]
  const reports: Report[] = []
  let along = 60
  speeds.forEach((kt, i) => {
    if (i > 0) along += metresIn((kt + speeds[i - 1]!) / 2, 5)
    const airborne = kt > 100
    reports.push({ t: t0 + i * 5000, ...place.onRunway(runway, along), ground: airborne ? 'air' : 'ground', kt, track: bearing, heading: bearing,
      ...(airborne ? { altFt: place.altFt(flatFt), fpm: 0 } : {}) })
  })
  const lastOnRunway = reports.at(-1)!.t
  for (let i = 1; i <= climbs; i++) {
    const kt = Math.min(240, 155 + 6 * i)
    along += metresIn(kt, 5)
    reports.push({ t: lastOnRunway + i * 5000, ...place.onRunway(runway, along), ground: 'air', kt, track: bearing, fpm: climbFpm, altFt: place.altFt(flatFt + (climbFpm / 12) * i) })
  }
  return { reports, flagCleared: t0 + 5 * 5000, lastOnRunway, climbSeen: lastOnRunway + 5000 }
}

export const landingsAndLiftoffs = (movements: Movement[]): string[] =>
  movements.filter((m) => !m.partial).map((m) => `${m.direction} ${m.runway ?? '?'}`)
