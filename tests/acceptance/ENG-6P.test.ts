// ENG-6P, private: the old rules and the new engine on the same recorded morning, report by report. The recording and the
// old rules are read through OLD_APP; nothing of either is written here.
import assert from 'node:assert/strict'
import { createEngine } from '@msp-live/engine'
import type { AircraftId, Movement, Ms } from '@msp-live/model'
import { acceptance, testPack } from '../harness/index.ts'
import { inputOf, placeIn, statusOf, takeoffOf } from './support/engine-tracks.ts'
import type { Report } from './support/engine-tracks.ts'
import { createOldRules, oldFault } from './support/old-rules.ts'
import type { OldMovement } from './support/old-rules.ts'
import { lines, reportFrom, whoIs } from './support/recordings.ts'
import type { FeedRow } from './support/recordings.ts'

const RECORDING = 'data/recordings/raw-2026-12-11-am.ndjson.gz'
const MORNING_ENDS = Date.parse('2026-12-11T18:00:00Z') // noon at the airport
const GONE_MS = 30_000                 // silent for longer than this, an aircraft is taken away and starts again
const OLDEST_MS = 30_000               // a position this old says nothing about now
const FIELDS = ['role', 'phase', 'goAround', 'runway', 'takeoff', 'liftedOffHere', 'landedHere'] as const

// The pack gives thresholds to 6 decimals and bearings to 3, and the old runway rule used the cosine of 44.88 degrees
// for the airport's 44.8848. So within 2 m and 0.1 degree of the limits of "on the runway" the two may differ, in the
// words that depend on it and in nothing else.
const EDGE_M = 2, EDGE_DEG = 0.1
const EDGE_FIELDS: string[] = ['phase', 'runway'] satisfies (typeof FIELDS)[number][]
const onAnEdge = (pack: ReturnType<typeof testPack>, r: Report): boolean => r.ground === 'ground' && pack.runwayEnds.some((end) => {
  const { along, across } = placeIn(pack).from(end.name, r), direction = r.track ?? r.heading
  const off = direction === undefined ? 0 : Math.abs(((direction - end.trueBearingDeg + 540) % 360) - 180)
  if (Math.abs(across) > 45 + EDGE_M || along < -100 - EDGE_M || along > end.lengthM + 100 + EDGE_M || off > 25 + EDGE_DEG) return false
  return Math.abs(Math.abs(across) - 45) < EDGE_M || Math.abs(along + 100) < EDGE_M || Math.abs(along - end.lengthM - 100) < EDGE_M || Math.abs(off - 25) < EDGE_DEG
})

acceptance('ENG-6P', 'on a recorded morning at least 99% of reports get the old status, and every other one is explained', { samples: 200_000, timeoutMs: 8 * 60_000 }, async (check) => {
  const pack = testPack('kmsp'), engine = createEngine(pack)
  const old = await createOldRules('eng-6p', { runwayFirst: true, elevationFt: pack.elevationMslFt })
  interface Seen { t: Ms; high: number; slowFlyer: boolean }
  const seen = new Map<AircraftId, Seen>()
  const oldMovements: (OldMovement & { id: AircraftId })[] = [], newMovements = new Map<string, Movement>()
  const wrong = new Map<string, number>(), faults = new Map<string, number>(), examples: string[] = []
  let reports = 0, different = 0, slow = 0, edge = 0, runwayChecks = 0
  const latest = new Map<string, Ms>()  // each feed's newest frame

  for await (const frame of lines<{ now: Ms; src?: string; ac: FeedRow[] }>(RECORDING)) {
    if (frame.now >= MORNING_ENDS) break
    // Two feeds are in the file, each with its own clock; a frame that goes back in its own feed is not possible.
    assert.ok(frame.now >= (latest.get(frame.src ?? '') ?? 0), 'the recording goes back in time')
    latest.set(frame.src ?? '', frame.now)
    for (const row of frame.ac) {
      const report = reportFrom(row, frame.now), who = whoIs(row)
      if (!report || frame.now - report.t > OLDEST_MS) continue
      let aircraft = seen.get(who.id)
      if (aircraft && report.t <= aircraft.t) continue
      if (aircraft && report.t - aircraft.t > GONE_MS) { engine.remove(who.id); old.remove(who.id); aircraft = undefined }
      if (!aircraft) seen.set(who.id, (aircraft = { t: report.t, high: 0, slowFlyer: false }))
      aircraft.t = report.t

      const movement = old.accept(who, report)
      if (movement) oldMovements.push({ ...movement, id: who.id })
      engine.accept(inputOf(who, report))
      const was = old.status(who.id), status = statusOf(engine, who.id)
      reports++

      // C-02: from the second report in a row that says airborne and 500 ft or more, while the old rules still say
      // ground, the new ones say flying. What follows from it lasts until it is on the ground again.
      const height = (report.altFt ?? report.geomFt ?? -Infinity) - pack.elevationMslFt
      aircraft.high = report.ground === 'air' && height >= 500 ? aircraft.high + 1 : 0
      if (aircraft.high >= 2 && was.role === 'ground') aircraft.slowFlyer = true
      else if (report.ground === 'ground') aircraft.slowFlyer = false

      const vehicle = was.role === 'vehicle' // a vehicle has no runway and no take-off in the new contract
      const now = {
        role: status.role.value, phase: status.phase.value, goAround: status.goAround, liftedOffHere: status.liftedOffHere, landedHere: status.landedHere,
        runway: vehicle || status.runway.state === 'unknown' ? '' : `${status.runway.value.name}${status.runway.value.relation === 'likely' ? '?' : ''}`,
        takeoff: vehicle ? 'none' : `${takeoffOf(status)} ${status.takeoff?.runway ?? ''}`,
      }
      const then = { ...was, runway: vehicle || !was.runway ? '' : `${was.runway.name}${was.runway.guess ? '?' : ''}`, takeoff: vehicle ? 'none' : `${was.takeoff} ${was.takeoffRunway ?? ''}` }
      if (aircraft.high >= 2 && !vehicle) assert.notEqual(now.role, 'ground', 'two reports in a row in the air, 500 ft up')
      const fields = FIELDS.filter((field) => now[field] !== then[field])
      if (fields.length > 0) {
        different++
        if (aircraft.slowFlyer) slow++
        else if (fields.every((field) => EDGE_FIELDS.includes(field)) && onAnEdge(pack, report)) edge++
        else for (const field of fields) {
          const fault = oldFault(field, was, status, report)
          if (fault) { faults.set(fault, (faults.get(fault) ?? 0) + 1); continue }
          wrong.set(field, (wrong.get(field) ?? 0) + 1)
          if (examples.length < 12) examples.push(`${field}: ${then[field]} is now ${now[field]}`)
        }
      }
      check.sample()
    }
    for (const m of engine.takeMovements()) newMovements.set(m.id, m)
    // The runways in use, once a frame.
    const lastly = [...seen.values()].at(-1)
    if (lastly) {
      const at = Math.max(...latest.values()), window = [...old.linedUpWith()].filter(([, t]) => at - t < 20 * 60_000).map(([name]) => name)
      const names = engine.runwaysInUse(at).map((r) => r.name)
      assert.deepEqual(window.filter((name) => !names.includes(name)), [], 'a runway that arrivals line up with is not in use')
      runwayChecks++
    }
  }
  assert.ok(runwayChecks > 1000)

  const percent = (100 * (reports - different)) / reports
  assert.ok(percent >= 99, `${percent.toFixed(2)}% of ${reports} reports are the same; ${JSON.stringify([...wrong])}\n${examples.join('\n')}`)
  assert.deepEqual(Object.fromEntries(wrong), {}, `${different} of ${reports} differ, ${slow} of them by C-02, ${edge} on the edge of a runway, ${JSON.stringify([...faults])} by faults of the old app; the others belong to no row of section 3:\n${examples.join('\n')}`)

  console.log(`${reports} reports: ${percent.toFixed(2)}% the same; ${slow} differ by C-02, ${edge} on the edge of a runway, by faults of the old app ${JSON.stringify([...faults])}`)
  for (const [fault, count] of faults) assert.ok(count <= reports / 400, `${count} reports: ${fault}`)
  assert.ok(edge <= reports / 10_000, `${edge} reports on the edge of a runway: too many for rounding`)

  // The movements of that morning: the same ones, at the same reports.
  const line = (m: { id: string; t: Ms; notBefore: Ms; direction: string; partial: boolean; runway?: string }): string => `${m.id} ${m.direction}${m.partial ? ' partial' : ''} ${m.notBefore}-${m.t} ${m.runway ?? ''}`
  const were = oldMovements.map(line).sort(), are = [...newMovements.values()].map((m) => line({ ...m, id: m.aircraftId })).sort()
  assert.ok(were.length > 100, `only ${were.length} movements in the recording`)
  assert.deepEqual([were.filter((l) => !are.includes(l)).length, are.filter((l) => !were.includes(l)).length], [0, 0], 'movements missing, and movements added')
})
