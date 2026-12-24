import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, Flight } from '@msp-live/model'
import { createField, latLon } from '@msp-live/model'
import { isFarAway, nextCloseUp, viewsOf } from '@msp-live/viewer'
import { testPack } from '../../../tests/harness/index.ts'

const PACK = testPack('kmsp'), VIEWS = viewsOf(PACK), named = (name: string) => VIEWS.find((view) => view.name === name)

test('the pack\'s views, Close-up, then every runway end in order', () => {
  assert.deepEqual(VIEWS.map(({ name }) => name), [...PACK.views.map(({ name }) => name), 'Close-up', ...PACK.runwayEnds.map(({ name }) => `Rwy ${name}`).sort()])
  const { name, trueBearingDeg, threshold } = PACK.runwayEnds[0]!, view = named(`Rwy ${name}`)
  assert.ok(view?.kind === 'final')
  assert.deepEqual([view.heightM, view.pitchDeg, view.headingDeg], [150, -9, trueBearingDeg])
  const { nmBetween, bearingDeg } = createField(PACK.center)
  assert.ok(Math.abs(nmBetween(latLon(view.from), latLon(threshold)) * 1852 - 950) < 3)
  assert.ok(Math.abs(bearingDeg(latLon(view.from), latLon(threshold)) - trueBearingDeg) < 0.1)
})

test('Close-up: the moving first, vehicles last, within 3 nm, and round again', () => {
  const flight = (id: string, groundSpeedKt: number | undefined, more: object = {}, lat = PACK.center.lat): Flight =>
    ({ aircraftId: id, kind: 'jet', position: { lat, lon: PACK.center.lon, ground: 'ground', groundSpeedKt }, ...more }) as unknown as Flight
  const flights = [
    flight('parked', undefined), flight('van', 30, { kind: 'vehicle' }), flight('taxi', 12), flight('roll', 90), flight('far', 50, {}, PACK.center.lat + 0.06),
    { ...flight('above', 140), position: { ...flight('', 140).position, ground: 'air' } } as Flight,
  ]
  const order: (AircraftId | undefined)[] = []
  for (let i = 0; i < 5; i++) order.push(nextCloseUp(flights, PACK, order.at(-1)))
  assert.deepEqual(order, ['roll', 'taxi', 'parked', 'van', 'roll'])
  assert.equal(nextCloseUp(flights, PACK, 'above' as AircraftId), 'roll')
  assert.equal(nextCloseUp([], PACK, undefined), undefined)
})

test('the way back is offered beyond 30 km or above 15 km', () => {
  const far = (km: number, heightKm: number, view?: string, following = false) => isFarAway(km * 1000, heightKm * 1000, view === undefined ? undefined : named(view), following)
  assert.deepEqual([far(29, 14), far(31, 1), far(0, 16)], [false, true, true])
  assert.equal(far(74, 52, 'Airspace'), false, 'that view is that far out itself')
  assert.equal(far(31, 1, 'Airport'), true)
  assert.equal(far(31, 1, 'Rwy 30L'), true)
  assert.equal(far(54, 1, undefined, true), false)
})
