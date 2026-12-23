// RES-5 on the page: the route line. Old js/flight.js:104-114, js/routelabel.js:13-21, js/flightview.js:24-39.
import assert from 'node:assert/strict'
import { resolveFlight } from '@msp-live/engine'
import type { RouteClaim } from '@msp-live/engine'
import type { AircraftId, Flight, Ms, PositionReport, RouteInfo } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, routeSource } from '../harness/index.ts'
import { detailsOf, eventually, fields, injected, kmsp, openViewer, select, skySources, text, until } from '../fixtures/page.ts'
import { MIN, NM, SEC, START, accepted, engineSays, finalReport, landingEnd, listed, listingClaim, move, named, onCentreline, question } from '../fixtures/resolving.ts'

const DATABASE = 'sample-routes'
const route = (from: string, to: string): RouteInfo => ({ callsign: 'X', airline: 'Sample Air', origin: { iata: from, icao: `K${from}`, city: `City of ${from}` }, destination: { iata: to, icao: `K${to}`, city: `City of ${to}` } })
const db = (from: string, to: string): RouteClaim => ({ state: 'found', source: DATABASE, asOf: START - MIN, route: route(from, to) })
const line = async (page: Page): Promise<string> => (await text(page, '#pRoute')) ?? ''

acceptance('RES-5', 'the page: the words of the route line', { samples: 10, step: 5, browser: true }, async (check) => {
  const climbs = { status: engineSays('departing', 'climbing', START), position: accepted(START, move(kmsp().center, 0, 9 * NM), { altBaroFt: 9000, verticalRateFpm: 2000 }) }
  const cases: [Parameters<typeof question>[2], RegExp, RegExp?][] = [
    [{ ...climbs, identity: named('DAL100', START), schedule: listingClaim([listed({ direction: 'departure', flightNumber: 100, scheduledAt: START - MIN, state: 'departed', place: { iata: 'ORD', city: 'Chicago' } })], START - MIN), route: db('SEA', 'BOS') },
      /^MSP → ORD\b.*DL 100.*to Chicago.*scheduled, MSP flight schedule$/, /SEA|BOS/],
    [{ ...climbs, route: db('MSP', 'DEN') }, /^MSP → DEN\b.*Sample Air.*City of MSP to City of DEN.*route database, best effort$/],
    [{ ...climbs, route: db('SEA', 'BOS') }, /^SEA → BOS\b.*route database does not show MSP, so this is likely out of date$/],
    [{ route: db('SEA', 'BOS') }, /^SEA → BOS\b.*overflight, route database$/, /out of date|best effort/],
    [{ route: { state: 'pending' } }, /^Looking up route…$/],
    [{ identity: named(undefined, START), route: { state: 'pending' } }, /^No callsign, so no route$/],
    [{ route: { state: 'not-found', source: DATABASE, asOf: START } }, /^Route not available$/],
    [{ route: { state: 'source-off' } }, /^Route not available$/],
    [{ route: { state: 'source-down' } }, /^Route not available · its source is not answering$/],
    // On the ground here without a landing seen: the database is not overruled.
    [{ status: engineSays('ground', 'stopped', START), position: accepted(START, move(kmsp().center, 70, 600), { ground: 'ground', groundSpeedKt: 0 }), route: db('SEA', 'MSP') }, /^SEA → MSP\b.*route database, best effort$/],
  ]
  const flights = cases.map(([more], i): Flight => resolveFlight(question(kmsp(), START, { identity: named(`TST${500 + i}`, START), ...more, aircraftId: `icao:a0050${i}` })))
  const { page } = await openViewer(check, { sources: skySources(() => [], () => []).sources }, injected(flights))
  await check.row('P-B17', async () => {
    for (const [i, [, words, never]] of cases.entries()) {
      const got = (await detailsOf(page, flights[i]!.aircraftId)).route ?? ''
      assert.match(got, words, `case ${i}`)
      if (never) assert.doesNotMatch(got, never, `case ${i}`)
      check.sample()
    }
  })
})

acceptance('RES-5', 'the page: "to MSP" and "from MSP" replace a route that the aircraft disproves, and only then', { samples: 9, step: 5, browser: true, timeoutMs: 170_000 }, async (check) => {
  const LANDS = 'icao:a00100', RIGHT = 'icao:a00101', LEAVES = 'icao:a00102', pack = kmsp(), end = landingEnd(pack)
  // LANDS is 11.6 nm out when the page opens and crosses 10 nm 38 s later. RIGHT follows 2 nm behind with the right route.
  const touchdown = START + 278 * SEC, lifts = START + 60 * SEC
  const landing = (aircraftId: AircraftId, callsign: string, at: Ms) => (now: Ms): PositionReport => {
    const rolled = (now - at) / SEC
    return rolled < 0 ? finalReport(aircraftId, now, at - now, pack, { callsign }) : { aircraftId, observedAt: now, callsign, ...onCentreline(end, -(60 * Math.min(rolled, 40) - 0.6 * Math.min(rolled, 40) ** 2)), ground: 'ground', groundSpeedKt: Math.max(20, Math.round(117 - 2.3 * rolled)), trackDeg: end.trueBearingDeg, method: 'adsb', category: 'A3' }
  }
  // From the parallel runway: waiting on it, then 30 s of roll, then up.
  const other = pack.runwayEnds.find(({ name }) => name === '30R')!
  const leaving = (now: Ms): PositionReport => {
    const s = (now - lifts) / SEC, along = s < -30 ? 0 : s < 0 ? 1.25 * (s + 30) ** 2 : 1125 + 80 * s
    return { aircraftId: LEAVES, observedAt: now, callsign: 'DAL102', ...onCentreline(other, -(150 + along)), ground: s < 0 ? 'ground' : 'air', altBaroFt: pack.elevationMslFt + Math.round(Math.max(0, s) * 40), baroRateFpm: s < 0 ? 0 : 2400,
      groundSpeedKt: s < -30 ? 0 : Math.round(Math.min(155, 4.86 * (s + 30))), trackDeg: other.trueBearingDeg, method: 'adsb', category: 'A3' }
  }
  const { sources } = skySources((now) => [landing(LANDS, 'DAL100', touchdown)(now), landing(RIGHT, 'DAL101', touchdown + 48 * SEC)(now), leaving(now)], () => [])
  const routes = routeSource({ DAL100: route('ORD', 'DEN'), DAL101: route('BOS', 'MSP'), DAL102: route('SEA', 'BOS') }, { id: DATABASE })
  const { page } = await openViewer(check, { sources: [...sources, routes.source] })
  await check.row('P-B18', async () => {
    // Nobody asks for a route until someone selects the aircraft.
    assert.deepEqual(routes.asked, [])
    await select(page, LANDS)
    await eventually(page, 'over 10 nm out the database is shown', () => line(page), (words) => words.startsWith('ORD → DEN'), 6000)
    assert.deepEqual(routes.asked, ['DAL100'])
    check.sample(2)
    await eventually(page, 'on final it is not', () => line(page), (words) => words.startsWith('to MSP'), 60 * SEC)
    const distance = Number.parseFloat((await fields(page))['distance'] ?? '')
    assert.ok(distance > 8 && distance < 13.5, `about 10 nm from the threshold: ${distance}`)
    assert.match(await line(page), /landing at MSP \(observed\); the route database's ORD → DEN is out of date/)
    check.sample(2)
    // Not lifted off while this went on? It is up now.
    await select(page, LEAVES)
    await eventually(page, 'lifted off here', () => line(page), (words) => words.startsWith('from MSP'), 60 * SEC)
    assert.match(await line(page), /took off from MSP \(observed\); the route database's SEA → BOS is out of date/)
    check.sample()
    await select(page, RIGHT)
    await eventually(page, 'a route that fits stays', () => line(page), (words) => words.startsWith('BOS → MSP'), 6000)
    check.sample()
    // After the landing it stays overruled.
    await select(page, LANDS)
    await until(page, 'landed', async () => (await fields(page))['altitude'], 'ground', 300 * SEC)
    await eventually(page, 'still to MSP', () => line(page), (words) => words.startsWith('to MSP') && /landed at MSP \(observed\)/.test(words), 5000)
    check.sample(2)
    assert.deepEqual([...routes.asked].sort(), ['DAL100', 'DAL101', 'DAL102'], 'each asked once')
    check.sample()
  })
})
