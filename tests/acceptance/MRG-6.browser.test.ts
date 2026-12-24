// MRG-6 on the page: how an aircraft fades as its position grows old, and when it goes (PARITY P-A07: fading from 20 s,
// at most to 0.2, or to 0.35 while the sources fail; gone after 30 s of good answers without it).
import assert from 'node:assert/strict'
import type { Ms, PositionReport } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { acceptance, controlledSource } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import {
  MINUTE, SECOND, advance, batchOf, hex, movers, noErrors, openViewer, readings, skip, startFrames, stopFrames,
} from '../fixtures/frame-page.ts'
import type { Mover, Place } from '../fixtures/frame-page.ts'

const world = movers(), LAG_MS = 1000
const jet = { typeCode: 'A320', category: 'A3', heightFt: 12_000 }
const STAYS: Mover = { ...jet, id: hex(1), callsign: 'STAYS1', eastM: -9000, northM: -20_000, track: 0, kt: 250 }
const FREEZES: Mover = { ...jet, id: hex(2), callsign: 'FREEZE2', eastM: 9000, northM: -20_000, track: 0, kt: 250 }
const LEAVES: Mover = { ...jet, id: hex(3), callsign: 'LEAVES3', eastM: 0, northM: 20_000, track: 90, kt: 250 }
const FLEET = [STAYS, FREEZES, LEAVES], IDS = FLEET.map((m) => m.id)

const fading = (ageS: number, floor: number): number => Math.min(1, Math.max(floor, 1 - (ageS - 20) / 40))
/** Every frame: as faded as its age says. `floorAt` may give two floors for a time in which it changes. */
function fadesAsItAges(what: string, places: Place[], observedAt: (now: Ms) => Ms, floorAt: (now: Ms) => number[], check: Check): void {
  assert.ok(places.length > 0, `${what}: no frames`)
  for (const place of places) {
    const ageS = (place.now - observedAt(place.now)) / 1000, floors = floorAt(place.now)
    assert.ok(Math.abs(place.ageS - ageS) <= 0.35, `${what}: the page says ${place.ageS.toFixed(1)} s old, it is ${ageS.toFixed(1)}`)
    assert.ok(floors.some((floor) => Math.abs(place.fade - fading(ageS, floor)) <= 0.02), `${what}, ${ageS.toFixed(1)} s old: opacity ${place.fade.toFixed(2)}, should be ${floors.map((floor) => fading(ageS, floor).toFixed(2))}`)
    // From this far nothing else dims an icon. One that is replaced by nothing at all would have no icon opacity.
    assert.ok(place.iconOpacity !== undefined && Math.abs(place.iconOpacity - place.fade) <= 0.03, `${what}, ${ageS.toFixed(1)} s old: its icon is drawn with ${place.iconOpacity}, not ${place.fade.toFixed(2)}`)
  }
  check.sample()
}
const farAbove = async (page: Page): Promise<void> => {
  await page.evaluate(({ lat, lon }) => (viewerTest as TestSurface).setCamera({ lat, lon, heightM: 90_000, headingDeg: 0, pitchDeg: -90 }), world.center)
  await advance(page, 200)
}

acceptance('MRG-6', 'on the page: fading with age, and going after 30 s of good answers', { browser: true, step: 5, samples: 6, timeoutMs: 170_000 }, async (check) => {
  let frozenAt: Ms | undefined, left = false
  const good: Ms[] = []
  const rows = (now: Ms): PositionReport[] => {
    const at = now - LAG_MS
    return [world.report(STAYS, at), world.report(FREEZES, Math.min(at, frozenAt ?? at)), ...(left ? [] : [world.report(LEAVES, at)])]
  }
  const feed = controlledSource((now) => { good.push(now); return batchOf(now, rows(now)) }, { idleIntervalMs: 2000 })
  const opened = await openViewer(check, { sources: [feed.source], settings: { map: 'plain' } }), { page } = opened
  await advance(page, 10_000, { frameMs: 50 })
  await farAbove(page)

  await check.row('P-A07', async () => {
    // One is still listed, but with the same old position; the other is no longer listed.
    frozenAt = good.at(-1)! - LAG_MS; left = true
    const leftAt = good.at(-1)!, frozen = frozenAt
    await startFrames(page, IDS)
    const said = await readings(page, 104 * SECOND, 500, { frameMs: 100 }), places = await stopFrames(page)
    const firstWithout = good.find((t) => t > leftAt)!, firstOld = good.find((t) => t - frozen > MINUTE)!
    for (const [who, from] of [[LEAVES, firstWithout], [FREEZES, firstOld]] as const) {
      for (const { now, ids, drawn } of said) {
        const there = ids.includes(who.id), since = `${((now - from) / 1000).toFixed(1)} s after the first good answer without it`
        assert.equal(drawn.includes(who.id), there, `${who.callsign}: drawn while it is known`)
        if (now < from + 30_000) assert.ok(there, `${who.callsign} is gone ${since}`)
        if (now >= from + 35_000) assert.ok(!there, `${who.callsign} is still there ${since}`)
      }
      check.sample()
    }
    assert.ok(said.every(({ ids }) => ids.includes(STAYS.id)))
    fadesAsItAges('one that is no longer listed', places[LEAVES.id]!, () => leftAt - LAG_MS, () => [0.2], check)
    fadesAsItAges('one with an old position', places[FREEZES.id]!, () => frozen, () => [0.2], check)
    assert.ok(places[FREEZES.id]!.some(({ fade }) => fade === 0.2 || Math.abs(fade - 0.2) < 0.001), 'it came down to 0.2')
    assert.ok(places[STAYS.id]!.every(({ fade, iconOpacity }) => fade === 1 && iconOpacity === 1), 'one with fresh positions does not fade'); check.sample()
    // Healthy again, it is back in full.
    frozenAt = undefined; left = false
    await advance(page, 4_000, { frameMs: 50 })
    const back = await page.evaluate((ids) => ids.map((id) => (viewerTest as TestSurface).aircraft(id)?.fade), IDS)
    assert.deepEqual(back, [1, 1, 1], 'all are back'); check.sample()
  })
  await noErrors(opened)
})

acceptance('MRG-6', 'on the page: all sources fail for three minutes, and return', { browser: true, step: 5, samples: 6, timeoutMs: 170_000 }, async (check) => {
  let frozenAt: Ms | undefined
  const good: Ms[] = []
  const feed = controlledSource((now) => {
    good.push(now)
    return batchOf(now, FLEET.map((m) => world.report(m, m === FREEZES ? Math.min(now - LAG_MS, frozenAt ?? Infinity) : now - LAG_MS)))
  }, { idleIntervalMs: 2000 })
  const opened = await openViewer(check, { sources: [feed.source], settings: { map: 'plain' } }), { page } = opened
  await advance(page, 10_000, { frameMs: 50 })
  await farAbove(page)
  await check.row('P-A07', async () => {
    // One has had no new position for a while when the failure begins, so that it is the first to reach the limit.
    frozenAt = good.at(-1)! - LAG_MS
    const frozen = frozenAt
    await advance(page, 50_000, { frameMs: 100 })
    await startFrames(page, IDS)
    const before = await readings(page, 6_000, 500, { frameMs: 100 }) // 56 s old, so down to 0.2; not yet 60 s
    feed.fail = new Error('made to fail')
    const during = await readings(page, 3 * MINUTE, 1000, { frameMs: 100 }), lastGood = good.at(-1)!
    for (const { now, ids, drawn } of [...before, ...during]) {
      assert.deepEqual([[...ids].sort(), [...drawn].sort()], [IDS, IDS], `nobody goes while there are no good answers, ${(now - lastGood) / 1000} s after the last`)
    }
    check.sample()
    const places = await stopFrames(page)
    // The sources are failing from 10 s after the last good answer; the page may take up to 2 s to say so.
    const floorAt = (now: Ms): number[] => (now - lastGood < 9_900 ? [0.2] : now - lastGood < 12_000 ? [0.2, 0.35] : [0.35])
    // Until the failure the good answers keep the other two fresh.
    const heardAt = (now: Ms): Ms => (now >= lastGood ? lastGood : good.filter((t) => t <= now).at(-1)!) - LAG_MS
    // The page has a new answer a moment after the server: look away from that moment.
    const calm = (all: Place[]): Place[] => all.filter(({ now }) => now >= lastGood + 300)
    fadesAsItAges('the one that was old already', places[FREEZES.id]!, () => frozen, floorAt, check)
    fadesAsItAges('one in the air', calm(places[STAYS.id]!), heardAt, floorAt, check)
    fadesAsItAges('another', calm(places[LEAVES.id]!), heardAt, floorAt, check)
    const at = (all: Place[], now: Ms) => all.find((place) => place.now >= now)!.fade
    assert.ok(at(places[FREEZES.id]!, lastGood + 5_000) < 0.21 && at(places[FREEZES.id]!, lastGood + 13_000) > 0.34, 'the limit goes up when the sources fail'); check.sample()

    // They return: everyone in full again, and nobody is removed for the time in which nobody could be seen.
    feed.fail = undefined; frozenAt = undefined
    const failedUntil = during.at(-1)!.now
    for (let waited = 0; !good.some((t) => t >= failedUntil); waited += 2000) {
      assert.ok(waited < 5 * MINUTE, 'the source is asked again within 5 min')
      await skip(page, 2000)
    }
    const after = await readings(page, 40_000, 1000, { frameMs: 100 })
    for (const { ids, drawn } of after) assert.deepEqual([[...ids].sort(), [...drawn].sort()], [IDS, IDS])
    assert.deepEqual(await page.evaluate((ids) => ids.map((id) => (viewerTest as TestSurface).aircraft(id)?.fade), IDS), [1, 1, 1]); check.sample()
  })
  await noErrors(opened)
})
