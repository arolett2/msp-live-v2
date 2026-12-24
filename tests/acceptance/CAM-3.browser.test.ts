// CAM-3 on the page: a whole departure from lined up to the end card. Ports qa-takeoff.cjs.
import assert from 'node:assert/strict'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource } from '../harness/index.ts'
import type { Actor } from '../fixtures/camera-page.ts'
import { cameraOn, cardStays, cast, ends, follow, isClean, lane, later, overlay, pairs, shotNames, start, watch, watched, when } from '../fixtures/camera-page.ts'
import { KT, departure } from '../fixtures/flying.ts'
import { G2, advance, kmsp, near, openViewer, press, select, serve, sky, skySources, startBrowser, text, until } from '../fixtures/page.ts'
import { MIN, SEC, START, listed } from '../fixtures/resolving.ts'

const HERO = 'icao:a30001', WAITING = 'icao:a30002'
const ESTIMATE = /lift-off moment not observed: rotation drawn is an estimate/i
const seconds = (clock: string): number => clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)

acceptance('CAM-3', 'a full departure: four shots, the lift-off between two reports, and the drawn rotation marked an estimate', { samples: 18, browser: true, timeoutMs: 600_000 }, async (check) => {
  // Lined up on 30R until 26 s, off the ground at about 66 s, and then a climb of 13 m/s.
  const way = later(departure('narrowbody', 60), 20), leavesS = when(way, ({ onSurface, speedMps }) => !onSurface && speedMps > 1), rollsS = 26
  const actor: Actor = { aircraftId: HERO, callsign: 'DAL1717', typeCode: 'B738', from: START, way, runway: lane('30R') }
  const { page } = await openViewer(check, {
    sources: skySources(cast(() => [actor]), () => [listed({ direction: 'departure', flightNumber: 1717, scheduledAt: START - 5 * MIN, place: { iata: 'LAS', city: 'Las Vegas' } })]).sources,
  }, { width: 640, height: 400 })
  await advance(page, 10_000)
  const { subject, shot } = await start(page, 'takeoff')
  assert.deepEqual([subject, shot], [HERO, 'lineup']); check.sample()
  await watch(page, HERO)
  const looked = new Set<string>()
  const seen = await follow(page, 110_000, { stepMs: 500, at: async (now, { ended }) => { if (!ended && now.shot && !looked.has(now.shot)) { looked.add(now.shot); await isClean(page, now) } } })
  const frames = (await watched(page)).filter((one) => !one.ended), ended = ends(seen, 'finished')
  const { shots } = seen.film, card = seen.log.at(-1)!.card!
  const SHOTS = ['lineup', 'roll', 'rotation', 'climb']
  assert.deepEqual(shotNames(seen.film), SHOTS)
  assert.deepEqual([...looked], SHOTS)
  assert.ok([...seen.log].every((one) => one.now >= ended.at || one.subject === HERO), 'one subject')
  check.sample(3)

  // When: the roll as soon as the engine is sure of it (30 kt, eight seconds in), rotation at 95 kt reported, climb at 12 m drawn, and 22 s of it at most.
  const fast = START + when(way, ({ speedMps }) => speedMps >= 95 * KT) * SEC
  await check.row('P-H09', () => { // and in Node, for its limits
    const at = Object.fromEntries(shots.map((one) => [one.name, one.at])) as Record<string, number>
    const drawnUp = frames.find(({ me }) => me!.heightM > 12)!
    assert.ok(at['roll']! > START + rollsS * SEC && at['roll']! < START + (rollsS + 11) * SEC, `the roll shot, ${at['roll']! - START - rollsS * SEC} ms after it rolls`)
    assert.ok(at['rotation']! >= fast && at['rotation']! <= fast + 2200, `the rotation shot, ${at['rotation']! - fast} ms after 95 kt`)
    near(at['climb']!, drawnUp.now, 400, 'the climb shot')
    const last = frames.at(-1)!.me!, longest = ended.at - at['climb']!
    assert.ok(longest <= 22_600 && (last.heightM > 320 || longest >= 21_800), `it ends after ${longest} ms of climb, ${last.heightM} m up`)
    check.sample(4)
  })

  // The lower third: what it is doing, never a height before it flies, and the age of the report always.
  for (const { now, title, parts, sub, all } of seen.log) {
    if (now >= ended.at) continue
    const s = (now - START) / SEC
    assert.match(title, /DAL1717/); assert.equal(parts['type'], 'B738'); assert.equal(parts['route'], 'MSP → LAS'); assert.match(parts['runway'] ?? '', /30R/)
    if (s < rollsS) assert.match(parts['state'] ?? '', /lined up/i, sub)
    if (s > rollsS + 12 && s < leavesS) assert.match(parts['state'] ?? '', /take-off roll/i, sub)
    if (s < leavesS) assert.doesNotMatch(sub, /\d ft\b/, 'no height on the runway')
    if (s > leavesS + 8) assert.match(parts['altitude'] ?? '', /^[\d,]+ ft$/, sub)
    near(Number(/(\d+) s/.exec(parts['age'] ?? '')?.[1]), 1, 1.1, `the age in "${sub}"`)
    assert.doesNotMatch(all, /took off|landed|simulated|replay/i)
  }
  check.sample(3)

  await check.row('P-H11', () => {
    // Marked round the moment itself, and not while it stands or slowly begins.
    const marked = seen.log.filter(({ parts }) => ESTIMATE.test(parts['estimate'] ?? ''))
    assert.ok(marked.length >= 10, `the rotation is called an estimate ${marked.length} times`)
    for (const { now } of marked) assert.ok(now >= fast - 1000 && now < START + (leavesS + 17) * SEC, `${(now - START) / SEC - leavesS} s from the lift-off`)
    assert.ok(marked.some(({ now }) => now < START + leavesS * SEC) && marked.some(({ now }) => now > START + (leavesS + 2) * SEC), 'before and after it')
    // SPEC.md CAM-3: a time between two reports. Both are given, and the true moment lies between them.
    assert.match(card.text, /DAL1717.*took off from 30R/)
    const [, from, to] = /between (\d\d:\d\d:\d\d) and (\d\d:\d\d:\d\d)/.exec(card.text) ?? []
    assert.ok(from && to, `"between 12:01:05 and 12:01:06" in "${card.text}"`)
    const left = 12 * 3600 + leavesS // it is 12:00 at the airport at START
    assert.ok(seconds(from) <= left + 0.2 && seconds(to) >= Math.floor(left) && seconds(to) - seconds(from) >= 1 && seconds(to) - seconds(from) <= 6, `${from} to ${to}, truly at ${left - 12 * 3600} s`)
    assert.equal(/\bat \d\d:\d\d:\d\d/.test(card.text), false, 'and no exact moment')
    check.sample(4)
  })
  // Drawn on the runway until about the true moment, and then up without a jump.
  for (const { now, me } of frames) if (now < START + (leavesS - 3) * SEC) assert.ok(me!.heightM < 0.5, `${me!.heightM} m up ${leavesS - (now - START) / SEC} s early`)
  for (const { a, b } of pairs(frames, ['rotation', 'climb'])) assert.ok(b.me.heightM - a.me.heightM <= (50 * (b.now - a.now)) / SEC && b.me.heightM - a.me.heightM > -0.05, 'it climbs steadily')
  check.sample()
  assert.equal(card.reason, 'finished')
  await cardStays(page, ended, 4500, /took off from 30R/)
  check.sample(2)
})

acceptance('CAM-3', 'the selected aircraft is filmed first; a ground flag that clears early does not make it fly', { samples: 9, browser: true, timeoutMs: 600_000 }, async (check) => {
  const open = await startBrowser(check)
  await check.row('P-H08', async () => { // and in Node, for every rank and reason
    // One begins its roll, which ranks first. The other is lined up on 17, and selected.
    const rolls: Actor = { aircraftId: HERO, callsign: 'DAL1717', typeCode: 'B738', from: START, way: later(departure('narrowbody', 60), 12), runway: lane('30R') }
    const waits: Actor = { aircraftId: WAITING, callsign: 'EDV5050', typeCode: 'CRJ9', from: START, way: later(departure('regional', 60), 300), runway: lane('17') }
    const { page } = await open(await serve(check, { sources: skySources(cast(() => [rolls, waits]), () => []).sources }), { width: 1280, height: 800 })
    await advance(page, 3000)
    await select(page, WAITING)
    await until(page, 'the other one rolls', async () => page.evaluate(() => (globalThis.viewerTest as { clock: { now: number } }).clock.now >= Date.UTC(2026, 0, 15, 18, 0, 28)), true, 30_000)
    assert.equal((await start(page, 'takeoff')).subject, WAITING); check.sample()
    await press(page, 'Escape')
    await advance(page, 1500)
    await press(page, 'Escape') // clears the selection
    await advance(page, 500)
    assert.equal((await start(page, 'takeoff')).subject, HERO, 'without a selection, the one that rolls'); check.sample()
    await page.context().close()

    // One on a stand cannot be filmed, and the page says why.
    const { page: quiet } = await open(await serve(check, { sources: skySources((now) => sky(now).filter(({ aircraftId }) => aircraftId === G2), () => []).sources }))
    await advance(quiet, 1000)
    await select(quiet, G2)
    await press(quiet, 'd')
    await until(quiet, 'why it is not filmed', () => text(quiet, '#blk-offer .offer-msg'), 'No aircraft lined up or rolling on an MSP runway right now. DAL606 is not on a runway.', 6000)
    assert.equal(await cameraOn(quiet), undefined); check.sample()
    await quiet.context().close()
  })
  // early-airborne-flag: its transponder says "airborne" from 100 kt on.
  const plan = createScenario('early-airborne-flag', 7, kmsp(), { startMs: START }), { wheelsAt } = plan.movements(plan.endsAt!)[0]!
  const { page } = await open(await serve(check, { sources: [scenarioSource(createScenario('early-airborne-flag', 7, kmsp(), { startMs: START }), { intervalMs: 1000, idleIntervalMs: 1000 })] }), { width: 640, height: 400 })
  await advance(page, 6000)
  const { subject } = await start(page, 'takeoff')
  await watch(page, subject!)
  const seen = await follow(page, wheelsAt - START + 45 * SEC, { stepMs: 500, frameMs: 1000 / 30 }), frames = (await watched(page)).filter((one) => !one.ended)
  assert.deepEqual(shotNames(seen.film), ['lineup', 'roll', 'rotation', 'climb']); check.sample()
  const early = seen.log.filter(({ now }) => now > wheelsAt - 9000 && now < wheelsAt - 500)
  assert.ok(early.length > 10)
  for (const { parts, sub } of early) { assert.match(parts['state'] ?? '', /take-off roll/i); assert.doesNotMatch(sub, /\d ft\b/) }
  check.sample(2)
  for (const { now, me } of frames) if (now < wheelsAt - 2500) assert.ok(me!.heightM <= 3.5, `drawn ${me!.heightM} m up on the runway`)
  assert.ok(seen.film.shots[3]!.at > wheelsAt, 'the climb shot waits for the climb'); check.sample(2)
  ends(seen, 'finished')
  assert.match((await overlay(page)).card?.text ?? '', /took off from 30L/); check.sample()
})
