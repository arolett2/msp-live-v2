// Touchdown and take-off as the page draws them. MOT-1.test.ts judges the sums for every model; this shows that the model
// in the scene really stands on its wheels: their heights are worked out again here from the model's own place and pitch.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Vec3 } from '@msp-live/model'
import { acceptance, repositoryRoot, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { DEG, START, Worst, departure, landing, runwayOf, speedsOf, standardHeight } from '../fixtures/flying.ts'
import type { Course } from '../fixtures/flying.ts'
import { courseSource, craftId, modelsIn, openStage, toward } from '../fixtures/stage.ts'

const PACK = testPack('kmsp'), RUNWAY = runwayOf(PACK), ID = craftId(1)
interface Row {
  now: number; lat: number; lon: number; onSurface: boolean; wheelHeightM: number; touchdownDrawnAt: number | null; rotationDrawnAt: number | null
  id: string; lengthM: number; spanM: number; pitchDeg: number; originHeightM: number; wheels: { at: Vec3; main: boolean; heightM: number }[]
}

/** Films the runway from the side, from `fromS` for `ms`: every frame, on the held clock. */
async function film(check: Check, way: Course, typeCode: string, category: string, lookAlongM: number, fromS: number, ms: number): Promise<Row[]> {
  const stage = await openStage(check, { sources: [courseSource(PACK, RUNWAY, way, { aircraftId: ID, callsign: 'WHEELS1', typeCode, category }).source], startMs: START }, { width: 1200, height: 500 })
  const spot = RUNWAY.at({ alongM: lookAlongM, acrossM: 0 }), side = RUNWAY.end.trueBearingDeg + 90
  await stage.run((t) => t.setCamera({ fovDeg: 25 }))
  await stage.look(spot, { headingDeg: side, pitchDeg: -8, rangeM: 2900 })
  const now = await stage.run((t) => t.clock.now)
  assert.ok(now < START + (fromS - 1) * 1000, 'the test is in time')
  await stage.advance(START + fromS * 1000 - now, { drawEvery: 120 })
  await stage.settled()
  const rows = await stage.run(async (t, [id, ms]) => {
    const rows: (Row | null)[] = []
    const stop = t.frames.each((s) => {
      const a = s.aircraft.find((one) => one.aircraftId === id)
      rows.push(!a?.model ? null : {
        now: s.now, lat: a.lat, lon: a.lon, onSurface: a.onSurface, wheelHeightM: a.wheelHeightM, touchdownDrawnAt: a.touchdownDrawnAt ?? null, rotationDrawnAt: a.rotationDrawnAt ?? null,
        id: a.model.id, lengthM: a.model.lengthM, spanM: a.model.spanM, pitchDeg: a.model.pitchDeg, originHeightM: a.model.originHeightM, wheels: a.model.wheels,
      })
    }, [id])
    await t.clock.advance(ms, { drawEvery: 60 })
    stop()
    return rows
  }, [ID, ms] as const, 120)
  await stage.clean()
  assert.ok(rows.length > ms / 17 - 5, `${rows.length} frames`)
  const missing = rows.findIndex((row) => row === null)
  assert.equal(missing, -1, `it is drawn as a model in every frame; not in frame ${missing}`)
  return rows as Row[]
}

/** The rules that hold in every frame. Returns the height of the main wheels and of the nose wheel, worked out here. */
function judge(rows: Row[], name: string): { main: number; nose: number }[] {
  const models = modelsIn(join(repositoryRoot, 'visuals/aircraft')), worst = new Worst()
  const heights = rows.map((row, i) => {
    const model = models.get(row.id)
    assert.ok(model?.wheels?.length && model.sizeM, `${name}: drawn with ${row.id}, which has wheels`)
    const tall = row.lengthM / model.sizeM.length, up = toward(row, 0, 90), ahead = toward(row, RUNWAY.end.trueBearingDeg, row.pitchDeg)
    const climbs = ahead[0] * up[0] + ahead[1] * up[1] + ahead[2] * up[2] // the nose axis' share of straight up
    const heightOf = ([, y, z]: Vec3) => row.originHeightM + (y * Math.cos(row.pitchDeg * DEG) + z * climbs) * tall
    const main = Math.min(...model.wheels.filter((w) => w.main).map((w) => heightOf(w.at))), nose = Math.min(...model.wheels.filter((w) => !w.main).map((w) => heightOf(w.at)))
    const said = (is: boolean) => Math.min(...row.wheels.filter((w) => w.main === is).map((w) => w.heightM)), where = () => `frame ${i}, ${main.toFixed(2)} m up`
    worst.see('main wheels in the scene, against the place and pitch of the model', Math.abs(said(true) - main), where)
    worst.see('nose wheel, the same', Math.abs(said(false) - nose), where)
    if (row.onSurface) worst.see('main wheels off the ground while on it', Math.abs(main), where)
    worst.see('any wheel under the ground', -Math.min(main, nose), where)
    if (!row.onSurface) worst.see('lowest wheel against the height motion wants', Math.abs(Math.min(main, nose) - row.wheelHeightM), where)
    if (i) {
      worst.see('turn of the nose in one frame, degrees', Math.abs(row.pitchDeg - rows[i - 1]!.pitchDeg), where)
      worst.see('step in height', Math.abs(row.originHeightM - rows[i - 1]!.originHeightM), where)
    }
    return { main, nose }
  })
  worst.atMost(0.03, 'main wheels in the scene, against the place and pitch of the model', 'nose wheel, the same')
  worst.atMost(0.1, 'main wheels off the ground while on it', 'any wheel under the ground', 'lowest wheel against the height motion wants')
  worst.atMost(0.25, 'turn of the nose in one frame, degrees') // 15 degrees a second; the old app turns at 3 to 6
  worst.atMost(0.4, 'step in height')
  return heights
}

for (const [typeCode, category, generic] of [['A320', 'A3', 'narrowbody'], ['B744', 'A5', 'widebody4']] as const) {
  acceptance('MOT-1', `the ${typeCode} lands on its main wheels, then lowers its nose`, { browser: true, samples: 900 }, async (check) => {
    const { approachKt } = speedsOf(generic), way = landing(approachKt, -3500, 30), speed = approachKt * 0.514444
    const rows = await film(check, way, typeCode, category, 650, (3500 + 60) / speed, 16_000), heights = judge(rows, typeCode)
    await check.row('P-C13', () => {
      const touch = rows.findIndex((row) => row.onSurface), at = rows[touch]!
      assert.ok(touch > 60 && touch < rows.length - 360, `the touchdown is in the middle: frame ${touch} of ${rows.length}`)
      assert.ok(rows.slice(touch).every((row) => row.onSurface), 'it stays down')
      assert.ok(at.touchdownDrawnAt !== null || rows[touch + 2]!.touchdownDrawnAt !== null, 'and the moment is kept')
      const along = RUNWAY.where(at).alongM
      assert.ok(Math.abs(along - 500) < 60, `at ${along.toFixed(0)} m, the true one at 500`)
      assert.ok(heights[touch]!.nose > 0.3, `the main wheels touch first, the nose wheel is ${heights[touch]!.nose.toFixed(2)} m up`)
      // js/pose.js: the nose is held 1.2 s and comes down over 3 s.
      const after = (seconds: number) => heights[Math.min(rows.length - 1, rows.findIndex((row) => row.now >= at.now + seconds * 1000))]!
      assert.ok(after(1).nose > 0.6 * heights[touch]!.nose, `still held a second later: ${after(1).nose.toFixed(2)} m`)
      assert.ok(after(2.7).nose < 0.8 * heights[touch]!.nose && after(2.7).nose > 0.05, `on its way down after 2.7 s: ${after(2.7).nose.toFixed(2)} m`)
      for (let s = 5; s < 7; s += 0.1) assert.ok(Math.abs(after(s).nose) <= 0.1, `down after ${s.toFixed(1)} s: ${after(s).nose.toFixed(2)} m`)
      // It flares: the sink rate of 3 degrees is more than halved, and the height is that of the standard approach.
      const sink = (i: number, j: number) => ((heights[i]!.main - heights[j]!.main) * 1000) / (rows[j]!.now - rows[i]!.now), high = rows.findIndex((_, i) => heights[i]!.main < 11)
      assert.ok(sink(touch - 12, touch - 1) < 0.5 * speed * Math.tan(3 * DEG), `touches at ${sink(touch - 12, touch - 1).toFixed(2)} m/s, came down at ${(speed * Math.tan(3 * DEG)).toFixed(2)}`)
      assert.ok(high >= 0 && high < touch, 'seen from above the flare')
      for (let i = 0; i < touch; i += 10) { const want = standardHeight(RUNWAY.where(rows[i]!).alongM); assert.ok(Math.abs(heights[i]!.main - want) < 1.2, `${want.toFixed(1)} m up by the approach, drawn ${heights[i]!.main.toFixed(1)}`) }
    })
    check.sample(rows.length)
  })
}

acceptance('MOT-1', 'an A320 lifts its nose wheel first, then leaves the ground', { browser: true, samples: 900 }, async (check) => {
  const way = departure('narrowbody'), rows = await film(check, way, 'A320', 'A3', 1450, way.leavesAtS - 7, 16_000), heights = judge(rows, 'A320')
  await check.row('P-C13', () => {
    const off = rows.findIndex((row) => !row.onSurface), lift = heights.findIndex((h) => h.nose > 0.15)
    assert.ok(heights[0]!.nose < 0.1 && Math.abs(rows[0]!.pitchDeg) < 1.5, `it rolls on all wheels at first: nose ${heights[0]!.nose.toFixed(2)} m, pitch ${rows[0]!.pitchDeg.toFixed(1)}`)
    assert.ok(lift > 0 && off > 0 && lift < off, `the nose wheel lifts in frame ${lift}, the main wheels leave in frame ${off}`)
    assert.ok(rows[off]!.now - rows[lift]!.now > 800, `it rotates on the main wheels for ${rows[off]!.now - rows[lift]!.now} ms`)
    assert.ok(rows[off]!.pitchDeg > 4, `and leaves nose up: ${rows[off]!.pitchDeg.toFixed(1)}`)
    assert.ok(rows.some((row) => row.rotationDrawnAt !== null), 'the moment is kept')
    // 3 degrees a second (js/pose.js), with room for the easing.
    for (let i = lift; i + 30 < off; i++) { const rate = ((rows[i + 30]!.pitchDeg - rows[i]!.pitchDeg) * 1000) / (rows[i + 30]!.now - rows[i]!.now); assert.ok(rate < 5 && rate > -0.5, `rotates at ${rate.toFixed(1)} degrees a second`) }
    assert.ok(heights.at(-1)!.main > 15 && rows.at(-1)!.pitchDeg > 5, `and climbs: ${heights.at(-1)!.main.toFixed(0)} m up`)
  })
  check.sample(rows.length)
})
