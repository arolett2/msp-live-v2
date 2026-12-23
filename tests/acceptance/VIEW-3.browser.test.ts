// Follow. The owner saw the aircraft shake: the camera stood where the aircraft had been one frame before. Check C of the
// old scripts/qa-direction.cjs (commit d10f0ca) with its limits, now also down to the runway. The fault shows as a
// shake only when frames are not equally long, so these are not; and only up close, so the test zooms in as a person would.
import assert from 'node:assert/strict'
import type { AircraftId } from '@msp-live/model'
import { acceptance, testPack } from '../harness/index.ts'
import { DEG, START, Worst, landing, runwayOf } from '../fixtures/flying.ts'
import { apart, between, courseSource, craftId, earth, fleet, metresOf, openStage, press } from '../fixtures/stage.ts'
import type { Craft, Stage } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
const list = (id: AircraftId) => `#acList .row[data-id="${id}"]`

interface Slim {
  now: number; elapsedMs: number; lat: number; lon: number; wheelM: number; trackingM: number; onSurface: boolean; ageS: number; touchdownDrawnAt: number | null
  x: number; y: number; offM: number; origin: string | null; following: string | null; camera: { lat: number; lon: number; heightM: number }; world: [number, number, number]
}
/** Every frame for `ms`, in half-second pieces of short and long frames. */
const watch = (stage: Stage, id: AircraftId, ms: number) => stage.run(async (t, [id, ms]) => {
  t.frames.record([id])
  const lengths = [11, 29, 16, 34, 8, 21]
  for (let done = 0, i = 0; done < ms; done += 500, i++) await t.clock.advance(500, { frameMs: lengths[i % lengths.length]!, drawEvery: 1000 })
  return t.frames.stop().map(({ now, elapsedMs, camera, aircraft }): Slim => {
    const a = aircraft.find((one) => one.aircraftId === id)!
    return {
      now, elapsedMs, lat: a.lat, lon: a.lon, wheelM: a.wheelHeightM, trackingM: a.trackingHeightM, onSurface: a.onSurface, ageS: a.ageS, touchdownDrawnAt: a.touchdownDrawnAt ?? null,
      x: a.screen?.x ?? NaN, y: a.screen?.y ?? NaN, offM: camera.origin?.offM ?? NaN, origin: camera.origin?.aircraftId ?? null, following: camera.following ?? null,
      camera: { lat: camera.lat, lon: camera.lon, heightM: camera.heightM }, world: camera.worldPosition,
    }
  })
}, [id, ms] as const, 150)

function steadiness(frames: Slim[], id: AircraftId, when: string): void {
  let sum = 0, largest = 0, at = 0
  const worst = new Worst(), first = frames[0]!, gap = (f: Slim) => apart(earth(f, f.trackingM), f.world)
  frames.forEach((f, i) => {
    assert.ok(f.following === id && f.origin === id, `${when}: still following in frame ${i}`)
    worst.see('camera origin, metres from the aircraft', f.offM, () => `frame ${i}`)
    // The same from the two places in the world, whatever the page says of its origin: nobody moves the camera, so the
    // distance between them stays.
    worst.see('change of the distance between camera and aircraft', Math.abs(gap(f) - gap(first)), () => `frame ${i}`)
    if (i === 0) return
    const step = Math.hypot(f.x - frames[i - 1]!.x, f.y - frames[i - 1]!.y)
    assert.ok(Number.isFinite(step), `${when}: it is on the screen in frame ${i}`)
    sum += step
    if (step > largest) { largest = step; at = i }
  })
  worst.atMost(0.05, 'camera origin, metres from the aircraft', 'change of the distance between camera and aircraft')
  const mean = sum / (frames.length - 1)
  assert.ok(mean < 0.2, `${when}: it moves ${mean.toFixed(3)} px a frame on the screen on average, under 0.2`)
  assert.ok(largest < 1, `${when}: it jumps ${largest.toFixed(2)} px in frame ${at} (height ${frames[at]!.wheelM.toFixed(1)} m), under 1`)
}

/** Where the camera stands from the aircraft. */
async function stand(stage: Stage, id: AircraftId) {
  const { a, camera } = await stage.run((t, id) => ({ a: t.aircraft(id)!, camera: t.camera() }), id)
  const p = metresOf(PACK, a), q = metresOf(PACK, camera), eastM = q.eastM - p.eastM, northM = q.northM - p.northM
  return { a, camera, levelM: Math.hypot(eastM, northM), upM: camera.heightM - a.trackingHeightM, bearingDeg: (Math.atan2(eastM, northM) / DEG + 360) % 360 }
}

acceptance('VIEW-3', 'followed for a minute across reports, then through a touchdown, nothing shakes', { browser: true, samples: 3000, timeoutMs: 240_000 }, async (check) => {
  const runway = runwayOf(PACK), way = landing(132, -8500, 30), id = craftId(1)
  const stage = await openStage(check, { sources: [courseSource(PACK, runway, way, { aircraftId: id, callsign: 'TST320', typeCode: 'A320', category: 'A3' }).source] }, { width: 1120, height: 780 }), { page } = stage
  await stage.advance(5000, { drawEvery: 60 })
  await press(page, list(id))
  await press(page, '#btnFollow')
  await stage.advance(3000, { drawEvery: 30 })
  assert.equal(await page.locator('#btnFollow').getAttribute('aria-pressed'), 'true')
  // In as far as a person would go. Each press of the button closes in to 0.55 of the distance.
  for (let i = 0; i < 9 && (await stand(stage, id)).a.distanceM > 220; i++) {
    await page.locator('#scene canvas').first().hover({ position: { x: 560, y: 390 }, timeout: 5000 })
    for (let k = 0; k < 5; k++) await page.mouse.wheel(0, -120)
    await stage.advance(700, { drawEvery: 6 })
  }
  const close = await stand(stage, id)
  assert.ok(close.a.distanceM <= 220, `zooming in with the wheel keeps following, down to ${close.a.distanceM.toFixed(0)} m`)
  assert.ok(close.a.model, 'and it is drawn as a model there')
  await stage.advance(3000, { drawEvery: 30 }) // the wheel's own easing runs out
  await stage.settled()

  const minute = await watch(stage, id, 60_000)
  assert.ok(minute.length >= 2500, `${minute.length} frames in a minute`)
  assert.ok(minute.filter((f, i) => i > 0 && f.ageS < minute[i - 1]!.ageS).length >= 50, 'reports came in all the time')
  const travelled = apart(earth(minute[0]!, 0), earth(minute.at(-1)!, 0))
  assert.ok(travelled > 3800, `it flew ${travelled.toFixed(0)} m`)
  assert.ok(minute.every((f) => !f.onSurface), 'all of it in the air')
  steadiness(minute, id, 'in the air')
  check.sample(minute.length)

  // On down. The camera's point comes to 3 m above the wheels between 45 m and 5 m, and stays there.
  const toGoMs = (START + ((8500 + 500) / (132 * 0.514444)) * 1000) - minute.at(-1)!.now
  if (toGoMs > 25_000) await stage.advance(toGoMs - 25_000, { drawEvery: 200 })
  const down = await watch(stage, id, 45_000)
  const contact = down.findIndex((f) => f.onSurface)
  assert.ok(contact > 100 && contact < down.length - 600, 'the touchdown is in the middle of it')
  assert.ok(down.some((f) => f.touchdownDrawnAt !== null), 'and it was drawn')
  assert.ok(down[0]!.wheelM > 60, `from ${down[0]!.wheelM.toFixed(0)} m`)
  steadiness(down, id, 'through the touchdown')
  await check.row('P-D11', () => {
    const worst = new Worst()
    let easing = 0, low = 0
    down.forEach((f, i) => {
      const u = Math.min(1, Math.max(0, (f.wheelM - 5) / 40)), above = 3 * (1 - u * u * (3 - 2 * u)) // js/pose.js:105-111
      worst.see('height above the wheels, from the rule', Math.abs(f.trackingM - f.wheelM - above), () => `wheels at ${f.wheelM.toFixed(2)} m`)
      if (f.wheelM > 5 && f.wheelM < 45) easing++
      if (f.wheelM <= 5) low++
      // 4 m/s down is 0.14 m in the longest frame.
      if (i) worst.see('step in height', Math.abs(f.trackingM - down[i - 1]!.trackingM), () => `wheels at ${f.wheelM.toFixed(2)} m`)
    })
    worst.atMost(0.02, 'height above the wheels, from the rule')
    worst.atMost(0.2, 'step in height')
    assert.ok(easing > 100 && low > 600, `frames between 45 and 5 m: ${easing}, below: ${low}`)
  })
  check.sample(down.length)
  await stage.clean()
})

acceptance('VIEW-3', 'where Follow and Fly to put the camera', { browser: true, samples: 6, timeoutMs: 150_000 }, async (check) => {
  const crafts: Craft[] = [
    { aircraftId: craftId(1), callsign: 'TSTAIR', typeCode: 'A321', category: 'A3', eastM: -6000, northM: 9000, heightM: 2000, speedKt: 250, trackDeg: 70 },
    { aircraftId: craftId(2), callsign: 'TSTGND', typeCode: 'B738', category: 'A3', eastM: 400, northM: -300, heightM: 0, speedKt: 10, trackDeg: 210, ground: true },
  ]
  const stage = await openStage(check, { sources: [fleet(PACK, () => crafts).source] }, { width: 1280, height: 800 }), { page } = stage
  await stage.advance(4000, { drawEvery: 60 })
  await check.row('P-D04', async () => {
    // js/camera.js:13-32. Behind and to one side: 155 degrees from the nose.
    for (const [craft, levelM, upM, flyM] of [[crafts[0]!, 2600, 900, 2000], [crafts[1]!, 150, 70, 240]] as const) {
      const name = craft.callsign!, id = craft.aircraftId, near = (actual: number, expected: number, share: number, what: string) => assert.ok(Math.abs(actual / expected - 1) <= share, `${name}: ${what} ${actual.toFixed(0)}, expected ${expected}`)
      await press(page, list(id))
      await stage.advance(4000, { drawEvery: 30 })
      await press(page, '#btnFollow')
      await stage.advance(4000, { drawEvery: 30 })
      const from = await stand(stage, id)
      assert.equal(from.camera.following, id)
      assert.equal(from.camera.moving, false, `${name}: it has arrived`)
      near(from.levelM, levelM, 0.03, 'metres away along the ground')
      near(from.upM, upM, 0.05, 'metres above it')
      assert.ok(between(from.bearingDeg, craft.trackDeg + 155) < 3, `${name}: the camera is behind it and to one side, at ${from.bearingDeg.toFixed(0)}`)
      const { a, camera } = from
      assert.ok(Math.hypot(a.screen!.x - camera.pictureCentre.x, a.screen!.y - camera.pictureCentre.y) < 2, `${name} is in the middle of the picture`)
      check.sample()

      await press(page, '#btnFly')
      await stage.advance(300, { drawEvery: 6 })
      assert.equal(await stage.run((t) => t.camera().moving), true, `${name}: Fly to takes its time`)
      await stage.advance(4000, { drawEvery: 30 })
      const flown = await stand(stage, id)
      assert.equal(flown.camera.following, undefined, `${name}: Fly to does not follow`)
      assert.equal(await page.locator('#btnFollow').getAttribute('aria-pressed'), 'false')
      assert.equal(flown.camera.moving, false)
      assert.ok(Math.abs(flown.camera.pitchDeg + 32) < 1, `${name}: looking 32 degrees down, ${flown.camera.pitchDeg.toFixed(1)}`)
      // It flies to where the aircraft was; that one has gone on for at most 4.3 s.
      const onM = craft.speedKt * 0.514444 * 4.5
      assert.ok(Math.abs(flown.a.distanceM - flyM) <= onM + 0.03 * flyM, `${name}: ${flown.a.distanceM.toFixed(0)} m from it, expected ${flyM}`)
      check.sample()

      await press(page, '#btnFollow')
      await stage.advance(1000, { drawEvery: 10 })
      assert.equal(await stage.run((t) => t.camera().following), id)
      await press(page, '#btnFollow')
      await stage.advance(1000, { drawEvery: 10 })
      assert.equal(await stage.run((t) => t.camera().following), undefined, `${name}: the button again ends it`)
      check.sample()
    }
  })
  await stage.clean()
})
