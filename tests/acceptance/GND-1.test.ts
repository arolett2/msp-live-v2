// GND-1, the rules of the ground map alone: who is on it, trails, the nearest feature, the words for a state. The numbers
// are the old app's (js/ground-data.mjs, js/ground.js:105-116). The page itself is in GND-1.browser.test.ts.
import assert from 'node:assert/strict'
import { addToTrails, groundFeed, groundStateWords, nearestFeature } from '@msp-live/viewer'
import type { GroundAircraft, GroundTrails } from '@msp-live/viewer'
import type { AircraftId, AirportPack, Flight } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import { SPOTS, metresAt, pictureOf, placeAt, surfaceFlight } from '../fixtures/ground.ts'
import type { SurfaceFlight } from '../fixtures/ground.ts'
import { kmsp } from '../fixtures/page.ts'
import { SEC, START } from '../fixtures/resolving.ts'

const NOW = START, pack = kmsp()
const shown = (flights: Flight[]): Map<AircraftId, GroundAircraft> => {
  const feed = groundFeed(pictureOf(NOW, flights), pack, NOW, NOW)
  assert.ok(feed.ok, 'live, fresh data is accepted')
  return new Map(feed.aircraft.map((a) => [a.aircraftId, a]))
}

acceptance('GND-1', 'who is on the ground map: reported on the ground, inside the airport, no vehicle, not too old', { samples: 22 }, (check) => {
  const [west, south] = metresAt({ lon: pack.surfaceBounds.west, lat: pack.surfaceBounds.south }), [east, north] = metresAt({ lon: pack.surfaceBounds.east, lat: pack.surfaceBounds.north })
  const cases: [what: string, on: 'fresh' | 'stale' | 'absent', flight: SurfaceFlight][] = [
    ['parked', 'fresh', { groundSpeedKt: 0 }], ['no speed', 'fresh', {}], ['fast', 'fresh', { groundSpeedKt: 120 }],
    ['20 s old', 'fresh', { ageMs: 20 * SEC }], ['just over 20 s', 'stale', { ageMs: 20 * SEC + 1 }], ['60 s old', 'stale', { ageMs: 60 * SEC }], ['just over 60 s', 'absent', { ageMs: 60 * SEC + 1 }],
    ['flying', 'absent', { ground: 'air', groundSpeedKt: 40 }], ['nobody knows whether it flies', 'absent', { ground: 'unknown', groundSpeedKt: 0 }],
    ['a vehicle', 'absent', { vehicle: true, groundSpeedKt: 12 }],
    ['10 m inside the west edge', 'fresh', { xM: west + 10 }], ['10 m outside it', 'absent', { xM: west - 10 }], ['10 m inside the east edge', 'fresh', { xM: east - 10 }], ['10 m outside it', 'absent', { xM: east + 10 }],
    ['10 m inside the north edge', 'fresh', { yM: north + 10 }], ['10 m outside it', 'absent', { yM: north - 10 }], ['10 m inside the south edge', 'fresh', { yM: south - 10 }], ['10 m outside it', 'absent', { yM: south + 10 }],
  ]
  // All at once, so that one cannot decide for another.
  const seen = shown(cases.map(([, , flight], i) => surfaceFlight(`icao:a001${String(i).padStart(2, '0')}`, NOW, flight)))
  for (const [i, [what, want]] of cases.entries()) {
    const it = seen.get(`icao:a001${String(i).padStart(2, '0')}`)
    assert.equal(it === undefined ? 'absent' : it.stale ? 'stale' : 'fresh', want, what); check.sample()
  }
  // Metres from the centre: east is right, south is down.
  for (const [xM, yM] of [[1000, 0], [0, 1000], [-1500, -900]] as const) {
    const it = shown([surfaceFlight('icao:a00200', NOW, { xM, yM })]).get('icao:a00200')!
    assert.ok(Math.abs(it.xM - xM) <= 2 && Math.abs(it.yM - yM) <= 2, `${xM}, ${yM} became ${it.xM}, ${it.yM}`); check.sample()
  }
  const names = shown([surfaceFlight('icao:a00301', NOW, { callsign: 'DAL1', registration: 'N1DL' }), surfaceFlight('icao:a00302', NOW, { registration: 'N2DL' }), surfaceFlight('icao:a0030f', NOW)])
  assert.deepEqual(['icao:a00301', 'icao:a00302', 'icao:a0030f'].map((id) => names.get(id as AircraftId)?.label), ['DAL1', 'N2DL', 'A0030F'], 'callsign, else registration, else its address'); check.sample()
})

acceptance('GND-1', 'a trail has up to 100 points and starts again after 20 s or with a new callsign', { samples: 9 }, (check) => {
  const id: AircraftId = 'icao:a00101', trails: GroundTrails = new Map()
  const report = (seconds: number, xM: number, callsign?: string): number => {
    const flight = surfaceFlight(id, START + seconds * SEC, { xM, ...(callsign === undefined ? {} : { callsign }) })
    addToTrails(trails, [{ aircraftId: id, flight, label: callsign ?? 'A00101', xM, yM: 0, stale: false }])
    return trails.get(id)?.points.length ?? 0
  }
  assert.deepEqual([report(0, 0, 'DAL1'), report(2, 20, 'DAL1')], [1, 2]); check.sample()
  assert.equal(report(2, 20, 'DAL1'), 2, 'the same report again adds nothing'); check.sample()
  assert.deepEqual(trails.get(id)!.points.map(({ t, xM, yM }) => [t - START, xM, yM]), [[0, 0, 0], [2 * SEC, 20, 0]], 'oldest first, each at its own time'); check.sample()
  assert.equal(report(22, 220, 'DAL1'), 3, 'exactly 20 s later it goes on'); check.sample()
  assert.equal(report(42.001, 430, 'DAL1'), 1, 'just over 20 s: a new trail'); check.sample()
  assert.equal(trails.get(id)!.points[0]!.xM, 430); check.sample()
  report(44, 450, 'DAL1')
  assert.equal(report(46, 470, 'DAL2'), 1, 'a new callsign: a new trail'); check.sample()
  // Another aircraft's trail is its own.
  addToTrails(trails, [{ aircraftId: 'icao:a00102', flight: surfaceFlight('icao:a00102', START + 46 * SEC), label: 'A00102', xM: 5, yM: 5, stale: false }])
  assert.deepEqual([trails.get(id)?.points.length, trails.get('icao:a00102')?.points.length], [1, 1]); check.sample()
  const counts = Array.from({ length: 130 }, (_, i) => report(48 + 2 * i, 490 + i, 'DAL2'))
  assert.deepEqual([counts[97], counts[98], counts[99], counts[129]], [99, 100, 100, 100])
  assert.deepEqual([trails.get(id)!.points[0]!.xM, trails.get(id)!.points.at(-1)!.xM], [520, 619], 'the oldest go, the newest stays'); check.sample()
})

acceptance('GND-1', 'the words for what it does, the first that applies', { samples: 11 }, (check) => {
  const words = (speedKt: number | undefined, stale = false): string =>
    groundStateWords({ aircraftId: 'icao:a00101', flight: surfaceFlight('icao:a00101', NOW, speedKt === undefined ? {} : { groundSpeedKt: speedKt }), label: 'X', xM: 0, yM: 0, stale })
  for (const [speed, want] of [[undefined, 'Speed unknown'], [0, 'Stopped'], [0.1, 'Moving slowly'], [2.9, 'Moving slowly'], [3, 'Taxiing'], [29.9, 'Taxiing'], [30, 'Moving on the ground'], [140, 'Moving on the ground']] as const) {
    assert.equal(words(speed), want, `${speed} kt`); check.sample()
  }
  for (const speed of [undefined, 0, 45]) { assert.equal(words(speed, true), 'Last known position', `old, ${speed} kt`); check.sample() }
})

acceptance('GND-1', 'the nearest gate, two gates, runway, taxiway, or the airfield', { samples: 20 }, (check) => {
  const at = (xM: number, yM: number): [number, number] => { const { lon, lat } = placeAt(xM, yM); return [lon, lat] }
  // An airport of straight lines near the centre: a runway along y = 200, a taxiway along x = 300, one without a name along
  // y = -100, gates in a row to the west.
  const plain: AirportPack = { ...pack, geometry: {
    runways: [{ ref: '9/27', widthM: 46, coords: [at(-200, 200), at(200, 200)] }], taxiways: [{ ref: 'A', coords: [at(300, -200), at(300, 0), at(300, 260)] }, { coords: [at(-200, -100), at(200, -100)] }],
    gates: [{ ref: 'C5', at: at(-400, 0) }, { ref: 'C7', at: at(-400, 130) }, { ref: 'D1', at: at(100, 260) }], terminals: [],
  } }
  for (const [xM, yM, want, why] of [
    [-326, 0, 'Gate C5', '74 m from a gate'], [-324, 0, 'Airfield', '76 m from it'],
    [-400, 60, 'Gate C5', 'the second gate is 10 m farther'], [-400, 60.6, 'Gate C5 or C7', 'less than 10 m farther'], [-400, 69.4, 'Gate C7 or C5', 'the nearer one first'], [-400, 70.5, 'Gate C7', 'and then alone'],
    [-150, 156.5, 'Runway 9/27', '43.5 m from the runway'], [-150, 154.5, 'Airfield', '45.5 m from it'], [-243.5, 200, 'Runway 9/27', 'past its end'], [-246, 200, 'Airfield', 'a runway ends where it ends'],
    [100, 200, 'Gate D1', 'a gate at 60 m goes before a runway at 0 m'],
    [256.5, 0, 'Taxiway A', '43.5 m from a taxiway'], [254.5, -100, 'Airfield', '45.5 m from it'], [0, -100, 'Airfield', 'a taxiway without a name is not named'],
  ] as const) { assert.equal(nearestFeature(plain, xM, yM), want, why); check.sample() }
  assert.equal(nearestFeature({ ...plain, geometry: { ...plain.geometry, taxiways: [{ ref: 'B', coords: [at(-200, 230), at(200, 230)] }], gates: [] } }, 0, 210), 'Runway 9/27', 'the nearer of the two')
  assert.equal(nearestFeature({ ...plain, geometry: { ...plain.geometry, taxiways: [{ ref: 'B', coords: [at(-200, 230), at(200, 230)] }], gates: [] } }, 0, 220), 'Taxiway B'); check.sample()
  for (const { xM, yM, name } of Object.values(SPOTS)) { assert.equal(nearestFeature(pack, xM, yM), name, 'as the old app says at MSP'); check.sample() }
})
