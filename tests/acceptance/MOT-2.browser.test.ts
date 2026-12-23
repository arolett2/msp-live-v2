// When reports stop, the page goes on for a while and then stands still. MOT-2.test.ts has the sums; this is the same rule
// seen through server, stream and scene: 10 s in the air, 6 s on a roll, 4 s under 30 kt, plus the report's known age,
// up to 8 s (js/motion.js:175-205, commit d10f0ca).
import assert from 'node:assert/strict'
import type { AircraftId } from '@msp-live/model'
import { acceptance, controlledSource, testPack } from '../harness/index.ts'
import { START } from '../fixtures/flying.ts'
import { craftId, craftReport, metresOf, openStage } from '../fixtures/stage.ts'
import type { Craft } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
const base = { typeCode: 'A320', category: 'A3' }
const CASES: { craft: Craft; name: string; limitS: number; lagS: number }[] = [
  { name: 'in the air', limitS: 10, lagS: 0.2, craft: { ...base, aircraftId: craftId(1), callsign: 'AIR1', eastM: -8000, northM: 9000, heightM: 1500, speedKt: 220, trackDeg: 80 } },
  { name: 'in the air, reported 3 s late', limitS: 10, lagS: 3, craft: { ...base, aircraftId: craftId(2), callsign: 'AIR2', eastM: 9000, northM: -9000, heightM: 1800, speedKt: 240, trackDeg: 200 } },
  { name: 'on a roll', limitS: 6, lagS: 0.2, craft: { ...base, aircraftId: craftId(3), callsign: 'ROLL1', eastM: -1800, northM: 1500, heightM: 0, ground: true, speedKt: 90, trackDeg: 121 } },
  { name: 'taxiing', limitS: 4, lagS: 0.2, craft: { ...base, aircraftId: craftId(4), callsign: 'TAXI1', eastM: 300, northM: -300, heightM: 0, ground: true, speedKt: 16, trackDeg: 215 } },
  { name: 'taxiing, reported 3 s late', limitS: 4, lagS: 3, craft: { ...base, aircraftId: craftId(5), callsign: 'TAXI2', eastM: 900, northM: 400, heightM: 0, ground: true, speedKt: 18, trackDeg: 20 } },
]

acceptance('MOT-2', 'reports stop, and prediction ends when it should', { browser: true, samples: CASES.length * 400 }, async (check) => {
  let quietFrom = Infinity
  const last = new Map<AircraftId, { lat: number; lon: number }>()
  const control = controlledSource((now) => ({
    providerNow: now,
    positions: now >= quietFrom ? [] : CASES.map(({ craft, lagS }) => { const said = craftReport(PACK, craft, now - lagS * 1000); last.set(craft.aircraftId, said); return said }),
  }), { intervalMs: 1000 })
  const stage = await openStage(check, { sources: [control.source], startMs: START }, { width: 640, height: 480 })
  await stage.advance(12_000, { drawEvery: 120 })
  const ids = CASES.map(({ craft }) => craft.aircraftId)
  quietFrom = 0
  const lastPoll = control.polls.at(-1)! // the last one that was answered with aircraft
  const frames = await stage.run(async (t, ids) => {
    const out: { now: number; at: ({ lat: number; lon: number; speed: number } | null)[] }[] = []
    const stop = t.frames.each((s) => out.push({ now: s.now, at: ids.map((id) => { const a = s.aircraft.find((one) => one.aircraftId === id); return a ? { lat: a.lat, lon: a.lon, speed: a.groundSpeedKt } : null }) }), ids)
    await t.clock.advance(20_000, { frameMs: 40, drawEvery: 100 })
    stop()
    return out
  }, ids)
  await check.row('P-C11', () => {
    for (const [n, { craft, name, limitS, lagS }] of CASES.entries()) {
      const speed = craft.speedKt * 0.514444, from = metresOf(PACK, last.get(craft.aircraftId)!), s = Math.sin((craft.trackDeg * Math.PI) / 180), c = Math.cos((craft.trackDeg * Math.PI) / 180)
      // How far past its last reported place, and how long after that report came.
      const run = frames.map((frame) => {
        const at = frame.at[n]
        assert.ok(at, `${name}: it is still there ${((frame.now - lastPoll) / 1000).toFixed(1)} s after its last report`)
        const { eastM, northM } = metresOf(PACK, at)
        return { afterS: (frame.now - lastPoll) / 1000, beyondM: (eastM - from.eastM) * s + (northM - from.northM) * c, asideM: Math.abs((eastM - from.eastM) * c - (northM - from.northM) * s) }
      })
      const end = run.at(-1)!, wantM = speed * (limitS + lagS)
      assert.ok(Math.abs(end.beyondM - wantM) <= 0.03 * wantM + 1, `${name}: goes on for ${end.beyondM.toFixed(0)} m past its last report, expected ${wantM.toFixed(0)}`)
      assert.ok(run.every((r) => r.asideM < 3), `${name}: straight on`)
      const between = (a: number, b: number) => run.filter((r) => r.afterS >= a && r.afterS <= b)
      const moving = between(limitS - 1.5, limitS - 0.5), still = between(limitS + 1.5, 20)
      const paceOf = (part: typeof run) => (part.at(-1)!.beyondM - part[0]!.beyondM) / (part.at(-1)!.afterS - part[0]!.afterS)
      assert.ok(moving.length > 15 && paceOf(moving) > 0.6 * speed, `${name}: still moving just before the end, at ${paceOf(moving).toFixed(1)} of ${speed.toFixed(1)} m/s`)
      assert.ok(still.length > 100 && still.at(-1)!.beyondM - still[0]!.beyondM < 0.02 * wantM + 0.5, `${name}: then it stands`)
      for (let i = 1; i < run.length; i++) assert.ok(run[i]!.beyondM >= run[i - 1]!.beyondM - 0.05, `${name}: never backwards`)
      check.sample(run.length)
    }
  })
  await stage.clean()
})
