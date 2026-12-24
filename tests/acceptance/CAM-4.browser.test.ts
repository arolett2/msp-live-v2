// CAM-4 on the page: a departure that falls silent in its roll. Ports the outage part of qa-takeoff.cjs.
import assert from 'node:assert/strict'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource } from '../harness/index.ts'
import { cardStays, ends, follow, overlay, shotNames, start, watch, watched } from '../fixtures/camera-page.ts'
import { advance, kmsp, openViewer } from '../fixtures/page.ts'
import { SEC, START } from '../fixtures/resolving.ts'

acceptance('CAM-4', 'gap-departure: no estimate, no climb and no take-off; it ends 20 s after the last report and says so', { samples: 9, browser: true, timeoutMs: 200_000 }, async (check) => {
  const wheelsAt = (() => { const plan = createScenario('gap-departure', 7, kmsp(), { startMs: START }); return plan.movements(plan.endsAt!)[0]!.wheelsAt })()
  const silentFrom = wheelsAt - 10 * SEC // to 20 s after the wheels leave: thirty seconds
  const { page } = await openViewer(check, { sources: [scenarioSource(createScenario('gap-departure', 7, kmsp(), { startMs: START }), { intervalMs: 1000, idleIntervalMs: 1000 })] }, { width: 640, height: 400 })
  await advance(page, 6000)
  const { subject, shot } = await start(page, 'takeoff')
  assert.ok(subject); assert.equal(shot, 'lineup'); check.sample()
  await watch(page, subject)
  const seen = await follow(page, silentFrom - START + 40 * SEC, { stepMs: 500, frameMs: 1000 / 30 }), frames = (await watched(page)).filter((one) => !one.ended)

  const ended = ends(seen, 'lost'), quietS = (ended.at - silentFrom) / SEC
  await check.row('P-H10', () => { // the other three ends are in Node, and on the page in CAM-5
    assert.ok(quietS > 18.7 && quietS < 21.5, `it ends ${quietS} s after the last report`); check.sample(2)
    // It truly flew ten seconds ago. Nobody said so, and so neither does the film.
    assert.ok(!shotNames(seen.film).includes('climb'), JSON.stringify(shotNames(seen.film))); check.sample()
    for (const { now, me } of frames) {
      assert.ok(me && !me.estimated, `${(now - silentFrom) / SEC} s into the gap nothing is estimated`)
      assert.ok(me.heightM <= 3.5, `it is not drawn flying: ${me.heightM} m`)
    }
    check.sample(2)
  })
  const { card } = seen.log.at(-1)!, name = seen.log[0]!.title.split(' · ')[0]!
  assert.ok(name.length > 3)
  assert.equal(card?.reason, 'lost')
  assert.ok(card?.text.includes(`Lost contact with ${name} · no take-off recorded`), card?.text)
  for (const { all, parts } of seen.log) { assert.doesNotMatch(all, /took off|position estimated/i); assert.doesNotMatch(parts['altitude'] ?? '', /ft/) }
  check.sample(2)
  await cardStays(page, ended, 2500, /Lost contact/)
  // The reports are back ten seconds later. The film does not start again by itself.
  await advance(page, 12_000, { frameMs: 100 })
  assert.equal((await overlay(page)).camera, undefined); check.sample()
})
