// CAM-5 on the page: a rejected take-off, a crossing, a landing rollout and a hold. Ports qa-takeoff.cjs.
import assert from 'node:assert/strict'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, controlledSource, scenarioSource } from '../harness/index.ts'
import type { Overlay } from '../fixtures/camera-page.ts'
import { cameraOn, cardStays, cast, ends, follow, lane, later, overlay, shotNames, start } from '../fixtures/camera-page.ts'
import { departure, landing } from '../fixtures/flying.ts'
import { advance, attribute, click, eventually, kmsp, openViewer, press, select, serve, shown, skySources, startBrowser, text, until } from '../fixtures/page.ts'
import { NM, SEC, START } from '../fixtures/resolving.ts'

const every = { intervalMs: 1000, idleIntervalMs: 1000 }, small = { width: 640, height: 400 }

acceptance('CAM-5', 'a rejected take-off is said to be one, and is no departure', { samples: 6, browser: true, timeoutMs: 600_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: [scenarioSource(createScenario('rejected-takeoff', 7, kmsp(), { startMs: START }), every)] }, small)
  await advance(page, 6000)
  assert.equal((await start(page, 'takeoff')).shot, 'lineup')
  const seen = await follow(page, 120_000), ended = ends(seen, 'rejected'), { card } = seen.log.at(-1)!
  assert.deepEqual(shotNames(seen.film).slice(0, 2), ['lineup', 'roll']); assert.ok(!shotNames(seen.film).includes('climb')); check.sample(2)
  assert.equal(card?.reason, 'rejected')
  assert.match(card?.text ?? '', /take-off rejected: slowed from \d+ to \d+ kt on the runway/); assert.match(card?.text ?? '', /no departure/); check.sample(2)
  for (const { all } of seen.log) assert.doesNotMatch(all, /took off|lift-off between/i)
  check.sample()
  await cardStays(page, ended, 4000, /take-off rejected/); check.sample()
})

acceptance('CAM-5', 'one that crosses a runway and one that rolls out after landing are not filmed as a departure, whether asked for or waited for', { samples: 6, browser: true, timeoutMs: 600_000 }, async (check) => {
  const LANDS = 'icao:a50001', open = await startBrowser(check)
  const refuses = async (page: Awaited<ReturnType<typeof open>>['page'], forMs: number, why: RegExp) => {
    // Asked for by name every three seconds while it happens: always an offer, and in the end with the reason.
    const said: string[] = []
    for (let passed = 0; passed < forMs; passed += 3000) {
      if (!(await shown(page, '#blk-offer'))) { await press(page, 'd'); await advance(page, 500) }
      assert.equal(await cameraOn(page), undefined, `no film, ${passed / SEC} s on`)
      said.push((await text(page, '#blk-offer .offer-msg')) ?? '')
      await press(page, 'Escape')
      await advance(page, 2500, { frameMs: 50 })
    }
    assert.ok(said.every((message) => /lined up or rolling on an MSP runway right now\./.test(message)), said.join('\n'))
    assert.ok(said.some((message) => why.test(message)), `${why} in:\n${[...new Set(said)].join('\n')}`)
    check.sample(2)
  }
  const waits = async (page: Awaited<ReturnType<typeof open>>['page'], forMs: number) => {
    await press(page, 'd')
    await until(page, 'the offer', () => shown(page, '#blk-offer button[data-offer="watch"]'), true)
    await click(page, '#blk-offer button[data-offer="watch"]')
    for (let passed = 0; passed < forMs; passed += 2000) {
      await advance(page, 2000, { frameMs: 50 })
      assert.deepEqual([await cameraOn(page), await attribute(page, '#btnTakeoff', 'data-state')], [undefined, 'watching'], `still waiting ${passed / SEC} s on`)
    }
    check.sample()
    await page.context().close()
  }
  // How long the crossing lasts is known from playing it once.
  const plan = createScenario('runway-crossing', 7, kmsp(), { startMs: START }), lastsMs = Math.min(plan.endsAt! - START, 90_000)
  for (const mode of ['asked', 'waited'] as const) {
    const { page } = await open(await serve(check, { sources: [scenarioSource(createScenario('runway-crossing', 7, kmsp(), { startMs: START }), every)] }))
    const id = plan.batch(plan.endsAt!).positions![0]!.aircraftId
    await advance(page, 1000)
    if (mode === 'waited') { await waits(page, lastsMs); continue }
    await select(page, id)
    await refuses(page, lastsMs, /\bis crossing the runway\./)
    await page.context().close()
  }
  for (const mode of ['asked', 'waited'] as const) {
    const landed = skySources(cast(() => [{ aircraftId: LANDS, callsign: 'DAL5150', typeCode: 'A320', from: START, way: landing(130, -0.8 * NM, 30) }]), () => [])
    const { page } = await open(await serve(check, { sources: landed.sources }))
    await advance(page, 1000)
    if (mode === 'waited') { await waits(page, 70_000); continue }
    await select(page, LANDS)
    await until(page, 'it is down', async () => /ground/i.test((await text(page, '#pFields dd[data-field="altitude"]')) ?? ''), true, 45_000)
    await refuses(page, 36_000, /DAL5150 is an arrival rolling out or taxiing in\./)
    await page.context().close()
  }
})

acceptance('CAM-5', 'a hold on the runway ends after four minutes; one that turns off is an abandoned take-off', { samples: 7, browser: true, timeoutMs: 600_000 }, async (check) => {
  const open = await startBrowser(check)
  {
    // Lined up on 30L for as long as anyone looks.
    const holds = skySources(cast(() => [{ aircraftId: 'icao:a50002', callsign: 'DAL5252', typeCode: 'A320', from: START, way: later(departure('narrowbody'), 900) }]), () => [])
    const { page } = await open(await serve(check, { sources: holds.sources }), small)
    await advance(page, 3000)
    const { startedAt } = await start(page, 'takeoff')
    const early = await follow(page, startedAt + 236_000 - (await overlay(page)).now, { stepMs: 4000, frameMs: 100 }) // whole steps: 236 s
    assert.deepEqual([early.film.ended, shotNames(early.film)], [undefined, ['lineup']], 'nothing ends it before that'); check.sample()
    const seen = await follow(page, 10_000, { stepMs: 500, frameMs: 50 }), ended = ends(seen, 'holding')
    assert.ok(ended.at - startedAt >= 239_900 && ended.at - startedAt <= 241_500, `after ${(ended.at - startedAt) / SEC} s`); check.sample()
    await cardStays(page, ended, 3500, /DAL5252.*still holding on Rwy 30L after 4 minutes/); check.sample()
    await page.context().close()
  }
  // Lined up, then off to the side across the grass edge of the runway and away: no roll was ever seen.
  const turnsAt = START + 14 * SEC, control = controlledSource((now) => {
    const s = Math.max(0, (now - 200 - turnsAt) / SEC), { end } = lane()
    return { positions: [{ aircraftId: 'icao:a50003', callsign: 'DAL5353', typeCode: 'A320', category: 'A3', method: 'adsb', observedAt: now - 200, ...lane().at({ alongM: 60, acrossM: s * 6 }), ground: 'ground', groundSpeedKt: s > 0 ? 11.7 : 0, trackDeg: (end.trueBearingDeg + (s > 0 ? 90 : 0)) % 360 }] }
  }, every)
  const { page } = await open(await serve(check, { sources: [control.source] }), small)
  await advance(page, 3000)
  await start(page, 'takeoff')
  const seen = await follow(page, 40_000, { stepMs: 500 }), ended = ends(seen, 'abandoned')
  assert.ok(ended.at > turnsAt && ended.at < turnsAt + 12 * SEC); check.sample()
  const card: Overlay['card'] = seen.log.at(-1)!.card
  assert.match(card?.text ?? '', /DAL5353/); assert.match(card?.text ?? '', /no departure/); assert.doesNotMatch(card?.text ?? '', /took off|roll abandoned|rejected/); check.sample(2)
  await cardStays(page, ended, 3500, /no departure/); check.sample()
  await eventually(page, 'the controls are back', () => overlay(page), ({ chrome }) => chrome.opacity === 1 && chrome.clicks)
})
