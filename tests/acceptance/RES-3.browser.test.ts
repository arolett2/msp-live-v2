// RES-3 on the page: which row of the listing an aircraft gets, seen through its gate. Old board.js:27-74. An aircraft that
// got none has no line about the listing at all, as in the old panel (js/flight.js:80-91, js/ui/panel.js:78).
import assert from 'node:assert/strict'
import type { AircraftId, Ms, PositionReport, ScheduleRow } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import { circling, detailsOf, eventually, fields, openViewer, rowIds, skySources, standing, text, until } from '../fixtures/page.ts'
import { HOUR, MIN, START, listed } from '../fixtures/resolving.ts'

interface Case { what: string; air: boolean; row: Partial<ScheduleRow> & Pick<ScheduleRow, 'direction'>; past: number; matched: boolean; nm?: number }
// `past`: hours since the scheduled time, two minutes inside and outside each end of the window.
const LITTLE = 2 / 60
const ends = (what: string, air: boolean, row: Case['row'], from: number, to: number): Case[] => [
  { what: `${what}: too early`, air, row, past: from - LITTLE, matched: false }, { what: `${what}: just in time`, air, row, past: from + LITTLE, matched: true },
  { what: `${what}: just not too late`, air, row, past: to - LITTLE, matched: true }, { what: `${what}: too late`, air, row, past: to + LITTLE, matched: false },
]
const CASES: Case[] = [
  ...ends('arrival in the air', true, { direction: 'arrival' }, -1.5, 8), ...ends('departure in the air', true, { direction: 'departure' }, -0.5, 8),
  ...ends('arrival on the ground, landed', false, { direction: 'arrival', state: 'landed' }, -1.5, 10), ...ends('departure on the ground', false, { direction: 'departure' }, -3, 8),
  { what: 'an arrival at the gate, for one in the air', air: true, row: { direction: 'arrival', state: 'at-gate' }, past: 0, matched: false },
  { what: 'a departure listed as left, for one that still taxis', air: false, row: { direction: 'departure', state: 'departed' }, past: 0, matched: true },
  { what: 'cancelled', air: false, row: { direction: 'departure', state: 'cancelled' }, past: 0, matched: false }, { what: 'diverted', air: true, row: { direction: 'arrival', state: 'diverted' }, past: 0, matched: false },
  { what: 'on the ground 3.4 nm away', air: false, row: { direction: 'departure' }, past: 0, matched: false, nm: 3.4 },
]
const idOf = (i: number): AircraftId => `icao:a006${String(i).padStart(2, '0')}`

acceptance('RES-3', 'the page: a gate only from a row inside its time window, and never from a cancelled or diverted one', { samples: 26, step: 5, browser: true, timeoutMs: 170_000 }, async (check) => {
  let state: ScheduleRow['state'] = 'boarding'
  const watched = 'icao:a00700', settled = 'icao:a00701'
  const traffic = (now: Ms): PositionReport[] => [
    ...CASES.map(({ air, nm }, i) => air ? circling(now, { aircraftId: idOf(i), nm: 12 + i, bearing: 37 * i, altBaroFt: 9000, callsign: `DAL${600 + i}` }) : standing(now, { aircraftId: idOf(i), nm: nm ?? 0.2 + 0.05 * i, bearing: 37 * i, callsign: `DAL${600 + i}` })),
    standing(now, { aircraftId: watched, nm: 0.7, bearing: 10, callsign: 'DAL700' }),
    // Settled because only one of its two rows is inside its time window.
    circling(now, { aircraftId: settled, nm: 11, bearing: 100, altBaroFt: 9000, callsign: 'DAL701' }),
  ]
  const listing = (): ScheduleRow[] => [
    ...CASES.map(({ row, past }, i) => listed({ flightNumber: 600 + i, scheduledAt: START - past * HOUR, gate: `T1K${i + 1}`, ...row })),
    listed({ direction: 'departure', flightNumber: 700, scheduledAt: START, state, gate: 'T1G7' }),
    // One row too old, one good: the good one alone counts.
    listed({ rowId: 'old', direction: 'departure', flightNumber: 701, scheduledAt: START - 9 * HOUR, gate: 'T1G8' }), listed({ rowId: 'good', direction: 'arrival', flightNumber: 701, scheduledAt: START + 10 * MIN, gate: 'T1G9' }),
  ]
  const { page } = await openViewer(check, { sources: skySources(traffic, listing).sources })
  await until(page, 'everything is listed', async () => (await rowIds(page)).length, CASES.length + 2)
  await check.row('P-B12', async () => {
    for (const [i, { what, matched }] of CASES.entries()) {
      const it = await detailsOf(page, idOf(i))
      assert.equal(it['gate'], matched ? `T1K${i + 1}` : undefined, what)
      if (matched) assert.ok(it['schedule']?.includes(`gate T1K${i + 1} · read `), `${what}: ${it['schedule']}`)
      else assert.equal(it['schedule'], undefined, what)
      check.sample()
    }
    assert.equal((await detailsOf(page, settled))['gate'], 'T1G9')
    check.sample()
  })
  // Cancelled and diverted while someone looks at it.
  assert.equal((await detailsOf(page, watched))['gate'], 'T1G7')
  for (const next of ['cancelled', 'boarding', 'diverted', 'boarding'] as const) {
    state = next
    const good = next === 'boarding'
    await eventually(page, next, () => fields(page), (f) => f['gate'] === (good ? 'T1G7' : undefined) && (f['schedule'] !== undefined) === good, 5000)
    assert.equal(((await text(page, '#pRoute')) ?? '').startsWith('MSP → SEA'), good, `${next}: the route line`)
    check.sample()
  }
})
