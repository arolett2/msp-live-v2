// How the page takes in a report that disagrees with what it drew. The shares left over were read from the old app
// (js/motion.js:155-162,175-250, commit d10f0ca) by giving it a sideways step: 0.96, 0.75, 0.47, 0.17 and 0.01 after
// 0.25, 1, 2, 4 and 9 s. MOT-3.test.ts judges the sums on many arrivals; this goes through server, stream and scene.
import assert from 'node:assert/strict'
import { acceptance, controlledSource, testPack } from '../harness/index.ts'
import { START, Worst, landing, runwayOf } from '../fixtures/flying.ts'
import { courseReport, craftId, craftReport, metresOf, openStage } from '../fixtures/stage.ts'
import type { Craft, Stage } from '../fixtures/stage.ts'

const PACK = testPack('kmsp'), FRAME = 25
interface Spot { now: number; lat: number; lon: number; heightM: number; speedKt: number }
const watch = (stage: Stage, ids: readonly string[], ms: number, frameMs = FRAME) => stage.run(async (t, [ids, ms, frameMs]) => {
  const out: (Spot | null)[][] = []
  const stop = t.frames.each((s) => out.push(ids.map((id) => { const a = s.aircraft.find((one) => one.aircraftId === id); return a ? { now: s.now, lat: a.lat, lon: a.lon, heightM: a.wheelHeightM, speedKt: a.groundSpeedKt } : null })), ids as never)
  await t.clock.advance(ms, { frameMs, drawEvery: 200 })
  stop()
  return out
}, [ids, ms, frameMs] as const, 100)

acceptance('MOT-3', 'a correction fades over 2 s, and in about 1 s after an outage', { browser: true, samples: 600 }, async (check) => {
  const craft: Craft = { aircraftId: craftId(1), callsign: 'EASE1', typeCode: 'A320', category: 'A3', eastM: -14_000, northM: 9000, heightM: 1500, speedKt: 210, trackDeg: 90 }
  let shiftM = 0
  const answered: number[] = []
  const control = controlledSource((now) => { answered.push(now); return { providerNow: now, positions: [craftReport(PACK, { ...craft, northM: craft.northM + shiftM }, now - 200)] } }, { intervalMs: 1000 })
  const stage = await openStage(check, { sources: [control.source], startMs: START }, { width: 640, height: 480 })
  await stage.advance(10_000, { drawEvery: 120 })
  await check.row('P-C12', async () => {
    // 60 m to the north, once and for good.
    const polls = answered.length
    shiftM = 60
    const frames = (await watch(stage, [craft.aircraftId], 11_000)).map(([spot]) => { assert.ok(spot, 'it is drawn'); return spot })
    const came = answered[polls]!
    const left = (seconds: number) => {
      const spot = frames.find((f) => f.now >= came + seconds * 1000)
      assert.ok(spot, `a frame ${seconds} s after the step`)
      return (craft.northM + 60 - metresOf(PACK, spot).northM) / 60
    }
    for (const [seconds, share] of [[0.25, 0.96], [1, 0.75], [2, 0.47], [4, 0.17], [9, 0.01]] as const) assert.ok(Math.abs(left(seconds) - share) <= 0.07, `${seconds} s after a step of 60 m, ${left(seconds).toFixed(2)} of it is left, expected ${share}`)
    for (let i = 1; i < frames.length; i++) {
      const a = metresOf(PACK, frames[i - 1]!), b = metresOf(PACK, frames[i]!)
      assert.ok(b.northM >= a.northM - 0.05 && b.northM - a.northM < 1, `sideways it only goes to the new place, and smoothly: ${(b.northM - a.northM).toFixed(2)} m in one frame`)
      assert.ok(b.eastM > a.eastM, 'and always onwards')
    }
    check.sample(frames.length)

    // No answers for 14 s: it stops after 10. The first report then finds it far behind.
    control.fail = new Error('no answer')
    await stage.advance(14_000, { drawEvery: 120 })
    control.fail = undefined
    const waiting = answered.length, lastGood = answered.at(-1)!
    for (let i = 0; i < 120 && answered.length === waiting; i++) await stage.advance(250, { drawEvery: 100 })
    assert.ok(answered.length > waiting, 'the server asks again within 30 s')
    const back = answered[waiting]!, before = await stage.run((t, id) => { const a = t.aircraft(id); return a ? { lat: a.lat, lon: a.lon, now: t.clock.now } : null }, craft.aircraftId)
    assert.ok(before, 'the aircraft was kept through the outage')
    const speed = craft.speedKt * 0.514444, truth = (now: number) => craft.eastM + (speed * (now - START)) / 1000
    const after = (await watch(stage, [craft.aircraftId], 5000)).map(([spot]) => { assert.ok(spot, 'it is drawn'); return { now: spot.now, behindM: truth(spot.now) - metresOf(PACK, spot).eastM } })
    // What was missing when the report came: it had stood still 10.2 s after the last report of before the outage.
    const gapM = speed * ((back - lastGood) / 1000 - 10)
    assert.ok(gapM > 300, `${gapM.toFixed(0)} m behind`)
    // It always trails a report's target by the drawing's own easing, 0.45 s of flight (js/motion.js:172).
    const trailM = after.at(-1)!.behindM, share = (seconds: number) => (after.find((f) => f.now >= back + seconds * 1000)!.behindM - trailM) / gapM
    assert.ok(trailM > -5 && trailM < 0.6 * speed, `5 s later it is where it was before, ${trailM.toFixed(0)} m behind`)
    assert.ok(share(0.35) > 0.35 || before.now - back > 300, `it does not jump: ${share(0.35).toFixed(2)} left after 0.35 s`)
    assert.ok(share(1.2) < 0.3, `${share(1.2).toFixed(2)} left after 1.2 s`)
    assert.ok(Math.abs(share(2.5)) < 0.05, `${share(2.5).toFixed(2)} left after 2.5 s`)
    for (const f of after) assert.ok(f.behindM > trailM - 0.03 * gapM, `it never overshoots: ${(-f.behindM).toFixed(0)} m ahead`)
    check.sample(after.length)
  })
  await stage.clean()
})

acceptance('MOT-3', 'arrivals reported every 1, 2 and 5 s move smoothly', { browser: true, samples: 3 * 1500 }, async (check) => {
  // The same standard approach to three runways, each with its own spacing. A report is repeated until the next is due.
  const approach = landing(132, -3000, 30)
  const planes = ([[1, '30L'], [2, '30R'], [5, '22']] as const).map(([everyS, name], i) => ({ everyS, runway: runwayOf(PACK, name), identity: { aircraftId: craftId(i + 1), callsign: `EVERY${everyS}`, typeCode: 'A320', category: 'A3' } }))
  const control = controlledSource((now) => ({ providerNow: now, positions: planes.map(({ everyS, runway, identity }) => courseReport(PACK, runway, approach, identity, Math.floor((now - 200) / (everyS * 1000)) * everyS * 1000)) }), { intervalMs: 1000 })
  const stage = await openStage(check, { sources: [control.source], startMs: START }, { width: 640, height: 480 })
  await stage.advance(8000, { drawEvery: 120 })
  const frames = await watch(stage, planes.map((plane) => plane.identity.aircraftId), 60_000, 33), worst = new Worst()
  for (const [n, { everyS, runway }] of planes.entries()) {
    const run = frames.map((frame) => { const spot = frame[n]; assert.ok(spot, `the one every ${everyS} s is drawn in every frame`); return { ...spot, alongM: runway.where(spot).alongM } })
    let fast = 0
    run.forEach((b, i) => {
      if (i === 0) return
      const a = run[i - 1]!, seconds = (b.now - a.now) / 1000, went = b.alongM - a.alongM, where = () => `every ${everyS} s, ${b.alongM.toFixed(0)} m along`
      worst.see('metres backwards in one frame', -went, where)
      worst.see('metres beyond speed × time in one frame', went - Math.max(a.speedKt, b.speedKt) * 0.514444 * seconds, where)
      worst.see('metres up or down in one frame', Math.abs(b.heightM - a.heightM), where)
      // Over three frames, so that rounding does not count as a change of speed.
      if (i >= 6) {
        const now = (b.alongM - run[i - 3]!.alongM) / (b.now - run[i - 3]!.now), then = (run[i - 3]!.alongM - run[i - 6]!.alongM) / (run[i - 3]!.now - run[i - 6]!.now)
        if (then > 0.01 && b.speedKt > 60) worst.see('change of speed within three frames', Math.abs(now / then - 1), where)
      }
      if (b.speedKt > 60) fast++
    })
    assert.ok(run[0]!.alongM < -1500 && run.at(-1)!.alongM > 900 && fast > 800, `the one every ${everyS} s came in and rolled out: ${run[0]!.alongM.toFixed(0)} to ${run.at(-1)!.alongM.toFixed(0)}`)
    check.sample(run.length)
  }
  worst.atMost(0.05, 'metres backwards in one frame')
  worst.atMost(1.1, 'metres beyond speed × time in one frame')
  worst.atMost(0.4, 'metres up or down in one frame')
  worst.atMost(0.35, 'change of speed within three frames')
  await stage.clean()
})
