// The ground map's rules where the acceptance tests of GND-1 to GND-3 do not look.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addToTrails, groundFeed, groundNotice } from '@msp-live/viewer'
import type { GroundTrails } from '@msp-live/viewer'
import type { AircraftId } from '@msp-live/model'
import { pictureOf, surfaceFlight } from '../../../tests/fixtures/ground.ts'
import type { SurfaceFlight } from '../../../tests/fixtures/ground.ts'
import { kmsp } from '../../../tests/fixtures/page.ts'

const NOW = Date.UTC(2026, 0, 15, 18)
const feedOf = (flights: Record<AircraftId, SurfaceFlight>) => groundFeed(pictureOf(NOW, Object.entries(flights).map(([id, flight]) => surfaceFlight(id as AircraftId, NOW, flight))), kmsp(), NOW, NOW)

test('current ones first, then the fastest, unknown speeds last, and equals by name', () => {
  const feed = feedOf({
    'icao:a00001': { groundSpeedKt: 90, ageMs: 30_000, callsign: 'OLD1' }, 'icao:a00002': { callsign: 'NONE1' }, 'icao:a00003': { groundSpeedKt: 0, callsign: 'ZZZ1' },
    'icao:a00004': { groundSpeedKt: 0, callsign: 'AAA1' }, 'icao:a00005': { groundSpeedKt: 14, callsign: 'ROLL1' },
  })
  assert.deepEqual(feed.ok && feed.aircraft.map(({ label }) => label), ['ROLL1', 'AAA1', 'ZZZ1', 'NONE1', 'OLD1'])
})

test('one report from the future refuses the picture, also when that aircraft flies', () => {
  assert.deepEqual(feedOf({ 'icao:a00001': {}, 'icao:a00002': { ground: 'air', ageMs: -2001 } }), { ok: false, reason: 'future' })
})

test('a source that is asked but has not answered yet is late, not failing', () => {
  assert.deepEqual(groundFeed(pictureOf(NOW, [], { positions: { ok: true } }), kmsp(), NOW, NOW), { ok: false, reason: 'delayed' })
})

test('a report that comes late does not go into a trail out of its turn, and losing the callsign begins a new one', () => {
  const trails: GroundTrails = new Map(), id: AircraftId = 'icao:a00001'
  const add = (t: number, callsign?: string): number => {
    addToTrails(trails, [{ aircraftId: id, flight: surfaceFlight(id, t, callsign === undefined ? {} : { callsign }), label: '', xM: t, yM: 0, stale: false }])
    return trails.get(id)!.points.length
  }
  assert.deepEqual([add(5000, 'DAL1'), add(3000, 'DAL1'), add(5100, 'DAL1'), add(5101, 'DAL1'), add(6000)], [1, 1, 1, 2, 1])
})

test('the sentence of a broadcast ends with one full stop, wherever it stands', () => {
  assert.deepEqual([groundNotice('WIND CALM. TAXI WITH CAUTION.'), groundNotice('METERING IN EFFECT. WIND CALM.'), groundNotice('TAXI SLOWLY')], ['TAXI WITH CAUTION.', 'METERING IN EFFECT.', 'TAXI SLOWLY.'])
})
