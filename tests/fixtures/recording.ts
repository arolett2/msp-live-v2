// Invented recordings and a disk that can stop at any operation (HIS-3).
import type { AcceptedPosition, AircraftId, AirportPack, Ms, RecordedAircraft, RecordedFrame, RecordedStatus } from '@msp-live/model'
import type { Storage } from '@msp-live/server'
import { engineSays } from './resolving.ts'

export class Killed extends Error {}
export interface StoppableDisk {
  storage: Storage
  readonly dead: boolean
  changes: { op: 'write' | 'rename' | 'remove'; name: string; ownBytesBefore: number }[]
}
// Stops the process at change number `at` (from 1): half of a file is written, or a rename or removal does not happen.
// After that nothing works, as for a process that is gone. What reached `disk` stays there.
export const stoppable = (disk: Storage, at = Infinity, isOwn: (name: string) => boolean = () => true): StoppableDisk => {
  const changes: StoppableDisk['changes'] = []
  let dead = false
  const alive = (): void => { if (dead) throw new Killed('the process is gone') }
  const change = (op: 'write' | 'rename' | 'remove', name: string, half?: () => void): void => {
    alive()
    changes.push({ op, name, ownBytesBefore: ownBytes(disk, isOwn) })
    if (changes.length < at) return
    dead = true
    half?.()
    throw new Killed(`stopped at change ${at}: ${op} ${name}`)
  }
  return {
    changes,
    get dead() { return dead },
    storage: {
      list: () => { alive(); return disk.list() },
      read: (name) => { alive(); return disk.read(name) },
      write: (name, data) => { change('write', name, () => disk.write(name, data.slice(0, data.length >> 1))); disk.write(name, data) },
      rename: (from, to) => { change('rename', from); disk.rename(from, to) },
      remove: (name) => { change('remove', name); disk.remove(name) },
    },
  }
}
export const ownBytes = (disk: Storage, isOwn: (name: string) => boolean): number => disk.list().reduce((sum, { name, bytes }) => sum + (isOwn(name) ? bytes : 0), 0)

// Small, seeded and good enough: the numbers only have to be hard to compress and the same in every run.
export const randomFrom = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}
const statuses = new Map<string, RecordedStatus>()
const statusFor = (index: number, asOf: Ms): RecordedStatus => {
  const key = `${index}.${asOf}`
  let status = statuses.get(key)
  if (!status) statuses.set(key, status = index % 5 === 0 ? engineSays('ground', 'taxiing', asOf) : index % 2 ? engineSays('arriving', 'descending', asOf) : engineSays('departing', 'climbing', asOf))
  return status
}
// `count` aircraft, all at random places: about 100 bits for each that no layout can save.
export const randomFrame = (t: Ms, count: number, random: () => number, pack: AirportPack, since: Ms, simulated = false): RecordedFrame => ({
  t, simulated, runwaysInUse: [pack.simulator.defaultRunway],
  aircraft: Array.from({ length: count }, (_, i): RecordedAircraft => {
    const upTo = (n: number): number => Math.floor(random() * n)
    const ground = i % 5 === 0, observedAt = t - upTo(20_000), aircraftId: AircraftId = `icao:${(0xb00000 + i).toString(16)}`
    const position: AcceptedPosition = {
      observedAt, receivedAt: observedAt + upTo(3000), movedAt: observedAt, source: 'sample-feed', method: 'adsb',
      lat: Math.round((pack.center.lat - 0.5) * 1e5 + upTo(100_000)) / 1e5, lon: Math.round((pack.center.lon - 0.5) * 1e5 + upTo(100_000)) / 1e5,
      ground: ground ? 'ground' : 'air', groundSpeedKt: upTo(500), trackDeg: upTo(360), trueHeadingDeg: upTo(360),
      ...(ground ? {} : { altBaroFt: upTo(17_000), altGeomHaeFt: upTo(17_000), verticalRateFpm: upTo(6000) - 3000 }),
    }
    const fact = (value: string) => ({ value, basis: 'reported' as const, source: 'sample-feed', asOf: since })
    return { aircraftId, kind: 'jet', position, status: statusFor(i, since), identity: { callsign: fact(`TST${i + 1}`), typeCode: fact('A320'), category: fact('A3') } }
  }),
})
// Frames equal up to the fifth decimal of a degree, which is all history promises. A field that is undefined is absent.
export const comparable = (frames: RecordedFrame[]): RecordedFrame[] => (JSON.parse(JSON.stringify(frames)) as RecordedFrame[]).map((frame) => ({
  ...frame,
  aircraft: [...frame.aircraft].sort((a, b) => (a.aircraftId < b.aircraftId ? -1 : 1))
    .map((a) => ({ ...a, position: { ...a.position, lat: Math.round(a.position.lat * 1e5) / 1e5, lon: Math.round(a.position.lon * 1e5) / 1e5 } })),
}))
export const hourFile = (t: Ms): string => `traffic-${new Date(t).toISOString().slice(0, 13)}.ndjson.gz`
