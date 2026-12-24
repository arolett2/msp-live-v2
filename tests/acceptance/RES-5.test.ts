import assert from 'node:assert/strict'
import { resolveFlight, routeShown } from '@msp-live/engine'
import type { RouteClaim, RouteEvidence } from '@msp-live/engine'
import { routeWords } from '@msp-live/model'
import type { AcceptedPosition, Flight, RecordedStatus, RouteFact, RouteInfo, RunwayFact } from '@msp-live/model'
import { acceptance, createTestApp, routeSource, testPack } from '../harness/index.ts'
import { LISTING, MIN, NM, SEC, START, accepted, engineSays, feed, finalReport, landingEnd, listed, listingClaim, move, named, onCentreline, question, seen } from '../fixtures/resolving.ts'

const MSP = { iata: 'MSP', icao: 'KMSP' }
const route = (from: string, to: string): RouteInfo => ({ callsign: 'DAL100', airline: 'Sample Air', origin: { iata: from, icao: `K${from}`, city: `City of ${from}` }, destination: { iata: to, icao: `K${to}`, city: `City of ${to}` } })
const unrelated = route('ORD', 'DEN'), toHere = route('ORD', 'MSP'), fromHere = route('MSP', 'DEN')
const final: RouteEvidence = { role: 'arriving', onGround: false, liftedOffHere: false, aligned: true, toThresholdNm: 4, heightFt: 1300, verticalRateFpm: -750 }
const climb: RouteEvidence = { role: 'departing', onGround: false, liftedOffHere: true, aligned: false, heightFt: 2500, verticalRateFpm: 2500 }
const without = <K extends keyof RouteEvidence>(from: RouteEvidence, key: K): RouteEvidence => { const { [key]: _, ...rest } = from; return rest as RouteEvidence }

acceptance('RES-5', 'the database route is overruled only by a plain landing here or a lift-off from here', { samples: 36 }, (check) => {
  const cases: [string, RouteInfo, RouteEvidence, RouteFact['shows']][] = [
    // The cases of the old scripts/route-label.offline.mjs.
    ['unrelated, on a 4 nm final', unrelated, final, 'to-here'],
    ['unrelated, landed and rolling out', unrelated, { ...final, role: 'ground', onGround: true, landedRunway: '30L' }, 'to-here'],
    ['unrelated, lifted off here', unrelated, climb, 'from-here'],
    ['right, on final', toHere, final, 'route'],
    ['right, lifted off', fromHere, climb, 'route'],
    ['reversed: the outbound leg shown for the aircraft on final', fromHere, final, 'to-here'],
    ['reversed: the inbound leg shown for the aircraft that just left', toHere, climb, 'from-here'],
    ['merely arriving, 22 nm out at 13,000 ft', unrelated, { ...final, toThresholdNm: 22, heightFt: 13_000, verticalRateFpm: -1500 }, 'route'],
    ['arriving and low, but not lined up', unrelated, { ...final, aligned: false }, 'route'],
    ['lined up and low, but passing', unrelated, { ...final, role: 'passing' }, 'route'],
    ['lined up, but climbing', unrelated, { ...final, verticalRateFpm: 1800 }, 'route'],
    ['lined up, but 6,000 ft up', unrelated, { ...final, heightFt: 6000 }, 'route'],
    ['lined up, 11 nm out', unrelated, { ...final, toThresholdNm: 11 }, 'route'],
    ['departing, lift-off not seen', unrelated, { ...climb, liftedOffHere: false }, 'route'],
    ['lifted off here, but passing now', unrelated, { ...climb, role: 'passing' }, 'route'],
    ['landed earlier, now departing again', unrelated, { ...climb, landedRunway: '12R' }, 'from-here'],
    ['landed earlier, flying again, not departing', unrelated, { ...climb, role: 'passing', landedRunway: '12R' }, 'route'],
    ['at the gate, landing not seen', unrelated, { role: 'ground', onGround: true, liftedOffHere: false, aligned: false, verticalRateFpm: 0 }, 'route'],
    ['the airport named by its ICAO code only', { callsign: 'X', origin: { icao: 'KORD' }, destination: { icao: 'KMSP' } }, final, 'route'],
    ['by its IATA code only', { callsign: 'X', origin: { iata: 'ORD' }, destination: { iata: 'MSP' } }, final, 'route'],
    // Each limit of P-B18 from both sides: 10 nm to 0.5 nm past the threshold, under 4,000 ft, at most 100 fpm up.
    ['9.99 nm', unrelated, { ...final, toThresholdNm: 9.99 }, 'to-here'],
    ['10.01 nm', unrelated, { ...final, toThresholdNm: 10.01 }, 'route'],
    ['0.49 nm past', unrelated, { ...final, toThresholdNm: -0.49 }, 'to-here'],
    ['0.51 nm past', unrelated, { ...final, toThresholdNm: -0.51 }, 'route'],
    ['3,990 ft', unrelated, { ...final, heightFt: 3990 }, 'to-here'],
    ['4,010 ft', unrelated, { ...final, heightFt: 4010 }, 'route'],
    ['climbing 95 fpm', unrelated, { ...final, verticalRateFpm: 95 }, 'to-here'],
    ['climbing 105 fpm', unrelated, { ...final, verticalRateFpm: 105 }, 'route'],
    // What is not known proves nothing.
    ['distance not known', unrelated, without(final, 'toThresholdNm'), 'route'],
    ['height not known', unrelated, without(final, 'heightFt'), 'route'],
    ['departing on the ground', unrelated, { ...climb, onGround: true }, 'route'],
    ['a route with no places, on final', { callsign: 'X' }, final, 'to-here'],
  ]
  for (const [name, info, evidence, expected] of cases) { assert.equal(routeShown(info, evidence, MSP), expected, name); check.sample() }
  // The rule is about the pack's airport, not about MSP.
  const elsewhere = { iata: 'TST', icao: 'XTST' }
  assert.equal(routeShown(toHere, final, elsewhere), 'to-here')
  assert.equal(routeShown(route('ORD', 'TST'), final, elsewhere), 'route')
  // A field without an IATA code: a place without one is not a match.
  assert.equal(routeShown({ callsign: 'X', destination: { city: 'Nowhere' } }, final, { icao: 'XTST' }), 'to-here')
  assert.equal(routeShown({ callsign: 'X', destination: { icao: 'XTST' } }, final, { icao: 'XTST' }), 'route')
  check.sample(4)
})

const NOW = START, DATABASE = 'sample-routes'
const db = (info: RouteInfo): RouteClaim => ({ state: 'found', source: DATABASE, asOf: NOW - MIN, route: info })
const pack = () => testPack('kmsp')
const lined = (name: string, relation: RunwayFact['relation']): Pick<RecordedStatus, 'runway'> => ({ runway: { state: 'known', ...seen<RunwayFact>({ name, relation }, NOW, relation === 'likely' ? 'inferred' : 'observed') } })
interface Case { status: RecordedStatus; position: AcceptedPosition }
// On the extended centreline of the default runway.
const approach = (beforeNm: number, heightFt: number, options: { asideM?: number; rate?: number; relation?: RunwayFact['relation']; role?: 'arriving' | 'passing' } = {}): Case => {
  const end = landingEnd(pack())
  return {
    status: engineSays(options.role ?? 'arriving', 'descending', NOW, lined(end.name, options.relation ?? 'aligned')),
    position: accepted(NOW, onCentreline(end, beforeNm * NM, options.asideM ?? 0), { altBaroFt: pack().elevationMslFt + heightFt, verticalRateFpm: options.rate ?? -750, groundSpeedKt: 140, trackDeg: end.trueBearingDeg }),
  }
}
const resolve = (what: Case, claim: RouteClaim, more: Parameters<typeof question>[2] = {}): Flight => resolveFlight(question(pack(), NOW, { ...what, route: claim, ...more }))
const shown = (flight: Flight): RouteFact['shows'] | undefined => flight.route.state === 'known' ? flight.route.value.shows : undefined

acceptance('RES-5', 'the same rule for a flight: its own position, height, runway and lift-off are the evidence', { samples: 21 }, (check) => {
  const end = landingEnd(pack()).name
  const cases: [string, Case, RouteFact['shows']][] = [
    ['4 nm final', approach(4, 1300), 'to-here'],
    ['9.8 nm final', approach(9.8, 3100), 'to-here'],
    ['10.2 nm final', approach(10.2, 3300), 'route'],
    ['3,900 ft', approach(8, 3900), 'to-here'],
    ['4,100 ft', approach(8, 4100), 'route'],
    ['climbing', approach(4, 1300, { rate: 600 }), 'route'],
    ['a runway only guessed at', approach(4, 1300, { relation: 'likely', asideM: 2500 }), 'route'],
    ['a runway only guessed at, though it is lined up', approach(4, 1300, { relation: 'likely' }), 'route'],
    ['lined up before, 1.5 km off the centreline now', approach(4, 1300, { asideM: 1500 }), 'route'],
    ['passing', approach(4, 1300, { role: 'passing' }), 'route'],
    // Over the runway in the flare it is still landing (old flightview.js:35-37): to 0.5 nm past, under 300 ft.
    ['0.2 nm past the threshold at 30 ft', approach(-0.2, 30), 'to-here'],
    ['0.7 nm past the threshold at 30 ft', approach(-0.7, 30), 'route'],
    ['landed', { status: engineSays('ground', 'on-runway', NOW, { landedHere: true, ...lined(end, 'landed') }), position: accepted(NOW, onCentreline(landingEnd(pack()), -0.4 * NM), { ground: 'ground', groundSpeedKt: 90 }) }, 'to-here'],
    ['parked, landing not seen', { status: engineSays('ground', 'stopped', NOW), position: accepted(NOW, move(pack().center, 70, 600), { ground: 'ground', groundSpeedKt: 0 }) }, 'route'],
    ['lifted off here', { status: engineSays('departing', 'climbing', NOW, { liftedOffHere: true }), position: accepted(NOW, move(pack().center, 0, 4 * NM), { altBaroFt: 4000, verticalRateFpm: 2500 }) }, 'from-here'],
    ['departing, lift-off not seen', { status: engineSays('departing', 'climbing', NOW), position: accepted(NOW, move(pack().center, 0, 4 * NM), { altBaroFt: 4000, verticalRateFpm: 2500 }) }, 'route'],
  ]
  for (const [name, what, expected] of cases) {
    const flight = resolve(what, db(unrelated))
    assert.equal(shown(flight), expected, name)
    assert.ok(flight.route.state === 'known')
    const overruled = expected !== 'route'
    assert.equal(flight.route.value.note, overruled ? 'overruled' : what.status.role.value === 'passing' ? 'overflight' : 'likely-outdated', name)
    // What the aircraft does is an inference about its route; the database's word is a report.
    assert.equal(flight.route.basis, overruled ? 'inferred' : 'reported', name)
    if (!overruled) assert.equal(flight.route.source, DATABASE, name)
    assert.deepEqual(flight.conflicts.map((c) => c.code), overruled ? ['route-disproved'] : [], name)
    check.sample()
  }
  // Reversed and right.
  assert.equal(shown(resolve(approach(4, 1300), db(fromHere))), 'to-here')
  const right = resolve(approach(4, 1300), db(toHere))
  assert.ok(right.route.state === 'known')
  assert.deepEqual([right.route.value.shows, right.route.value.note, right.route.value.origin?.iata, right.route.value.destination?.iata, right.route.value.airline], ['route', 'best-effort', 'ORD', 'MSP', 'Sample Air'])
  assert.deepEqual([right.route.asOf, right.conflicts], [NOW - MIN, []])
  check.sample(2)
  // The listing outranks both the database and the flight path.
  const both = resolve(approach(4, 1300), db(unrelated), { schedule: listingClaim([listed({ direction: 'arrival', flightNumber: 100, scheduledAt: NOW, place: { iata: 'BOS' } })], NOW - MIN) })
  assert.ok(both.route.state === 'known')
  assert.deepEqual([both.route.source, both.route.value.shows, both.route.value.origin?.iata, both.route.value.destination?.iata, both.route.value.note], [LISTING, 'route', 'BOS', 'MSP', 'scheduled'])
  assert.deepEqual(both.conflicts, [])
  check.sample()
  // No answer from the database: nothing is made up from the flight path, and the reason is given.
  for (const [claim, reason] of [[{ state: 'not-found', source: DATABASE, asOf: NOW }, 'not-found'], [{ state: 'pending' }, 'pending'], [{ state: 'source-down' }, 'source-down'], [{ state: 'source-off' }, 'source-off']] as [RouteClaim, string][]) {
    const none = resolve(approach(4, 1300), claim)
    assert.equal(none.route.state === 'unknown' && none.route.reason, reason)
    check.sample()
  }
  const unnamed = resolve(approach(4, 1300), { state: 'pending' }, { identity: named(undefined, NOW) })
  assert.equal(unnamed.route.state === 'unknown' && unnamed.route.reason, 'no-callsign')
  check.sample()
})

acceptance('RES-5', 'the words of the route line', { samples: 8 }, (check) => {
  // Old flight.js:104-114.
  const words = (flight: Flight) => routeWords(flight, pack())
  assert.equal(words(resolve(approach(4, 1300), db(unrelated))).text, 'to MSP')
  assert.equal(words(resolve({ status: engineSays('departing', 'climbing', NOW, { liftedOffHere: true }), position: accepted(NOW, move(pack().center, 0, 4 * NM), { altBaroFt: 4000 }) }, db(unrelated))).text, 'from MSP')
  assert.equal(words(resolve(approach(4, 1300), db(toHere))).text, 'ORD → MSP')
  assert.equal(words(resolve(approach(20, 9000, { role: 'passing' }), db(unrelated))).text, 'ORD → DEN')
  assert.deepEqual(words(resolve(approach(4, 1300), { state: 'pending' })), { text: '', detail: 'Looking up route…' })
  assert.deepEqual(words(resolve(approach(4, 1300), { state: 'not-found', source: DATABASE, asOf: NOW })), { text: '', detail: 'Route not available' })
  assert.deepEqual(words(resolve(approach(4, 1300), { state: 'pending' }, { identity: named(undefined, NOW) })), { text: '', detail: 'No callsign, so no route' })
  assert.deepEqual(words(resolve(approach(4, 1300), { state: 'pending' }, { mode: 'simulated' })), { text: '', detail: 'Simulated flight: no route' })
  check.sample(8)
})

// Lookups are answered only for a flight someone selected, which needs the API of step 4.
acceptance('RES-5', 'a selected aircraft on final: its unrelated database route gives way, and stays away after landing', { samples: 2, step: 4 }, async (check) => {
  const at = pack(), touchdown = START + 100 * SEC
  const app = await createTestApp({ pack: 'kmsp', sources: [
    feed((now) => {
      const end = landingEnd(at), rolled = (now - touchdown) / SEC
      return [rolled < 0 ? finalReport('icao:a00100', now, touchdown - now, at, { callsign: 'DAL100' })
        : { aircraftId: 'icao:a00100', observedAt: now, callsign: 'DAL100', ...onCentreline(end, -(60 * rolled - 0.6 * rolled * rolled)), ground: 'ground', groundSpeedKt: Math.round(117 - 2.3 * rolled), trackDeg: end.trueBearingDeg, method: 'adsb', category: 'A3' }]
    }).source,
    routeSource({ DAL100: unrelated }, { id: DATABASE }).source,
  ] })
  check.after(() => app.close())
  await app.get('/api/v1/flights/icao:a00100')
  await app.advance(20 * SEC)
  assert.equal(shown(app.flights()[0]!), 'to-here')
  check.sample()
  await app.advance(100 * SEC)
  const flight = app.flights()[0]!
  assert.deepEqual([flight.role.value, shown(flight)], ['ground', 'to-here'])
  check.sample()
})
