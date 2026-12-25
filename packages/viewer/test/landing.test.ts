import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AirportPack, Flight, RunwayFact } from '@msp-live/model'
import { createField, latLon } from '@msp-live/model'
import { minutesWords, nextToLand } from '../src/state/landing.ts'

const NOW = 1_800_000_000_000, NM = 1852
const pack = { center: { lat: 45, lon: 0 }, runwayEnds: [{ name: '36', threshold: [0, 45], trueBearingDeg: 0 }, { name: '09', threshold: [0.01, 45], trueBearingDeg: 90 }] } as unknown as AirportPack
const field = createField(pack.center)

interface Change { nm?: number; asideM?: number; end?: string; relation?: RunwayFact['relation']; position?: object; flight?: object }
const arrival = (callsign: string, { nm = 7, asideM = 0, end = '36', relation = 'aligned', position = {}, flight = {} }: Change = {}): Flight => {
  const { threshold, trueBearingDeg } = pack.runwayEnds.find(({ name }) => name === end)!
  const at = field.offset(field.offset(latLon(threshold), trueBearingDeg + 180, nm * NM), trueBearingDeg + 90, asideM)
  return {
    aircraftId: `icao:${callsign}`, callsign: { value: callsign }, role: { value: 'arriving' }, phase: { value: 'descending' }, runway: { state: 'known', value: { name: end, relation } },
    position: { ...at, observedAt: NOW, groundSpeedKt: 140, trackDeg: trueBearingDeg, ...position }, ...flight,
  } as unknown as Flight
}
const queues = (...flights: Flight[]) => nextToLand(flights, pack, NOW)
const names = (...flights: Flight[]) => queues(...flights).map(({ runway, next }) => [runway, ...next.map(({ name }) => name)])

test('by runway, soonest first, three of each', () => {
  assert.deepEqual(names(arrival('D', { nm: 20 }), arrival('E', { nm: 5, end: '09' }), arrival('B', { nm: 9 }), arrival('A', { nm: 2 }), arrival('C', { nm: 12 })), [['36', 'A', 'B', 'C'], ['09', 'E']])
  // Farther out, but so much faster that it is there first.
  assert.deepEqual(names(arrival('SLOW', { nm: 6, position: { groundSpeedKt: 70 } }), arrival('FAST', { nm: 7 })), [['36', 'FAST', 'SLOW']])
})

test('the time from distance and speed: a fast one still slows down, and the age of the report counts', () => {
  const minutes = (change: Change) => queues(arrival('A', change))[0]!.next[0]!.inMs / 60_000
  const near = (got: number, wanted: number) => assert.ok(Math.abs(got - wanted) < 0.01, `${got} is not ${wanted}`)
  near(minutes({ nm: 7 }), 3)
  near(minutes({ nm: 20, position: { groundSpeedKt: 260 } }), 6) // at 200 kt in the mean
  near(minutes({ nm: 3, position: { groundSpeedKt: 90 } }), 2)
  near(minutes({ nm: 7, position: { observedAt: NOW - 15_000 } }), 2.75)
  assert.equal(minutes({ nm: 0.1, position: { observedAt: NOW - 15_000 } }), 0)
  assert.deepEqual([0, 59_999, 60_000, 89_000, 91_000, 600_000].map((ms) => minutesWords(ms).text), ['<1 min', '<1 min', '~1 min', '~1 min', '~2 min', '~10 min'])
  assert.deepEqual([1000, 60_000, 200_000].map((ms) => minutesWords(ms).spoken), ['less than a minute', 'about 1 minute', 'about 3 minutes'])
})

test('only who is on the way in and lined up now', () => {
  const out: Record<string, Change> = {
    'only guessed': { relation: 'likely' }, 'on the runway': { relation: 'landed', nm: -0.2 }, 'past the threshold': { nm: -0.1 }, 'too far': { nm: 25.5 }, 'beside the line': { asideM: -1100 },
    'turned away': { position: { trackDeg: 25 } }, 'without a direction': { position: { trackDeg: undefined } }, 'without a speed': { position: { groundSpeedKt: undefined } }, hovering: { position: { groundSpeedKt: 20 } },
    'an old report': { position: { observedAt: NOW - 21_000 } }, 'going around': { flight: { phase: { value: 'climbing' } } }, departing: { flight: { role: { value: 'departing' } } }, 'of no runway': { flight: { runway: { state: 'unknown', reason: 'pending' } } },
  }
  for (const [why, change] of Object.entries(out)) assert.deepEqual(queues(arrival('X', change)), [], why)
  assert.deepEqual(names(arrival('A', { nm: 24.9, asideM: 900, position: { trackDeg: 341, observedAt: NOW - 19_000 } })), [['36', 'A']])
})
