// ENG-1 on the page: the runways in use. The rule is tried in ENG-1.test.ts; this is what a person reads.
import assert from 'node:assert/strict'
import type { FlightsReply, Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, controlledSource, testPack } from '../harness/index.ts'
import {
  KT, MINUTE, SECOND, START, act, advance, batchOf, get, hex, noErrors, openViewer, post, settled, skip,
} from '../fixtures/frame-page.ts'
import { NM, placeIn } from './support/engine-tracks.ts'

const runways = async (page: Page): Promise<string | undefined> => {
  const el = page.locator('#rwyUse')
  return await el.isVisible() ? (await el.innerText()).replace(/\s+/g, ' ').trim() : undefined
}

acceptance('ENG-1', 'the page names the runways in use, within the limits of the rule', { browser: true, step: 5, samples: 10, timeoutMs: 170_000 }, async (check) => {
  const pack = testPack('kmsp'), place = placeIn(pack)
  // Straight in along the centreline at a steady height, from one time to another. Seconds after START.
  const FINALS = [
    { runway: '12R', fromS: 5, toS: 55, nm: 15, heightFt: 3000 },     // never nearer than 12.6 nm: too far
    { runway: '4', fromS: 5, toS: 55, nm: 9, heightFt: 4700 },        // too high
    { runway: '30L', fromS: 25, toS: 75, nm: 11.5, heightFt: 3000 },
    { runway: '22', fromS: 65, toS: 135, nm: 9, heightFt: 4300 },     // just low enough
  ].map((final, i) => ({ ...final, id: hex(i + 1), callsign: `FINAL${i + 1}`, end: pack.runwayEnds.find(({ name }) => name === final.runway || name === `0${final.runway}`)! }))
  const lastHeard = new Map<string, Ms>()
  const rows = (now: Ms): PositionReport[] => FINALS.flatMap(({ runway, end, id, callsign, fromS, toS, nm, heightFt }) => {
    const at = now - 500, s = (at - START) / 1000
    if (s < fromS || s > toS) return []
    lastHeard.set(runway, at)
    const { lat, lon } = place.onRunway(end.name, -nm * NM + 170 * KT * (s - fromS))
    return [{ aircraftId: id, callsign, typeCode: 'B738', category: 'A3', observedAt: at, lat, lon, ground: 'air', method: 'adsb',
      altBaroFt: place.altFt(heightFt), baroRateFpm: -700, groundSpeedKt: 170, trackDeg: end.trueBearingDeg }]
  })
  const feed = controlledSource((now) => batchOf(now, rows(now)), { idleIntervalMs: 2000 })
  const opened = await openViewer(check, { sources: [feed.source], settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page } = opened
  const until = async (s: number): Promise<void> => {
    const { serverNow } = await get<FlightsReply>(opened.server, '/api/v1/flights'), left = START + s * SECOND - serverNow
    assert.ok(left > 0, `the test is ${-left} ms late`)
    await skip(page, left, left > 2 * MINUTE ? { frameMs: 1000 } : {})
  }
  const says = async (want: string | undefined, what: string): Promise<void> => { assert.equal(await runways(page), want, what); check.sample() }
  await check.row('P-B09', async () => {
    await until(3)
    await says(undefined, 'nobody is there')
    await until(24)
    await says(undefined, 'one beyond 12 nm and one above 4,500 ft are no evidence')
    await until(45)
    await says('Landing 30L', 'one within 12 nm and below 4,500 ft')
    await until(62)
    await says('Landing 30L', 'the far one and the high one have come to their nearest')
    await until(90)
    await says('Landing 22/30L', 'two, in the order of their numbers')
    await until(200)
    assert.deepEqual((await get<FlightsReply>(opened.server, '/api/v1/flights')).flights, [], 'all have gone')
    await says('Landing 22/30L', 'the aircraft have gone, the runways have not')
    // 20 minutes after the last evidence, each for itself.
    const after = (runway: string, minutes: number) => (lastHeard.get(runway)! - START) / 1000 + minutes * 60
    await until(after('30L', 19.7))
    await says('Landing 22/30L', 'just under 20 min')
    await until(after('30L', 20.3))
    await says('Landing 22', 'just over 20 min for the first')
    await until(after('22', 19.7))
    await says('Landing 22', 'just under 20 min for the second')
    await until(after('22', 20.3))
    await says(undefined, 'and none is left')
  })
  await noErrors(opened)
})

acceptance('ENG-1', 'the runways of a simulated rush, and none left of it in other traffic', { browser: true, step: 5, samples: 3 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'rush', settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page } = opened
  await check.row('P-B09', async () => {
    await advance(page, 20_000, { frameMs: 100 })
    assert.equal(await runways(page), 'Landing 30L/30R'); check.sample()
    await post(page, '/api/v1/dev/scenario', { scenario: 'empty' })
    await advance(page, 5_000, { frameMs: 100 })
    await settled(page)
    await act('see it go', page.locator('#rwyUse').waitFor({ state: 'hidden', timeout: 3000 }))
    assert.equal(await runways(page), undefined, 'nothing is left of the rush'); check.sample()
    await post(page, '/api/v1/dev/scenario', { scenario: 'arrival' })
    await advance(page, 20_000, { frameMs: 100 })
    assert.equal(await runways(page), 'Landing 30L', 'one arrival'); check.sample()
  })
  await noErrors(opened)
})
