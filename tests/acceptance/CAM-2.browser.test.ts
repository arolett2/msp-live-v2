// CAM-2 on the page: the feed is silent from 15 s before the touchdown. Ports arrival-gap.cjs. SPEC.md C-05: the drawn
// touchdown cuts to the rollout, and only a report makes it a landing.
import assert from 'node:assert/strict'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource } from '../harness/index.ts'
import type { FrameSeen } from '../fixtures/camera-page.ts'
import { cardStays, cast, ends, follow, lane, overlay, pairs, shotNames, start, watch, watched, when } from '../fixtures/camera-page.ts'
import { KT, landing } from '../fixtures/flying.ts'
import { advance, kmsp, metresBetween, near, openViewer, rowIds, skySources } from '../fixtures/page.ts'
import { NM, SEC, START } from '../fixtures/resolving.ts'

const SHOTS = ['side', 'threshold', 'rollout']
const flown = (frames: FrameSeen[]) => frames.filter(({ ended }) => !ended)

acceptance('CAM-2', 'gap-arrival: the subject coasts, says it is estimated, cuts at the drawn touchdown, claims no landing before the report, and does not jump when that comes', { samples: 16, browser: true, timeoutMs: 600_000 }, async (check) => {
  const wheelsAt = (() => { const plan = createScenario('gap-arrival', 7, kmsp(), { startMs: START }); return plan.movements(plan.endsAt!)[0]!.wheelsAt })()
  const startMs = wheelsAt - 60 * SEC, silentFrom = wheelsAt - 15 * SEC, heardAgain = wheelsAt + 15 * SEC
  const { page } = await openViewer(check, { sources: [scenarioSource(createScenario('gap-arrival', 7, kmsp(), { startMs: START }), { intervalMs: 1000, idleIntervalMs: 1000 })], startMs }, { width: 640, height: 400 })
  await advance(page, 5000)
  const { subject } = await start(page, 'arrival')
  assert.ok(subject)
  await watch(page, subject)
  const seen = await follow(page, 100_000, { stepMs: 500 }), frames = flown(await watched(page))
  const gap = frames.filter(({ now }) => now > silentFrom && now < heardAgain), estimated = gap.filter(({ me }) => me?.estimated)
  assert.ok(gap.length > 1500 && frames.every(({ me }) => me), 'it is drawn in every frame, all through the gap'); check.sample()

  const down = frames.find(({ me }) => me!.onSurface)!, rollout = seen.film.shots.find(({ name }) => name === 'rollout')
  await check.row('P-H04', () => {
    // The last report is 15 s before the wheels touch, and the prediction from it lasts about ten.
    const first = estimated[0]!
    assert.ok(first && first.now > silentFrom + 6000 && first.now < silentFrom + 14_000, `estimated from ${(first?.now - silentFrom) / SEC} s into the gap`)
    // The held server goes ahead of the page in steps of 250 ms, so the first report may be here that much early.
    assert.ok(gap.filter(({ now }) => now > first.now && now <= heardAgain - 250).every(({ me }) => me!.estimated), 'and until the reports are back')
    for (const { me } of estimated) assert.ok(Math.abs(lane().where(me!).acrossM) <= 40, `${lane().where(me!).acrossM} m from the centreline`)
    assert.ok(Math.abs(lane().where(estimated.at(-1)!.me!).acrossM) < 5, 'it ends on the centreline')
    for (let i = 1; i < estimated.length; i++) assert.ok(lane().where(estimated[i]!.me!).alongM - lane().where(estimated[i - 1]!.me!).alongM > -0.05, 'never backward')
    // Braking, over six seconds of the rollout it was not seen in.
    const braking = estimated.filter(({ now }) => now > down.now + 1500 && now < down.now + 9500), a = braking[0]!, b = braking.at(-1)!
    assert.ok(b.now - a.now > 5000, 'it rolls out on the estimate')
    const seconds = (b.now - a.now) / SEC, moved = lane().where(b.me!).alongM - lane().where(a.me!).alongM
    near(((a.me!.speedKt - b.me!.speedKt) * KT) / seconds, 2.2, 0.15, 'braking, by its speed')
    near((2 * (a.me!.speedKt * KT * seconds - moved)) / seconds ** 2, 2.2, 0.5, 'braking, by its place')
    check.sample(4)
  })

  // The cut, at the drawn touchdown and inside the gap: nobody had reported it.
  assert.ok(down.now > silentFrom && down.now < heardAgain, 'drawn down inside the gap')
  near(down.now, wheelsAt, 4000, 'the drawn touchdown')
  assert.deepEqual(shotNames(seen.film).filter((name) => name !== 'chase'), SHOTS)
  near(rollout!.at, down.now, 350, 'the rollout begins there')
  check.sample(3)

  // The words, at every step.
  let said = 0, unseen = 0
  for (const { now, parts, all, sub } of seen.log) {
    if (now < heardAgain) assert.doesNotMatch(all, /landed/i, `${(now - silentFrom) / SEC} s into the gap`)
    assert.doesNotMatch(all, /lost contact/i)
    const frame = frames.findLast((one) => one.now <= now - 250), later = frames.find((one) => one.now >= now)
    if (!frame || !later || frame.me!.estimated !== later.me!.estimated || frame.me!.onSurface !== later.me!.onSurface) continue // it changed since the words were written
    assert.equal(/position estimated/i.test(parts['estimate'] ?? ''), frame.me!.estimated, sub)
    assert.equal(/touchdown not observed/i.test(parts['estimate'] ?? ''), frame.me!.estimated && frame.me!.onSurface, sub)
    if (frame.me!.estimated) said++
    if (frame.me!.estimated && frame.me!.onSurface) unseen++
  }
  assert.ok(said >= 6 && unseen >= 6, `"position estimated" ${said} times, "touchdown not observed" ${unseen} times`)
  check.sample(2)

  // No jump, above all when the reports are back; and never dimmed.
  for (const { a, b } of pairs(frames, undefined, 300)) {
    const step = metresBetween(a.me, b.me)
    assert.ok(step <= 4 && Math.abs(b.me.heightM - a.me.heightM) <= 0.6, `${step.toFixed(1)} m in one frame, ${(b.now - heardAgain) / SEC} s after the reports are back`)
    if (b.shot !== 'threshold') assert.ok(metresBetween(a.eye, b.eye) <= 6, `the camera jumps ${metresBetween(a.eye, b.eye).toFixed(1)} m`)
  }
  for (const { me } of frames) assert.equal(me!.fade, 1, 'it does not dim')
  assert.ok(frames.some(({ now, me }) => now > heardAgain + 1000 && !me!.estimated), 'it goes on from the reports')
  check.sample(3)

  const ended = ends(seen, 'finished')
  assert.ok(ended.at > heardAgain, 'it waits for what really happened')
  assert.match(seen.log.at(-1)!.card?.text ?? '', /landed 30L/)
  assert.doesNotMatch(seen.log.at(-1)!.card?.text ?? '', /not observed/)
  check.sample(3)
})

acceptance('CAM-2', 'when no report comes back the end card says the touchdown was not observed, and stays four seconds', { samples: 8, browser: true, timeoutMs: 600_000 }, async (check) => {
  const HERO = 'icao:a20001', way = landing(135, -1.6 * NM), touchS = when(way, ({ onSurface }) => onSurface)
  const { page } = await openViewer(check, { sources: skySources(cast(() => [{ aircraftId: HERO, callsign: 'DAL2020', typeCode: 'A321', from: START, way, silent: [touchS - 13, Infinity], dropped: true }]), () => []).sources }, { width: 640, height: 400 })
  await advance(page, 3000)
  await start(page, 'arrival')
  await watch(page, HERO)
  const seen = await follow(page, 80_000, { frameMs: 50 }), frames = flown(await watched(page)), ended = ends(seen, 'finished')
  for (const { all } of seen.log) assert.doesNotMatch(all, /landed/i)
  check.sample()
  await check.row('P-H06', async () => {
    assert.equal(seen.log.at(-1)!.card?.reason, 'finished')
    // It had slowed down first, on the estimate, which lasts no longer than 45 s.
    assert.ok(frames.at(-1)!.me!.speedKt < 42 && ended.at < START + (touchS - 13 + 46.5) * SEC); check.sample(2)
    await cardStays(page, ended, 4000, /DAL2020.*touchdown not observed/); check.sample()
  })
  await check.row('P-B19', () => {
    const { text = '' } = seen.log.at(-1)!.card ?? {}
    assert.match(text, /touchdown not observed/); assert.doesNotMatch(text, /\blanded\b/); check.sample()
    const rolled = seen.log.filter(({ now }) => now > START + (touchS + 4) * SEC && now < ended.at - 500)
    assert.ok(rolled.length > 5)
    for (const { parts } of rolled) assert.match(parts['estimate'] ?? '', /position estimated.*touchdown not observed/)
    check.sample()
  })
  // The server let it go meanwhile. The film kept it; the list does not have it.
  await advance(page, 3000)
  assert.deepEqual([await rowIds(page), (await overlay(page)).camera], [[], undefined])
  check.sample(2)
})
