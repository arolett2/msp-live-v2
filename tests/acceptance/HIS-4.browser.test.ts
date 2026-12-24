// HIS-4 on the page: the recording has a gap where the runway was, so a clip shows what there is and claims no movement.
import assert from 'node:assert/strict'
import type { AircraftId, Movement } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import { MIN, SEC, START } from '../fixtures/resolving.ts'
import { attribute, click, near, on, openGroup, openViewer, recording, shown, text, until } from '../fixtures/page.ts'
import { flightRows, live, openSearch, playClip, playhead, replaying } from '../fixtures/replaying.ts'

const CLIMBS: AircraftId = 'icao:c00101', COMES: AircraftId = 'icao:c00102', LANDS: AircraftId = 'icao:c00103'
const [CLIMB, COME, LANDED] = [START - 60 * MIN, START - 100 * MIN, START - 30 * MIN]

acceptance('HIS-4', 'a gap over the runway gives a partial clip, never a movement', { browser: true, samples: 18, timeoutMs: 160_000 }, async (check) => {
  const it = recording(START - 150 * MIN, START - 10 * MIN, [{ aircraftId: CLIMBS, direction: 'departure', t: CLIMB, callsign: 'SKW5511' }, { aircraftId: COMES, direction: 'arrival', t: COME, callsign: 'SWA612' }, { aircraftId: LANDS, direction: 'arrival', t: LANDED, callsign: 'DAL101' }])
  // 90 s before the climb is first heard, and 75 s after the approach is last heard, there is nothing.
  it.frames = it.frames.map((frame) => ({ ...frame, aircraft: frame.aircraft.filter(({ aircraftId }) => !(aircraftId === CLIMBS && frame.t < CLIMB) && !(aircraftId === COMES && frame.t > COME)) }))
  const partial = (id: AircraftId, gapMs: number, more: Partial<Movement>): Movement => {
    const { runway: _none, ...movement } = it.movements.find(({ aircraftId }) => aircraftId === id)!
    return { ...movement, id: `${movement.id}.partial`, partial: true, gapMs, ...more }
  }
  const climb = partial(CLIMBS, 90 * SEC, { since: CLIMB, notBefore: CLIMB - 90 * SEC }), come = partial(COMES, 75 * SEC, { end: COME }), landing = it.movements[2]!
  const { page } = await openViewer(check, { sources: [live().source], history: { frames: it.frames, movements: [climb, come, landing] } })
  await check.row('P-G13', async () => {
    await openSearch(page)
    const seen = await flightRows(page)
    assert.deepEqual(seen.map(({ id, partial, direction }) => [id, partial, direction]), [[landing.id, false, 'arrival'], [climb.id, true, 'departure'], [come.id, true, 'arrival']])
    assert.deepEqual(seen.map(({ text }) => /Gap · \d+ s/.exec(text)?.[0]), [undefined, 'Gap · 90 s', 'Gap · 75 s']); check.sample(3)
    assert.ok(seen.slice(1).every(({ text }) => !/\b30L\b/.test(text)), 'no runway is claimed'); check.sample()
    for (const [movement, seconds, start] of [[climb, 90, climb.since], [come, 75, COME - 90 * SEC]] as const) {
      const clip = await playClip(page, movement.id)
      near(clip.at, start, 4 * SEC, 'where it opens')
      assert.deepEqual([clip.from >= movement.since, clip.to], [true, movement.end])
      await until(page, 'its note', () => text(page, '#clipNote'), `Recording gap of ${seconds} s. Movement unconfirmed.`)
      assert.deepEqual([await shown(page, '#clipCam'), await shown(page, '#clipLink')], [false, true], 'no camera can show what was not recorded')
      assert.ok(!/\b30L\b|landed|touchdown|lifted/i.test(`${await text(page, '#clipName')} ${await text(page, '#clipDetail')}`)); check.sample(4)
    }
    // An aircraft with a real movement: no such note, and a camera.
    await playClip(page, landing.id)
    await until(page, 'a whole one', async () => [(await text(page, '#clipNote')) ?? '', await shown(page, '#clipCam')], ['', true]); check.sample()
    // Not counted: not in the totals, not in a bar.
    await click(page, '#tlLive')
    await until(page, 'live', () => shown(page, '#timeline'), false)
    await openGroup(page, 'demos')
    await click(page, '#btnReplay')
    await replaying(page, 'everything')
    assert.deepEqual([await attribute(page, '#tlHist', 'data-arrivals'), await attribute(page, '#tlHist', 'data-departures')], ['1', '0'])
    const bars = JSON.parse((await attribute(page, '#tlHist', 'data-buckets')) ?? '[]') as number[][]
    assert.deepEqual(bars.filter(([, a = 0, d = 0]) => a + d > 0).map(([t, a, d]) => [t, a, d]), [[Math.floor(LANDED / (10 * MIN)) * 10 * MIN, 1, 0]]); check.sample(3)
    assert.ok(await playhead(page) > START - 41 * MIN); assert.deepEqual(await on(page, (t) => t.counters().errors), []); check.sample()
  })
})
