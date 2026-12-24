// CAM-9 on the page: looking around by hand while Arrival or Takeoff Cam runs. The film goes on, the aircraft stays in
// the middle, and a button leads back. SPEC.md C-143.
import assert from 'node:assert/strict'
import type { AircraftId } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import type { FrameSeen } from '../fixtures/camera-page.ts'
import { cameraOn, cast, drag, film, follow, later, overlay, sameAsBefore, snapshot, start, watch, watched } from '../fixtures/camera-page.ts'
import { departure, landing } from '../fixtures/flying.ts'
import { advance, click, metresBetween, on, openViewer, panelId, press, shown, skySources } from '../fixtures/page.ts'
import { NM, START } from '../fixtures/resolving.ts'

const HERO: AircraftId = 'icao:a90001', SIZE = { width: 640, height: 400 }
const CAMERAS = {
  arrival: { way: landing(135, -4 * NM), typeCode: 'A321', first: 'chase' },
  takeoff: { way: later(departure('narrowbody', 60), 14), typeCode: 'B738', first: 'lineup' },
} as const

// Where the camera stands, seen from the aircraft: metres away, degrees from north, metres above the ground.
interface Seat { awayM: number; bearingDeg: number; heightM: number }
const seatOf = ({ eye, me }: FrameSeen): Seat => {
  const north = (eye.lat - me!.lat) * 111_200, east = (eye.lon - me!.lon) * 111_200 * Math.cos((me!.lat * Math.PI) / 180)
  return { awayM: Math.hypot(metresBetween(eye, me!), eye.heightM - me!.heightM), bearingDeg: (Math.atan2(east, north) * 180) / Math.PI, heightM: eye.heightM }
}
const turned = (a: Seat, b: Seat): number => Math.abs(((b.bearingDeg - a.bearingDeg + 540) % 360) - 180)
const framesOf = async (page: Page, ms: number): Promise<FrameSeen[]> => {
  await watch(page, HERO)
  await advance(page, ms)
  const frames = await watched(page)
  assert.ok(frames.length > 5 && frames.every(({ me }) => me), 'the aircraft is there in every frame')
  return frames
}
const isMiddle = (frames: FrameSeen[], what: string): void => {
  for (const { me } of frames) assert.ok(Math.hypot(me!.x - SIZE.width / 2, me!.y - SIZE.height / 2) < 40, `${what}: the aircraft is at ${me!.x.toFixed()}, ${me!.y.toFixed()}`)
}
const wheel = async (page: Page, deltaY: number): Promise<void> => {
  await page.mouse.move(SIZE.width / 2, SIZE.height / 2)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, deltaY)
  await page.waitForTimeout(60)        // the browser sends them with its own next frame
}

for (const camera of ['arrival', 'takeoff'] as const) {
  acceptance('CAM-9', `${camera}: a drag goes round, the wheel nearer and farther, the film goes on, and a button leads back to it`, { samples: 16, browser: true, timeoutMs: 600_000 }, async (check) => {
    const { way, typeCode, first } = CAMERAS[camera]
    const { page } = await openViewer(check, { sources: skySources(cast(() => [{ aircraftId: HERO, callsign: 'DAL909', typeCode, from: START, way }]), () => []).sources }, SIZE)
    await advance(page, 4000)
    const before = await snapshot(page)
    assert.equal((await start(page, camera)).shot, first)
    await advance(page, 2500)
    assert.deepEqual([await shown(page, '#filmExit'), await shown(page, '#filmView')], [true, false]); check.sample()

    // A click does nothing at all.
    await page.mouse.click(SIZE.width / 2, SIZE.height / 2)
    await advance(page, 400)
    assert.deepEqual([await cameraOn(page), (await film(page))!.byHand, await panelId(page)], [camera, undefined, undefined]); check.sample()

    // A drag: round it, with no jump between two frames, and from then on as it is.
    const [still] = (await framesOf(page, 200)).slice(-1)
    await watch(page, HERO)
    await drag(page, 240, 0)
    await advance(page, 2000)
    const round = await watched(page), then = seatOf(round.at(-1)!)
    assert.equal((await film(page))!.byHand, true)
    const by = turned(seatOf(still!), then)
    assert.ok(by > 35 && by < 85, `it went round by ${by} degrees`); check.sample()
    for (const [i, frame] of round.slice(1).entries()) {
      const a = seatOf(round[i]!), b = seatOf(frame)
      assert.ok(turned(a, b) < 15 && Math.abs(b.awayM / a.awayM - 1) < 0.1, `from ${JSON.stringify(a)} to ${JSON.stringify(b)} in one frame`)
    }
    check.sample()
    const kept = await framesOf(page, 1500)
    isMiddle(kept, 'after a drag')
    assert.ok(turned(then, seatOf(kept.at(-1)!)) < 2 && Math.abs(seatOf(kept.at(-1)!).awayM / then.awayM - 1) < 0.05, 'it goes with the aircraft'); check.sample()
    const seen = await overlay(page)
    assert.deepEqual([seen.inset, await shown(page, '#filmView'), seen.chrome], ['your view', true, { opacity: 0, clicks: false }]); check.sample()
    assert.match(seen.title, /DAL909/); check.sample()

    // The wheel. Its limits hold however far it is turned, and so does the ground.
    await wheel(page, -150)
    const near = await framesOf(page, 1000)
    assert.ok(seatOf(near.at(-1)!).awayM < then.awayM * 0.7, `${then.awayM} m, then ${seatOf(near.at(-1)!).awayM}`); check.sample()
    await wheel(page, -4000)
    await drag(page, 0, -190)
    await drag(page, 0, -190)
    const low = await framesOf(page, 1500)
    for (const frame of low) assert.ok(frame.eye.heightM > 0.5 && seatOf(frame).awayM > 20, `${frame.eye.heightM} m above the ground, ${seatOf(frame).awayM} m from the middle of the aircraft`)
    isMiddle(low, 'near and low'); check.sample()
    await wheel(page, 500)
    await drag(page, 0, 120)
    const far = await framesOf(page, 1500), seat = seatOf(far.at(-1)!)
    assert.ok(seat.awayM > seatOf(low.at(-1)!).awayM * 2); check.sample()

    // The film cuts to its next shot. The picture does not: no dip, the same seat.
    const shot = (await film(page))!.shot
    await watch(page, HERO)
    const later = await follow(page, 90_000, { stepMs: 500, until: (_, now) => now.shot !== shot })
    const over = await watched(page)
    assert.notEqual(later.film.shot, shot)
    assert.ok(over.every(({ cutting }) => !cutting) && later.log.every(({ dip }) => dip < 0.05), 'nothing goes dark')
    assert.ok(turned(seat, seatOf(over.at(-1)!)) < 2 && Math.abs(seatOf(over.at(-1)!).awayM / seat.awayM - 1) < 0.05, `${JSON.stringify(seat)}, ${JSON.stringify(seatOf(over.at(-1)!))}`)
    isMiddle(over, 'over a cut'); check.sample(2)

    // Back to the film, through a dip, at the shot it has come to.
    await click(page, '#filmView')
    await advance(page, 1500)
    const back = await overlay(page), now = (await film(page))!
    assert.deepEqual([now.byHand, now.shot, await shown(page, '#filmView')], [undefined, later.film.shot, false])
    assert.match(back.inset, new RegExp(now.shot)); check.sample(2)

    // Who looks around at the end stays, without the card, until it is left.
    await drag(page, 100, 60)
    const ended = await follow(page, 130_000, { stepMs: 1000, frameMs: 50 })
    assert.equal(ended.film.ended?.reason, 'finished', JSON.stringify(ended.film.shots))
    await advance(page, 7000, { frameMs: 50 })
    const after = await overlay(page)
    assert.deepEqual([after.card, after.camera, await shown(page, '#filmExit')], [undefined, camera, true], 'the card has gone, the picture stays')
    isMiddle(await framesOf(page, 500), 'after the end'); check.sample(2)
    await press(page, 'Escape')
    await advance(page, 3000)
    await on(page, (t) => t.settled())
    const { camera: none, hint, chrome } = await overlay(page)
    assert.deepEqual([none, hint, chrome, await shown(page, '#filmExit')], [undefined, '', { opacity: 1, clicks: true }, false])
    sameAsBefore(await snapshot(page), before, 'left after its end'); check.sample()
  })
}
