// RES-2 on the page: a flight that could be two rows of the listing shows no gate and no city (C-06), and says why.
import assert from 'node:assert/strict'
import type { Ms, PositionReport, ScheduleRow } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import { circling, detailsOf, eventually, fields, openViewer, skySources, standing, text } from '../fixtures/page.ts'
import { HOUR, START, listed } from '../fixtures/resolving.ts'

const PARKED = 'icao:a00100', TWIN = 'icao:a00200', SKYWEST = 'icao:a05000', BOTH = 'icao:a00400'
const lands = listed({ rowId: 'in', direction: 'arrival', flightNumber: 100, scheduledAt: START - 0.4 * HOUR, state: 'landed', statusText: 'Landed', gate: 'T1A1', place: { iata: 'BOS', city: 'Boston' } })
const leaves = listed({ rowId: 'out', direction: 'departure', flightNumber: 100, scheduledAt: START + 0.7 * HOUR, state: 'boarding', statusText: 'Boarding', gate: 'T1B2', place: { iata: 'DEN', city: 'Denver' } })
const both: ScheduleRow[] = [
  listed({ rowId: 'in4', direction: 'arrival', flightNumber: 400, scheduledAt: START - HOUR, gate: 'T1F3', place: { iata: 'BOS', city: 'Boston' } }),
  listed({ rowId: 'out4', direction: 'departure', flightNumber: 400, scheduledAt: START - 0.2 * HOUR, gate: 'T1F5', place: { iata: 'DEN', city: 'Denver' } }),
]
const partners = ['UA', 'DL'].map((airlineCode, i) => listed({ rowId: airlineCode, airlineCode, direction: 'arrival', flightNumber: 5000, scheduledAt: START + (0.2 + 0.7 * i) * HOUR, gate: `T1E${i + 1}`, place: { iata: 'BOS', city: 'Boston' } }))
const WITHHELD = 'Multiple possible matches · Gate withheld'
// None of the gates, codes and cities of its possible rows is anywhere in the details.
const keepsQuiet = async (page: Page, what: string): Promise<void> => {
  const all = (await text(page, '#panel')) ?? ''
  for (const word of ['T1A1', 'T1B2', 'T1F', 'T1E', 'BOS', 'DEN', 'Boston', 'Denver', 'On Time', 'Landed', 'Boarding']) assert.ok(!all.includes(word), `${what} shows "${word}": ${all}`)
}

acceptance('RES-2', 'the page: more than one believable row gives no gate and no city, and the reason', { samples: 8, step: 5, browser: true }, async (check) => {
  let rows: ScheduleRow[] = [lands, leaves, ...both, ...partners], twin = false
  const traffic = (now: Ms): PositionReport[] => [
    standing(now, { aircraftId: PARKED, nm: 0.5, bearing: 70, callsign: 'DAL100', typeCode: 'A320' }), circling(now, { aircraftId: BOTH, nm: 15, bearing: 200, altBaroFt: 9000, callsign: 'DAL400' }),
    circling(now, { aircraftId: SKYWEST, nm: 18, bearing: 90, altBaroFt: 9000, callsign: 'SKW5000' }), ...(twin ? [standing(now, { aircraftId: TWIN, nm: 0.8, bearing: 160, callsign: 'DAL100' })] : []),
  ]
  const { page } = await openViewer(check, { sources: skySources(traffic, () => rows).sources })
  await check.row('P-B14', async () => {
    // In the air and listed both ways: neither is claimed, the direction is the flight path's, and the note says so.
    const it = await detailsOf(page, BOTH)
    assert.match(it['schedule'] ?? '', /^Listed arriving and departing · read \d+ s ago$/)
    assert.deepEqual([it['gate'], it['note']], [WITHHELD, 'The flight schedule lists this number both arriving and departing; the direction shown is from its flight path'])
    assert.match(it['role'] ?? '', /^Passing or local\b/)
    await keepsQuiet(page, 'DAL400')
    assert.deepEqual([await text(page, '#n-arr'), await text(page, '#n-dep')], ['0', '0'])
    check.sample(2)
  })
  // Parked: the old page showed the nearer row's gate.
  const parked = await detailsOf(page, PARKED)
  assert.match(parked['schedule'] ?? '', /^Listed arriving and departing · read \d+ s ago$/)
  assert.equal(parked['gate'], WITHHELD)
  await keepsQuiet(page, 'DAL100')
  check.sample()
  // Two airlines with one number, one direction: that much is not a conflict.
  const partner = await detailsOf(page, SKYWEST)
  assert.match(partner['schedule'] ?? '', /^Multiple possible matches · read \d+ s ago$/)
  assert.deepEqual([partner['gate'], partner['note']], [WITHHELD, undefined])
  await keepsQuiet(page, 'SKW5000')
  check.sample()
  // One row left, then a second aircraft with the same callsign.
  rows = [leaves]
  await detailsOf(page, PARKED)
  await eventually(page, 'one row alone is believed', () => fields(page), (f) => f['gate'] === 'T1B2' && /^Boarding · gate T1B2/.test(f['schedule'] ?? ''), 5000)
  assert.match((await text(page, '#pRoute')) ?? '', /^MSP → DEN/)
  check.sample()
  twin = true
  await eventually(page, 'the callsign is shared', () => fields(page), (f) => f['gate'] === WITHHELD, 5000)
  assert.match((await fields(page))['schedule'] ?? '', /^Another aircraft sends the same callsign · read \d+ s ago$/)
  await keepsQuiet(page, 'DAL100 with a twin')
  assert.equal((await detailsOf(page, TWIN))['gate'], WITHHELD)
  await keepsQuiet(page, 'the twin')
  check.sample(3)
})
