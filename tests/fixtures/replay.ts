// Invented traffic for the history tests over the API (HIS-1, HIS-5, HIS-6, API-5), and a reader of `HistoryRange` of
// their own, written from the comments in spec/contracts.ts. The product's decoder must agree with it.
import assert from 'node:assert/strict'
import type {
  AcceptedPosition, AircraftId, AircraftKind, AirportPack, ApiError, Flight, HistoryFlights, HistoryIndex, HistoryRange, IdentityFacts, Ms, PollSource, PositionReport,
  RecordedStatus,
} from '@msp-live/model'
import { createMemoryStorage } from '@msp-live/server'
import type { Storage } from '@msp-live/server'
import type { ScenarioName, TrueMovement } from '@msp-live/source-kit'
import { createScenario } from '../../sources/simulator/index.ts'
import { controlledSource } from '../harness/index.ts'
import type { TestApp, TestReply } from '../harness/index.ts'
import { MIN, SEC, move, orbitReport, parkedReport } from './resolving.ts'

// ---------------------------------------------------------------- asking

export const good = <T>(reply: TestReply<T>, what: string): T => {
  assert.equal(reply.status, 200, `${what}: ${JSON.stringify(reply.body)?.slice(0, 200)}`)
  return reply.body
}
export const refused = (reply: TestReply<ApiError>, what: string, ...statuses: number[]): void => {
  assert.ok(statuses.includes(reply.status), `${what}: answered ${reply.status}, should be ${statuses.join(' or ')}`)
  assert.equal(typeof reply.body.error?.message, 'string', `${what}: no ApiError in the reply`)
}
const simulated = (name: string | undefined, joint: string): string => (name === undefined ? '' : `${joint}simulation=${name}`)
export const rangeOf = async (app: Pick<TestApp, 'get'>, from: Ms, to: Ms, simulation?: string): Promise<HistoryRange> =>
  good(await app.get<HistoryRange>(`/api/v1/history?from=${from}&to=${to}${simulated(simulation, '&')}`), `history from ${from} to ${to} ${simulation ?? ''}`)
export const indexOf = async (app: Pick<TestApp, 'get'>, simulation?: string): Promise<HistoryIndex> =>
  good(await app.get<HistoryIndex>(`/api/v1/history/index${simulated(simulation, '?')}`), `index ${simulation ?? ''}`)
export const flightsOf = async (app: Pick<TestApp, 'get'>, simulation?: string): Promise<HistoryFlights> =>
  good(await app.get<HistoryFlights>(`/api/v1/history/flights${simulated(simulation, '?')}`), `flights ${simulation ?? ''}`)
// A reply without the one field that differs each time it is asked for.
export const timeless = <T extends { serverNow: Ms }>(reply: T): Omit<T, 'serverNow'> => { const { serverNow: _, ...rest } = reply; return rest }
export const gapsBetween = (times: Ms[]): Ms[] => times.slice(1).map((t, i) => t - times[i]!)

// ---------------------------------------------------------------- one aircraft at one moment, live or recorded

export interface Shown { kind: AircraftKind; identity: IdentityFacts; status: RecordedStatus; position: AcceptedPosition }
export interface ShownFrame { t: Ms; simulated: boolean; runwaysInUse: string[]; aircraft: Map<AircraftId, Shown> }

const FIELDS = ['callsign', 'registration', 'typeCode', 'category', 'squawk', 'description', 'operator'] as const
// Through JSON, so that a field that is undefined is absent.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export const shownBy = (flight: Flight): Shown => {
  const { role, phase, goAround, liftedOffHere, landedHere, runway, takeoff } = flight
  const { altCorrectedFt: _a, methodDetail: _m, ...position } = flight.position // neither is recorded
  return plain({ kind: flight.kind, identity: Object.fromEntries(FIELDS.map((f) => [f, flight[f]])), status: { role, phase, goAround, liftedOffHere, landedHere, runway, takeoff }, position }) as Shown
}

const GROUND = ['air', 'ground', 'unknown'] as const
export const readRange = (range: HistoryRange): ShownFrame[] => range.frames.map((frame) => {
  const aircraft = new Map<AircraftId, Shown>()
  for (const row of frame.rows) {
    assert.equal(row.length, 16, 'a row has 16 fields')
    const [who, status, source, observedAgoMs, latE5, lonE5, ground, altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg, verticalRateFpm, method, lagMs, movedAgoMs] = row
    for (const whole of [who, status, source, latE5, lonE5, ground]) assert.ok(Number.isInteger(whole), `${whole} is not a whole number`)
    const known = range.identities[who]
    assert.ok(known && range.statuses[status] && range.sources[source] !== undefined, 'a row points at nothing')
    assert.ok(!aircraft.has(known.aircraftId), `${known.aircraftId} is twice in one frame`)
    const optional = Object.fromEntries(Object.entries({ altBaroFt, altGeomHaeFt, groundSpeedKt, trackDeg, trueHeadingDeg, verticalRateFpm }).filter(([name, value]) => {
      assert.ok(value === null || typeof value === 'number', `${name} is ${value}: a missing value is null here`)
      return value !== null
    }))
    const observedAt = frame.t - observedAgoMs
    aircraft.set(known.aircraftId, {
      kind: known.kind, identity: known.identity, status: range.statuses[status]!,
      position: { observedAt, receivedAt: observedAt + lagMs, movedAt: observedAt - movedAgoMs, source: range.sources[source]!, method, lat: latE5 / 1e5, lon: lonE5 / 1e5, ground: GROUND[ground], ...optional },
    })
  }
  return { t: frame.t, simulated: frame.simulated, runwaysInUse: frame.runwaysInUse, aircraft }
})

// Everything the same, but the place, which may be 2 m away (SPEC.md, HIS-1).
export const sameAircraft = (found: Shown, live: Shown, what: string): void => {
  const { lat, lon, ...rest } = found.position, { lat: liveLat, lon: liveLon, ...liveRest } = live.position
  const apart = Math.hypot((lat - liveLat) * 111_320, (lon - liveLon) * 111_320 * Math.cos((liveLat * Math.PI) / 180))
  assert.ok(apart <= 2, `${what}: ${apart.toFixed(2)} m from where it was`)
  assert.deepEqual({ ...plain(found), position: plain(rest) }, { ...live, position: liveRest }, what)
}

// SPEC.md section 9: within 40 nm, at or below 18,000 ft or on the ground, with a report under 30 s old. Without a ground
// flag and an altitude nothing says that it is low: not kept, as in the old server/history.mjs:52.
export const isKept = ({ position }: Pick<Flight, 'position'>, t: Ms, pack: AirportPack): boolean => {
  const { lat, lon, ground, altBaroFt, altGeomHaeFt, observedAt } = position, { center } = pack
  const nm = 60 * Math.hypot(lat - center.lat, (lon - center.lon) * Math.cos((center.lat * Math.PI) / 180))
  const altitude = altBaroFt ?? altGeomHaeFt
  return nm <= 40 && t - observedAt < 30 * SEC && (ground === 'ground' || (altitude !== undefined && altitude <= 18_000))
}

// ---------------------------------------------------------------- traffic

const SAMPLE = 'https://sample.example/'
// A source that is polled each 2 s with or without a viewer and whose answer takes `afterMs`, so that a batch never
// arrives in the same instant as the server's tick on the whole second. The rows are those of the time of the answer.
export const slowSource = (id: string, rows: (now: Ms) => PositionReport[]): PollSource => ({
  ...controlledSource(() => ({}), { id, intervalMs: 2000, idleIntervalMs: 2000 }).source,
  async poll({ fetch, now }) {
    await fetch(`${SAMPLE}${id}`)
    return { providerNow: now(), positions: rows(now()) }
  },
})
export const slowReplies = (delays: Record<string, number>) => (web: { on(url: string, reply: { afterMs: number }): void }): void => {
  for (const [id, afterMs] of Object.entries(delays)) web.on(`${SAMPLE}${id}`, { afterMs })
}

// Several scenarios as one feed. They all number their aircraft icao:f00001 and up, so each gets a first digit of its own.
export const scenarios = (cases: [name: ScenarioName, seed: number][], pack: AirportPack, startMs: Ms): { rows(now: Ms): PositionReport[]; truth(now: Ms, name?: ScenarioName): TrueMovement[] } => {
  const make = () => cases.map(([name, seed], i) => ({ name, scenario: createScenario(name, seed, pack, { startMs }), id: (id: AircraftId) => id.replace(/^icao:f/, `icao:${i + 1}`) as AircraftId }))
  const sent = make(), truths = make()
  return {
    rows: (now) => sent.flatMap(({ scenario, id }) => scenario.batch(now).positions!.map((row) => ({ ...row, aircraftId: id(row.aircraftId) }))),
    truth: (now, name) => truths.filter((part) => name === undefined || part.name === name)
      .flatMap(({ scenario, id }) => scenario.movements(now).map((m) => ({ ...m, aircraftId: id(m.aircraftId) }))),
  }
}

// Every fourth aircraft gets another callsign at a moment of its own within the run, the first of them exactly at `at`.
export const renamed = (row: PositionReport, now: Ms, at: Ms): PositionReport => {
  const n = Number.parseInt(row.aircraftId.slice(-4), 16)
  if (n % 4 !== 1 || row.callsign === undefined) return row
  const change = at + (((n - 1) * 37) % 700 - ((n - 1) === 0 ? 0 : 350)) * SEC
  return now < change ? row : { ...row, callsign: `CHG${n}` }
}

// One aircraft for each thing a careless recorder gets wrong. `hour`: the boundary between two files.
export const KEPT: AircraftId[] = ['icao:c0ffee', 'icao:c0ff01', 'icao:c0ff02', 'icao:c0ff03', 'icao:c0ff04', 'icao:c0ff05', 'icao:c0ff06', 'icao:c0ff07', 'icao:c0ff08', 'icao:c0ff09', 'icao:c0ff0a', 'local:second-feed:tug-4', 'icao:c0ff0c']
export const LEFT_OUT: AircraftId[] = ['icao:dead01', 'icao:dead02', 'icao:dead03', 'icao:dead04', 'icao:dead05']
export const FALLS_SILENT: AircraftId = 'icao:c0ff20'
export const oddTraffic = (pack: AirportPack, hour: Ms) => (now: Ms): PositionReport[] => {
  const field = pack.elevationMslFt, between = (from: Ms, to: Ms) => now >= hour + from && now < hour + to
  const still = (aircraftId: AircraftId, bearing: number, nm: number, more: Partial<PositionReport>): PositionReport =>
    ({ aircraftId, observedAt: now, ...move(pack.center, bearing, nm * 1855.3), ground: 'air', ...more }) // 1855.3 m: a sixtieth of a degree here
  const round = (aircraftId: AircraftId, n: number, more: Partial<PositionReport>): PositionReport => orbitReport(aircraftId, now + n * MIN, pack, { observedAt: now - n * 170, ...more })
  const without = (row: PositionReport, ...fields: (keyof PositionReport)[]): PositionReport => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key as keyof PositionReport))) as unknown as PositionReport
  const quietSince = hour - 90 * SEC
  return [
    round('icao:c0ffee', 0, { callsign: now < hour - 3 * MIN ? 'TEST1' : 'TEST2', registration: 'N123TS', typeCode: 'E75L' }),
    round('icao:c0ff01', 1, { callsign: between(-4 * MIN, 2 * MIN) ? 'TST20' : 'TST10', method: 'adsr' }), // back to the first one
    round('icao:c0ff02', 2, { ...(now < hour ? {} : { callsign: 'LATE1' }), method: 'mode-s' }), // none in the first file
    // Leaves out what it said before, over the boundary: it is still that aircraft.
    ((row) => (between(-2 * MIN, 2 * MIN) ? without(row, 'callsign', 'registration', 'typeCode', 'category') : row))(round('icao:c0ff03', 3, { callsign: 'KEEP1', registration: 'N3KEEP' })),
    round('icao:c0ff04', 4, { callsign: 'SQK1', squawk: between(-MIN, MIN) ? '7700' : '1200', ...(now < hour + MIN ? {} : { registration: 'N4LATE', operator: 'Sample Air', description: 'SAMPLE JET' }) }),
    // Zero is a value; a missing value is not zero.
    still('icao:c0ff05', 200, 6, { altBaroFt: field + 1500, altGeomHaeFt: 0, baroRateFpm: 0, groundSpeedKt: 0, trackDeg: 0, trueHeadingDeg: 0, method: 'mlat', category: 'A7' }),
    still('icao:c0ff06', 140, 8, { altBaroFt: field + 3012.5 }),
    still('icao:c0ff07', 20, 9, { altGeomHaeFt: field + 2500, geomRateFpm: -64, groundSpeedKt: 143.7, trackDeg: 271.3, method: 'tisb' }),
    still('icao:c0ff08', 80, 7, { ground: 'unknown', altBaroFt: field + 2000, groundSpeedKt: 120, trackDeg: 80, method: 'other' }),
    still('icao:c0ff09', 310, 39.9, { altBaroFt: 9000, groundSpeedKt: 250, trackDeg: 45 }),
    still('icao:c0ff0a', 250, 20, { altBaroFt: 18_000, groundSpeedKt: 400, trackDeg: 45 }),
    ((row) => (between(-MIN, MIN) ? without(row, 'category') : row))(parkedReport('local:second-feed:tug-4', now - 1900, pack, { callsign: 'TUG4', category: 'C2' })),
    without(parkedReport('icao:c0ff0c', now, pack, { callsign: 'PARK1' }), 'groundSpeedKt'),
    // The same old report again and again: on screen for a while yet, but not in history from 30 s on.
    round(FALLS_SILENT, 5, { ...orbitReport(FALLS_SILENT, Math.min(now, quietSince), pack), callsign: 'QUIET1' }),
    still('icao:dead01', 310, 40.1, { altBaroFt: 9000, groundSpeedKt: 250, trackDeg: 45 }),
    still('icao:dead02', 250, 20, { altBaroFt: 18_001, groundSpeedKt: 400, trackDeg: 45 }),
    still('icao:dead03', 45, 41, { ground: 'ground', groundSpeedKt: 0 }),
    still('icao:dead04', 60, 12, { groundSpeedKt: 200, trackDeg: 90 }), // flying, and no altitude at all
    still('icao:dead05', 100, 12, { ground: 'unknown', groundSpeedKt: 90, trackDeg: 90 }),
  ]
}

// ---------------------------------------------------------------- disks

export const copyOf = (disk: Storage, keep: (name: string) => boolean = () => true): Storage => {
  const copy = createMemoryStorage()
  for (const { name } of disk.list()) if (keep(name)) copy.write(name, disk.read(name)!.slice())
  return copy
}
export const contentOf = (disk: Storage): Record<string, string> => Object.fromEntries(disk.list().map(({ name }) => [name, Buffer.from(disk.read(name)!).toString('base64')] as const).sort(([a], [b]) => (a < b ? -1 : 1)))
