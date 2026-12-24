// CAM-8 on the page: nobody to film, no known runway, gaps that cannot be coasted through, and a replay that does not
// show what was promised. Ports the offers of qa-demos.cjs (D2) and qa-takeoff.cjs. SPEC.md C-03, C-04.
import assert from 'node:assert/strict'
import type { Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import type { Actor, Flown } from '../fixtures/camera-page.ts'
import { cameraOn, cardStays, cast, ends, film, flownRecording, follow, lane, later, overlay, sameAsBefore, shotNames, snapshot, start, watch, watched } from '../fixtures/camera-page.ts'
import { departure, landing } from '../fixtures/flying.ts'
import {
  G2, P2, advance, attribute, circling, click, dismissWelcome, eventually, following, holds, kmsp, near, on, openViewer, panelId, press, recording, serve, shown, sky, skySources, startBrowser, text, until,
} from '../fixtures/page.ts'
import { MIN, NM, SEC, START } from '../fixtures/resolving.ts'

const HERO = 'icao:a80001', small = { width: 640, height: 400 }
const calm = (now: Ms): PositionReport[] => sky(now).filter(({ aircraftId }) => ([G2, P2] as string[]).includes(aircraftId)) // one parked, one passing over
// Only what is shown: a closed offer keeps its buttons.
const offers = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#blk-offer button[data-offer]')].filter((b) => b.checkVisibility({ visibilityProperty: true })).map((b) => b.dataset['offer']))
const message = (page: Page) => text(page, '#blk-offer .offer-msg')
const isLive = async (page: Page) => [await cameraOn(page), await on(page, (t) => t.replay() !== undefined), await shown(page, '#replayBadge')]
const LIVE = [undefined, false, false]
const asks = async (page: Page, key: 'c' | 'd', want: string[]) => {
  await press(page, key)
  await until(page, `what ${key} offers`, () => offers(page), want, 6000)
  // After another camera the controls are still fading in, in real time.
  await page.evaluate(() => { for (const one of document.getAnimations()) if (one instanceof CSSTransition) one.finish() })
  assert.equal(await shown(page, '#blk-offer'), true)
}
const take = (page: Page, offer: string) => click(page, `#blk-offer button[data-offer="${offer}"]`)
const timeline = async (page: Page) => ({ at: Number(await attribute(page, '#timeline', 'data-at')), rate: await attribute(page, '#timeline', 'data-rate') })

// 40 minutes ago: both on 30L, and known from about a minute before.
const arrived: Flown = { aircraftId: 'icao:a80011', callsign: 'DAL811', direction: 'arrival', way: landing(135, -2.2 * NM), from: START - 40 * MIN }
const departed: Flown = { aircraftId: 'icao:a80012', callsign: 'EDV812', typeCode: 'CRJ9', direction: 'departure', way: later(departure('regional', 60), 30), from: START - 30 * MIN }

acceptance('CAM-8', 'nobody to film: the offers in their order, each does what it says, and leaving it is live again', { samples: 23, browser: true, timeoutMs: 600_000 }, async (check) => {
  const open = await startBrowser(check), recorded = flownRecording(START - 50 * MIN, START - MIN, [arrived, departed])
  const [landedAt, leftAt] = recorded.movements.map(({ t }) => t) as [Ms, Ms]
  await check.row('P-H07', async () => {
    {
      // Without a recording there is no last arrival to offer.
      const { page } = await open(await serve(check, { sources: skySources(calm, () => []).sources }))
      await asks(page, 'c', ['simulated', 'watch'])
      assert.equal(await message(page), 'No arrivals inside 25 nm right now.')
      assert.equal(await cameraOn(page), undefined); check.sample(3)
      await page.context().close()
    }
    const { page } = await open(await serve(check, { sources: skySources(calm, () => []).sources, history: recorded }))
    const before = await snapshot(page)
    await asks(page, 'c', ['last-recorded', 'simulated', 'watch']); check.sample()
    assert.match((await text(page, '#blk-offer button[data-offer="last-recorded"]')) ?? '', /11:2\d/, 'when it landed, in the airport\'s time'); check.sample()
    await take(page, 'last-recorded')
    await until(page, 'it is filmed', () => cameraOn(page), 'arrival', 20_000)
    const seen = await overlay(page), place = await timeline(page)
    assert.equal(seen.subject, arrived.aircraftId); assert.equal(place.rate, '1'); check.sample(2)
    assert.match(seen.badge, /REPLAY\b.*\d\d?:\d\d/); assert.doesNotMatch(seen.badge, /SIMULATED/); check.sample()
    // From 5 s after it was first seen, because that is less than 300 s before it landed.
    assert.ok(place.at > arrived.from && place.at < landedAt - 30 * SEC, `opened ${(landedAt - place.at) / SEC} s before the landing`); check.sample()
    await press(page, 'Escape')
    await until(page, 'live again', () => isLive(page), LIVE, 5000)
    await advance(page, 1500)
    sameAsBefore(await snapshot(page), before, 'after the last arrival', { focus: false }); check.sample()

    await asks(page, 'c', ['last-recorded', 'simulated', 'watch'])
    await take(page, 'simulated')
    await until(page, 'a simulated one is filmed', () => cameraOn(page), 'arrival', 30_000)
    await follow(page, 6000, { frameMs: 50, at: async ({ badge, badgeSimulated }) => assert.deepEqual([badge, badgeSimulated], ['SIMULATED ARRIVAL', true]) }); check.sample()
    await press(page, 'Escape')
    await until(page, 'live after it', () => isLive(page), LIVE, 5000); check.sample()
    await page.context().close()
  })
  await check.row('P-H12', async () => {
    {
      const { page } = await open(await serve(check, { sources: skySources(calm, () => []).sources }))
      await asks(page, 'd', ['watch', 'simulated'])
      assert.equal(await message(page), 'No aircraft lined up or rolling on an MSP runway right now.'); check.sample(2)
      await press(page, 'Escape')
      await click(page, `#acList .row[data-id="${G2}"]`)
      await until(page, 'selected', () => panelId(page), G2)
      await asks(page, 'd', ['watch', 'simulated'])
      assert.equal(await message(page), 'No aircraft lined up or rolling on an MSP runway right now. DAL606 is not on a runway.'); check.sample()
      await page.context().close()
    }
    const { page } = await open(await serve(check, { sources: skySources(calm, () => []).sources, history: recorded }))
    await asks(page, 'd', ['watch', 'last-recorded', 'simulated']); check.sample()
    await take(page, 'last-recorded')
    await until(page, 'it is filmed', () => cameraOn(page), 'takeoff', 20_000)
    const place = await timeline(page), seen = await overlay(page)
    assert.deepEqual([seen.subject, place.rate], [departed.aircraftId, '1']); check.sample()
    near(place.at, Math.max(leftAt - 70 * SEC, departed.from + 5 * SEC), 8000, 'opened 70 s before the take-off'); check.sample()
    await press(page, 'Escape')
    await until(page, 'live again', () => isLive(page), LIVE, 5000); check.sample()
    await asks(page, 'd', ['watch', 'last-recorded', 'simulated'])
    await take(page, 'simulated')
    await until(page, 'a simulated one is filmed', () => cameraOn(page), 'takeoff', 30_000)
    await follow(page, 4000, { frameMs: 50, at: async ({ badge, badgeSimulated }) => assert.deepEqual([badge, badgeSimulated], ['SIMULATED DEPARTURE', true]) }); check.sample()
    await press(page, 'Escape')
    await until(page, 'live after it', () => isLive(page), LIVE, 5000); check.sample()
    await page.context().close()
  })
  // An arrival whose runway nobody knows, at 8 nm and coming down: offers, and no film with a guessed runway. The same
  // when one waits for the next: it is not that one.
  const { page } = await open(await serve(check, { sources: skySources((now) => [...calm(now), {
    ...circling(now, { aircraftId: HERO, nm: 8, bearing: 350, altBaroFt: 3000, callsign: 'DAL880', typeCode: 'A320' }), trackDeg: 260, baroRateFpm: -700, groundSpeedKt: 180,
  }], () => []).sources }))
  await advance(page, 4000)
  await asks(page, 'c', ['simulated', 'watch']); check.sample()
  await take(page, 'watch')
  await advance(page, 5000)
  assert.deepEqual([await cameraOn(page), await attribute(page, '#btnChase', 'data-state')], [undefined, 'watching']); check.sample()
})

acceptance('CAM-8', 'waiting for the next one: it starts by itself, once, and not over a dialog', { samples: 7, browser: true, timeoutMs: 600_000 }, async (check) => {
  const actors: Actor[] = [], traffic = skySources((now) => [...calm(now), ...cast(() => actors)(now)], () => [])
  const { page } = await openViewer(check, { sources: traffic.sources })
  const state = (button: string) => attribute(page, button, 'data-state')
  const now = () => on(page, (t) => t.clock.serverNow)
  await asks(page, 'c', ['simulated', 'watch'])
  await take(page, 'watch')
  await until(page, 'it waits', () => state('#btnChase'), 'watching')
  await holds(page, 'and films nobody', () => cameraOn(page), undefined, 3000); check.sample()
  // Help is open when the arrival comes. The film waits until it is closed.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await click(page, '#btnHelp')
  await until(page, 'Help is open', () => shown(page, '#help'), true)
  actors.push({ aircraftId: HERO, callsign: 'DAL880', typeCode: 'A321', from: await now(), way: landing(135, -4 * NM) })
  await advance(page, 5000)
  assert.equal(await cameraOn(page), undefined, 'not over a dialog'); check.sample()
  await dismissWelcome(page)
  await until(page, 'then it starts', () => cameraOn(page), 'arrival', 3000)
  assert.deepEqual([(await film(page))?.subject, await state('#btnChase')], [HERO, 'running']); check.sample(2)
  await press(page, 'Escape')
  await advance(page, 5000)
  assert.deepEqual([await cameraOn(page), await state('#btnChase')], [undefined, 'idle'], 'it was asked for once'); check.sample()

  // The same for a take-off, as soon as one is lined up.
  await asks(page, 'd', ['watch', 'simulated'])
  await take(page, 'watch')
  await until(page, 'it waits', () => state('#btnTakeoff'), 'watching')
  actors.push({ aircraftId: 'icao:a80002', callsign: 'EDV882', typeCode: 'CRJ9', from: await now(), way: later(departure('regional'), 20), runway: lane('17') })
  await until(page, 'it starts by itself', () => cameraOn(page), 'takeoff', 6000)
  assert.deepEqual([(await film(page))?.subject, (await film(page))?.shot], ['icao:a80002', 'lineup']); check.sample(2)
})

// Toward the airport 1.9 nm to the left of the final, so that 30L is likely; then a left-hand base leg, on which it is not
// heard again after 20 s.
const baseLeg = (now: Ms): PositionReport[] => {
  const s = Math.max(0, Math.min((now - 200 - START) / SEC, 20)), inS = Math.min(s, 12), baseS = s - inS, MPS = 92.6, { end } = lane() // 180 kt
  return [{
    aircraftId: HERO, callsign: 'DAL880', typeCode: 'A321', category: 'A3', method: 'adsb', observedAt: START + s * SEC, ground: 'air', groundSpeedKt: 180,
    ...lane().at({ alongM: -9 * NM + MPS * inS, acrossM: -3500 + MPS * baseS }), trackDeg: (end.trueBearingDeg + (baseS > 0 ? 90 : 0)) % 360,
    altBaroFt: kmsp().elevationMslFt + 2900 - 13 * s, baroRateFpm: -780,
  }]
}

acceptance('CAM-8', 'a gap on base leg ends it after 20 s, one on final after 45 s, and one of 40 s does not', { samples: 12, browser: true, timeoutMs: 600_000 }, async (check) => {
  const open = await startBrowser(check)
  const filmed = async (positions: (now: Ms) => PositionReport[]) => {
    const { page } = await open(await serve(check, { sources: skySources(positions, () => []).sources }), small)
    await advance(page, 5000)
    await start(page, 'arrival')
    await watch(page, HERO)
    return page
  }
  const final = (actor: Partial<Actor>) => cast(() => [{ aircraftId: HERO, callsign: 'DAL880', typeCode: 'A321', from: START, way: landing(135, -7 * NM), ...actor }])
  {
    const page = await filmed(baseLeg)
    const seen = await follow(page, 40_000, { stepMs: 500, frameMs: 50 }), ended = ends(seen, 'lost'), quietS = (ended.at - START) / SEC - 20
    const frames = await watched(page)
    await check.row('P-H05', () => {
      assert.ok(quietS > 19.5 && quietS < 21.5, `lost ${quietS} s after its last report`); check.sample()
      for (const { me } of frames) assert.ok(!me?.estimated, 'nothing is estimated')
    })
    for (const { all } of seen.log) assert.doesNotMatch(all, /estimated|landed|touchdown/i)
    check.sample(2)
    assert.equal(seen.log.at(-1)!.card?.reason, 'lost')
    await cardStays(page, ended, 2500, /Lost contact with DAL880/); check.sample(2)
    await page.context().close()
  }
  {
    // On final, and never heard again: at 45 s it is still 4 nm out.
    const page = await filmed(final({ silent: [15, Infinity], dropped: true }))
    const seen = await follow(page, 65_000, { frameMs: 50, stepMs: 500 }), ended = ends(seen, 'lost'), quietS = (ended.at - START) / SEC - 15
    assert.ok(quietS > 44 && quietS < 47, `lost ${quietS} s after its last report`); check.sample()
    const frames = (await watched(page)).filter((one) => !one.ended), late = frames.filter(({ now }) => now > START + 31 * SEC && now < START + 59 * SEC)
    assert.ok(late.length > 400 && late.every(({ me }) => me?.estimated), 'it coasts until then, also after the server has let it go'); check.sample()
    for (const { all } of seen.log) assert.doesNotMatch(all, /landed|touchdown/i)
    assert.match(seen.log.at(-1)!.card?.text ?? '', /Lost contact with DAL880/); check.sample(2)
    await page.context().close()
  }
  {
    // Heard again after 40 s, ten seconds after the server had let it go: the same film, on the same runway, to its landing.
    const page = await filmed(final({ silent: [15, 55], dropped: true }))
    const { startedAt } = (await film(page))!
    const seen = await follow(page, 260_000, { frameMs: 100, at: async ({ now, parts, all }, { ended }) => { if (!ended && now < START + 200 * SEC) { assert.match(parts['runway'] ?? '', /30L/, all); assert.doesNotMatch(all, /lost contact/i) } } })
    ends(seen, 'finished')
    assert.deepEqual([seen.film.startedAt, shotNames(seen.film)], [startedAt, ['chase', 'side', 'threshold', 'rollout']], 'it never stopped'); check.sample()
    const frames = await watched(page)
    assert.ok(frames.some(({ now, me }) => now > START + 50 * SEC && now < START + 55 * SEC && me?.estimated) && frames.some(({ now, me }) => now > START + 58 * SEC && me && !me.estimated)); check.sample()
    assert.match(seen.log.at(-1)!.card?.text ?? '', /landed 30L/); check.sample()
    await page.context().close()
  }
})

acceptance('CAM-8', 'a replay that never shows the flight is given up with a word, and a clip without footage goes on', { samples: 13, browser: true, timeoutMs: 600_000 }, async (check) => {
  const open = await startBrowser(check)
  for (const [key, flown, camera, words] of [['c', arrived, 'arrival', 'That replay did not show an arrival'], ['d', departed, 'takeoff', 'That replay did not show a take-off']] as const) {
    // The index promises it; the frames do not have it. (An aircraft that is always there keeps the recording whole.)
    const still: Flown = { ...arrived, aircraftId: 'icao:a80019', callsign: 'DAL819', way: { endsS: 1e6, at: () => landing(135, -1).at(60) }, from: START - 50 * MIN }
    const all = flownRecording(START - 50 * MIN, START - MIN, [{ ...flown, movementOnly: true }]), other = flownRecording(START - 50 * MIN, START - MIN, [still])
    const { page } = await open(await serve(check, { sources: skySources(calm, () => []).sources, history: { frames: other.frames, movements: all.movements } }), small)
    const before = await snapshot(page), event = all.movements[0]!.t + (camera === 'takeoff' ? 20 * SEC : 0)
    await press(page, key)
    await until(page, 'the offer', async () => (await offers(page)).includes('last-recorded'), true, 6000)
    await take(page, 'last-recorded')
    await until(page, 'its replay is open', () => on(page, (t) => t.replay()?.playing === true), true, 6000)
    const opened = await on(page, (t) => t.replay()!.at)
    assert.ok(event - opened > 20 * SEC, 'there is something to wait for')
    // Until 15 s have passed and the event is behind it, it may still come.
    await advance(page, event - opened - 2000, { frameMs: 100, serverStepMs: 1000 })
    assert.deepEqual([(await overlay(page)).caption, await on(page, (t) => t.replay() !== undefined)], ['', true], 'it does not give up early'); check.sample()
    await eventually(page, 'it says so', async () => (await overlay(page)).caption, (caption) => caption.includes(words), 5000); check.sample()
    assert.deepEqual([(await film(page))?.ended?.reason, await cameraOn(page)], ['nothing-shown', undefined]); check.sample()
    await advance(page, 3500)
    assert.equal((await overlay(page)).caption, ''); check.sample()
    sameAsBefore(await snapshot(page), before, 'after giving up', { focus: false }); check.sample()
    await page.context().close()
  }
  await check.row('P-G14', async () => {
    // A recorded departure of which the take-off itself was not made out: the frames do not say lined up or rolling.
    const t = START - 20 * MIN, { page } = await open(await serve(check, { sources: skySources(calm, () => []).sources, history: recording(START - 40 * MIN, START - MIN, [{ aircraftId: 'icao:a80013', direction: 'departure', t, callsign: 'SWA813', typeCode: 'B738' }]) }))
    await click(page, '#btnFlights')
    await until(page, 'the flight', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), 1, 6000)
    await click(page, '#bookRows .flight-row')
    await until(page, 'its clip', () => shown(page, '#clipCam'), true, 6000)
    await click(page, '#clipCam')
    await until(page, 'it says why', () => text(page, '#clipNote'), 'Insufficient footage for this camera. Continuing the recorded track.', 6000)
    assert.equal(await cameraOn(page), undefined)
    const from = (await timeline(page)).at
    await advance(page, 4000)
    near((await timeline(page)).at - from, 4000, 600, 'and it plays on')
    assert.deepEqual([await panelId(page), await following(page), await attribute(page, '#timeline', 'data-playing')], ['icao:a80013', true, 'true'])
    check.sample(3)
  })
})
