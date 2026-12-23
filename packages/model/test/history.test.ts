import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeHistoryFrame, encodeHistory, frameIndexAt } from '@msp-live/model'
import type { AcceptedPosition, Envelope, HistoryRange, RecordedAircraft, RecordedFrame, RecordedStatus } from '@msp-live/model'

const T0 = Date.UTC(2026, 0, 15, 18), envelope: Envelope = { apiVersion: 1, airport: 'here', mode: 'live', serverNow: T0 + 60_000 }
const fact = <T>(value: T) => ({ value, basis: 'reported' as const, source: 'feed', asOf: T0 })
const status = (goAround = false): RecordedStatus => ({
  role: fact('arriving'), phase: fact('descending'), goAround, liftedOffHere: false, landedHere: false, runway: { state: 'known', ...fact({ name: '36', relation: 'aligned' as const }) }, takeoff: { phase: 'none', why: 'high' },
})
const position = (t: number, more: Partial<AcceptedPosition> = {}): AcceptedPosition =>
  ({ observedAt: t - 1200, receivedAt: t - 200, movedAt: t - 5200, source: 'feed', method: 'mlat', lat: 40.12345, lon: -93.54321, ground: 'air', ...more })
const aircraft = (t: number, more: Partial<RecordedAircraft> = {}): RecordedAircraft => ({ aircraftId: 'icao:a00001', kind: 'jet', identity: { callsign: fact('TST1') }, status: status(), position: position(t), ...more })
const frame = (t: number, list: RecordedAircraft[], simulated = false): RecordedFrame => ({ t, simulated, runwaysInUse: ['36'], aircraft: list })
// What the page gets.
const sent = (frames: RecordedFrame[], from = T0, to = T0 + 60_000): HistoryRange => JSON.parse(JSON.stringify(encodeHistory(envelope, from, to, frames))) as HistoryRange

test('a row on the wire: order, units, and null for what is missing', () => {
  const range = sent([frame(T0, [aircraft(T0), aircraft(T0, { aircraftId: 'icao:a00002', position: position(T0, { source: 'other', ground: 'unknown', altBaroFt: 0, altGeomHaeFt: -50, groundSpeedKt: 0, trackDeg: 0.5, trueHeadingDeg: 0, verticalRateFpm: -64 }) })])])
  assert.deepEqual(range.frames, [{ t: T0, simulated: false, runwaysInUse: ['36'], rows: [
    [0, 0, 0, 1200, 4012345, -9354321, 0, null, null, null, null, null, null, 'mlat', 1000, 4000],
    [1, 0, 1, 1200, 4012345, -9354321, 2, 0, -50, 0, 0.5, 0, -64, 'mlat', 1000, 4000],
  ] }])
  assert.deepEqual(range.sources, ['feed', 'other'])
})

test('what is equal is written once, over all frames, and each frame keeps the identity and status of its moment', () => {
  const late = { identity: { callsign: fact('TST2') }, status: status(true) }
  const range = sent([frame(T0, [aircraft(T0)]), frame(T0 + 5000, [aircraft(T0 + 5000, late)]), frame(T0 + 10_000, [aircraft(T0 + 10_000)])])
  assert.deepEqual([range.identities.length, range.statuses.length, range.sources.length], [2, 2, 1])
  assert.deepEqual([0, 1, 2].map((i) => decodeHistoryFrame(range, i).flights.map((f) => [f.callsign?.value, f.goAround])), [[['TST1', false]], [['TST2', true]], [['TST1', false]]])
})

test('a decoded flight has the shape of a live one, with nothing from outside the record', () => {
  const place = position(T0, { ground: 'ground', altBaroFt: 0 }), unknown = (reason: 'historical' | 'simulated') => ({ state: 'unknown', reason })
  const given = aircraft(T0, { position: { ...place, altCorrectedFt: 12, methodDetail: 'x' } })
  const range = sent([frame(T0, [given]), frame(T0 + 5000, [given], true)])
  for (const [i, reason] of [[0, 'historical'], [1, 'simulated']] as const) {
    const { flights, runwaysInUse } = decodeHistoryFrame(range, i)
    assert.deepEqual(runwaysInUse, [{ name: '36', lastEvidenceAt: range.frames[i]!.t, basis: 'inferred' }])
    assert.deepEqual(flights, [{ aircraftId: 'icao:a00001', kind: 'jet', position: place, held: false, callsign: fact('TST1'), ...status(), conflicts: [], route: unknown(reason), schedule: unknown(reason), gate: unknown(reason) }])
  }
})

test('the newest frame at or before a time; none before the first', () => {
  const range = sent([T0, T0 + 5000, T0 + 10_000].map((t) => frame(t, [])))
  assert.deepEqual([-1, 0, 4999, 5000, 9999, 10_000, 1e9].map((after) => frameIndexAt(range, T0 + after)), [-1, 0, 0, 1, 1, 2, 2])
  assert.equal(frameIndexAt(sent([]), T0), -1)
  for (const index of [-1, 3, 0.5, NaN]) assert.throws(() => decodeHistoryFrame(range, index), RangeError)
})

test('the envelope and the ends that were asked for are passed on', () => {
  const { frames, identities, statuses, sources, ...rest } = sent([], T0 - 5, T0 + 7)
  assert.deepEqual([rest, frames, identities, statuses, sources], [{ ...envelope, from: T0 - 5, to: T0 + 7 }, [], [], [], []])
})
