// CAM-1 on the page: a whole arrival from 5.5 nm out to the end card. Ports qa-demos.cjs (D2, D5) and the fixture limits
// of chase-smooth.cjs.
import assert from 'node:assert/strict'
import type { AircraftId, Ms } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import type { Actor, FrameSeen, Overlay } from '../fixtures/camera-page.ts'
import { cardStays, cast, ends, follow, film, isClean, lane, overlay, pairs, placed, shotNames, start, watch, watched, when } from '../fixtures/camera-page.ts'
import { KT, landing } from '../fixtures/flying.ts'
import { P1, advance, circling, eventually, kmsp, near, on, openViewer, select, serve, skySources, startBrowser } from '../fixtures/page.ts'
import { MIN, NM, SEC, START, listed } from '../fixtures/resolving.ts'

const HERO = 'icao:a10001', BEHIND = 'icao:a10002', BESIDE = 'icao:a10003', AWAY = 'icao:a10004'
const SHOTS = ['chase', 'side', 'threshold', 'rollout']
const CENTRAL = { x: [0.3 * 1440, 0.7 * 1440], y: [0.3 * 900, 0.7 * 900] } as const

acceptance('CAM-1', 'a full arrival: four shots at their distances, a clean picture, a true lower third and an end card that says it landed on 30L', { samples: 40, browser: true, timeoutMs: 600_000 }, async (check) => {
  const way = landing(135, -5.5 * NM), touches = START + when(way, ({ onSurface }) => onSurface) * SEC
  // Its transponder is silent for ten seconds of the chase: long enough for the age of the report to be said, too short for an estimate.
  const hero: Actor = { aircraftId: HERO, callsign: 'DAL1234', typeCode: 'A321', from: START, way, silent: [30, 40] }
  const behind: Actor = { aircraftId: BEHIND, callsign: 'SWA222', typeCode: 'B738', from: START, way: landing(135, -10 * NM) }
  const parked = (aircraftId: AircraftId, callsign: string, place: { lat: number; lon: number }, now: Ms) =>
    ({ aircraftId, callsign, typeCode: 'A320', category: 'A3', observedAt: now - 200, ...place, ground: 'ground' as const, groundSpeedKt: 0, trackDeg: 20, method: 'adsb' as const })
  const { page } = await openViewer(check, { sources: skySources((now) => [
    ...cast(() => [hero, behind])(now),
    parked(BESIDE, 'DAL333', lane().at({ alongM: 1000, acrossM: 260 }), now), // beside the runway: near enough for its model in the rollout
    parked(AWAY, 'DAL444', lane().at({ alongM: 5200, acrossM: 2600 }), now),
    circling(now, { aircraftId: P1, nm: 9, bearing: 200, altBaroFt: 9000, callsign: 'UAL707', typeCode: 'B739' }),
  ], () => [listed({ direction: 'arrival', flightNumber: 1234, scheduledAt: START + 5 * MIN })]).sources }, { width: 1440, height: 900 })
  await advance(page, 8000)
  await select(page, P1) // another one is selected: the outline and the labels of a film do not depend on it
  await advance(page, 4000)
  await on(page, (t) => t.setCamera({ ...t.camera(), heightM: 16_000 })) // rings show from 14 km up
  const context = await eventually(page, 'rings, centrelines and glow are there before', () => placed(page), ({ ring, centreline, glow }) => ring > 0 && centreline > 0 && glow > 0, 15_000)

  const began = await start(page, 'arrival')
  await check.row('P-H01', () => { assert.deepEqual([began.subject, began.shot], [HERO, 'chase'], 'the nearest to its threshold, not the selected one'); check.sample() }) // and in Node, for its limits
  await advance(page, 1000)
  await on(page, (t) => t.settled())

  // ---- the lower third against the truth
  const truthAt = (now: Ms) => { // of the last report that can have arrived
    let s = (now - START) / SEC - 0.2
    if (s >= 30 && s < 40) s = 30
    return way.at(s)
  }
  let read = 0, sawAge = false
  const reads = (seen: Overlay): void => {
    const { title, parts, now } = seen
    assert.match(title, /^DAL1234 · Sample Air$/)
    const truth = truthAt(now)
    assert.deepEqual([parts['airline'], parts['type'], parts['route']], ['Sample Air', 'A321', 'SEA → MSP'])
    assert.match(parts['runway'] ?? '', /\b30L\b/)
    // Heard again at 40 s, and the server asks once a second: for that second either report may be the one shown.
    if (now > START + 39_800 && now < START + 41_500) { read++; return }
    near(Number(/^([\d.]+) kt$/.exec(parts['speed'] ?? '')?.[1]), truth.speedMps / KT, 7, `speed in "${seen.sub}"`)
    if (!truth.onSurface && now < touches - 3000) {
      near(Number(/^([\d,]+) ft$/.exec(parts['altitude'] ?? '')?.[1]?.replace(',', '')), kmsp().elevationMslFt + truth.heightM / 0.3048, 100, `altitude in "${seen.sub}"`)
      if (truth.alongM < -400) near(Number(/([\d.]+) nm/.exec(parts['distance'] ?? '')?.[1]), -way.at((now - START) / SEC).alongM / NM, 0.15, `distance in "${seen.sub}"`)
    }
    const silentS = (now - START) / SEC - 30
    if (silentS >= 8.9 && silentS < 10) { near(Number(/(\d+) s/.exec(parts['age'] ?? '')?.[1]), silentS, 1.5, `age in "${seen.sub}"`); sawAge = true }
    if (now < START + 29_000) assert.equal(parts['age'], undefined, 'a fresh report needs no word about its age')
    assert.equal(parts['estimate'], undefined, 'nothing is estimated here')
    assert.doesNotMatch(seen.all, /simulated|replay|lost contact/i)
    read++
  }

  // ---- ten seconds of chase, every frame
  await watch(page, HERO)
  const chase = await follow(page, 10_000)
  const inChase = await watched(page)
  const slides: number[] = pairs(inChase).map(({ a, b }) => Math.hypot(b.me.x - a.me.x, b.me.y - a.me.y)).sort((p, q) => p - q)
  assert.ok(slides.length > 500, `${slides.length} frames of the chase`)
  const middle = inChase.filter(({ me }) => me && me.x >= CENTRAL.x[0] && me.x <= CENTRAL.x[1] && me.y >= CENTRAL.y[0] && me.y <= CENTRAL.y[1])
  assert.ok(middle.length >= 0.98 * inChase.length, `in the middle of the picture in ${middle.length} of ${inChase.length} frames`)
  assert.ok(slides[Math.floor(slides.length * 0.95)]! <= 6 && slides.at(-1)! <= 10, `it moves ${slides[Math.floor(slides.length * 0.95)]} px a frame, at most ${slides.at(-1)}`)
  for (const { me } of inChase) assert.ok(me && me.sizePx >= 60 && me.sizePx <= 400 && me.model, `its model, ${me?.sizePx} px long`)
  check.sample(3)

  // ---- the rest of the film
  await watch(page, HERO)
  let taxiLines = 0                   // unlike the rings and centrelines, they stay in a filmed shot
  const context2: { shot: string; placed: Awaited<ReturnType<typeof placed>> }[] = [], insets = new Map<string, string>()
  const rest = await follow(page, 230_000, {
    frameMs: 1000 / 30,
    at: async (seen, { shot, ended }) => {
      if (ended || seen.shot !== shot) return
      insets.set(shot, seen.inset)
      if (context2.filter((one) => one.shot === shot).length < 2) { context2.push({ shot, placed: await placed(page) }); if (await on(page, (t) => t.placed('taxi-line').some((one) => one.shown))) taxiLines++; await isClean(page, seen); check.sample() }
    },
  })
  assert.ok(taxiLines > 0, 'taxi lines stay on in the close shots')
  const frames: FrameSeen[] = [...inChase, ...(await watched(page)).filter(({ ended }) => !ended)], ended = ends(rest, 'finished')

  await check.row('P-H02', () => {
    const { shots } = rest.film
    assert.deepEqual(shotNames(rest.film), SHOTS)
    const distance = Object.fromEntries(shots.map(({ name, distanceM }) => [name, distanceM ?? NaN]))
    // The rules are asked at every step, and a cut takes a quarter of a second: at 69 m/s it comes at most 60 m late.
    near(distance['side']!, 2.5 * NM - 25, 40, 'the side shot begins at 2.5 nm')
    near(distance['threshold']!, 0.35 * NM - 25, 40, 'the threshold shot at 0.35 nm')
    const down = frames.find(({ me }) => me?.onSurface)
    near(shots[3]!.at, down!.now, 350, 'the rollout at the drawn touchdown')
    near(down!.now, touches, 2500, 'which is where it truly touched down')
    const slow = START + when(way, ({ onSurface, speedMps }) => onSurface && speedMps < 40 * KT) * SEC
    assert.ok(ended.at >= slow - 200 && ended.at <= slow + 3000, `it ends at 40 kt: ${(ended.at - slow) / SEC} s after it`)
    assert.deepEqual([...insets].map(([shot, inset]) => [shot, inset]), SHOTS.map((shot, i) => [shot, `shot ${i + 1}/4 · ${shot}`]))
    check.sample(6)
  })
  await check.row('P-H03', () => {
    for (const seen of [...chase.log, ...rest.log]) if (seen.now < ended.at - 200) reads(seen)
    assert.ok(read > 100 && sawAge, `${read} lower thirds were read, one of them old`)
    check.sample(5)
  })
  await check.row('P-H13', () => {
    for (const { shot, placed } of context2) { assert.deepEqual(placed, { ring: 0, centreline: 0, glow: 0 }, `${shot}: no rings, centrelines or glow`); check.sample() }
    for (const { now, cutting, others } of frames) {
      const icon = !cutting && now > began.startedAt + 500 && others.find((one) => one.icon)
      assert.ok(!icon, `the icon of ${icon && icon.id} is hidden`)
    }
    // Models that are near stay.
    const rollout = frames.filter(({ shot, cutting }) => shot === 'rollout' && !cutting)
    assert.ok(rollout.filter(({ others }) => others.some((one) => one.id === BESIDE && one.model)).length > 0.8 * rollout.length, 'the one beside the runway is drawn as a model in the rollout')
    check.sample(2)
  })
  await check.row('P-H20', () => {
    const settled = frames.filter(({ now, cutting }) => !cutting && now > began.startedAt + 500)
    let large = 0
    for (const { me, others, shot } of settled) {
      assert.ok(me, `${shot}: the subject is drawn in every frame`)
      assert.deepEqual([me.trail, me.stem, me.outline, me.fade], [false, false, false, 1], `${shot}: no trail, stem or outline, and never dimmed`)
      if (me.sizePx > 100) { large++; assert.equal(me.label, false, `${shot}: no label over a subject of ${me.sizePx} px`) }
      for (const one of others) {
        assert.ok(!one.trail && !one.stem, `${shot}: no trail or stem on ${one.id}`)
        if (one.label) assert.ok(one.model && !one.onSurface && one.id === BEHIND, `${shot}: a label on ${one.id}`)
      }
    }
    assert.ok(large > 100, `${large} frames with a large subject`)
    check.sample(3)
  })
  // No jump in the shots that ride along: on the screen, backward, in attitude or in height, and no surge or stall. Those
  // are the limits of chase-smooth.cjs and of MOT-3: a speed more than 35% off for three frames, or 1.1 m too far in one.
  let off = 0
  for (const { a, b } of pairs(inChase)) {
    const step = lane().where(b.me).alongM - lane().where(a.me).alongM, due = (a.me.speedKt * KT * (b.now - a.now)) / SEC
    off = step < 0.65 * due || step > 1.35 * due ? off + 1 : 0
    assert.ok(step > -0.02 && step <= due + 1.1 && off < 3, `it moves ${step} m where ${due} m are due, ${(b.now - START) / SEC} s from the start, frame ${off} of a surge or stall`)
    assert.ok(Math.abs(b.me.heightM - a.me.heightM) <= 0.4 && Math.abs((b.me.pitchDeg ?? 0) - (a.me.pitchDeg ?? 0)) <= 0.25, 'no step in height or attitude')
  }
  check.sample()

  assert.match(rest.log.at(-1)!.card?.text ?? '', /DAL1234.*landed 30L/)
  assert.equal(rest.log.at(-1)!.card?.reason, 'finished')
  for (const seen of rest.log.slice(0, -1)) assert.ok(seen.now >= ended.at || !/landed/i.test(seen.all), 'nothing is said to have landed before the end')
  await cardStays(page, ended, 4000, /landed 30L/)
  await advance(page, 2500)
  assert.deepEqual(await placed(page), { ...context, glow: (await placed(page)).glow }, 'rings and centrelines are back')
  assert.deepEqual((await overlay(page)).chrome, { opacity: 1, clicks: true }, 'and the controls')
  check.sample(3)
})

acceptance('CAM-1', 'a cut dips to dark for a quarter of a second; the exit hint and the badge of made-up traffic are there', { samples: 10, browser: true, timeoutMs: 600_000 }, async (check) => {
  const open = await startBrowser(check)
  await check.row('P-H19', async () => {
    const way = landing(135, -2.75 * NM)
    const { page } = await open(await serve(check, { sources: skySources(cast(() => [{ aircraftId: HERO, callsign: 'DAL1234', typeCode: 'A321', from: START, way }]), () => []).sources }), { width: 640, height: 400 })
    await advance(page, 1500)
    await start(page, 'arrival')
    await advance(page, 600) // the change to the first shot may be under a dip of its own
    await watch(page, HERO)
    // In steps of 50 ms round the cut, so that the picture itself is seen to go dark and come back.
    let darkest = 0, before = 1
    const cut = await follow(page, 15_000, { stepMs: 50, until: ({ dip }, { shots, cutting }) => { if (shots.length === 1 && !cutting) before = dip; darkest = Math.max(darkest, dip); return shots.length === 2 && !cutting } })
    assert.deepEqual(shotNames(cut.film), ['chase', 'side'])
    assert.ok(before < 0.05 && darkest > 0.6 && cut.log.at(-1)!.dip < 0.4, `dark ${before} before, ${darkest} at the cut, ${cut.log.at(-1)!.dip} after`)
    const dips = async (): Promise<number[]> => {
      const lengths: number[] = []
      let from: number | undefined
      for (const { now, cutting } of await watched(page)) { if (cutting) from ??= now; else if (from !== undefined) { lengths.push(now - from); from = undefined } }
      return lengths
    }
    const [first, ...more] = await dips()
    near(first ?? 0, 250, 40, 'the length of the dip'); assert.deepEqual(more, []); check.sample(3)
    await watch(page, HERO)
    await follow(page, 100_000, { until: (_, { shot, cutting }) => shot === 'rollout' && !cutting })
    await advance(page, 500)
    const later = await dips()
    assert.equal(later.length, 2); for (const ms of later) near(ms, 250, 40, 'each cut'); check.sample(2)
    const live = await overlay(page)
    assert.deepEqual([live.hint, live.badge, live.badgeSimulated, live.letterbox], ['Drag to look around · scroll to zoom · Esc to exit', '', false, false]); check.sample()
    await page.context().close()

    const { page: made } = await open(await serve(check, { simulate: 'arrival' }), { width: 640, height: 400 })
    await advance(made, 3000)
    await start(made, 'arrival')
    await follow(made, 5000, { at: async (seen) => { assert.deepEqual([seen.badge, seen.badgeSimulated, seen.hint], ['SIMULATED', true, 'Drag to look around · scroll to zoom · Esc to exit']); check.sample() } })
    // The badge is there without the controls too.
    assert.ok((await film(made))?.subject)
    check.sample()
  })
})
