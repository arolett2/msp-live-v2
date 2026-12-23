// VIEW-1: the page opened on a rush shows what the API says, and no more. The API is asked at the same held moment.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import type { AircraftId, AircraftKind, FlightsReply, PositionReport, Role } from '@msp-live/model'
import type { DrawnAircraft, TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { acceptance, controlledSource } from '../harness/index.ts'
import {
  MINUTE, SECOND, START, act, advance, arrived, batchOf, drawn, everyDrawn, flightsOf, hex, movers, noErrors, openBlock, openViewer, press, readings, setGroup, settled, skip,
} from '../fixtures/frame-page.ts'
import type { Mover, Opened } from '../fixtures/frame-page.ts'

// js/config.js:16-20 of the old app
const COLOURS: Record<Role, string> = { arriving: '#5fe08a', departing: '#ff7ad9', ground: '#ffb14a', passing: '#9fc4e8', vehicle: '#c9b8ff' }
const SELECTED = '#ffe04a', LABEL = '#ffffff', LABEL_SELECTED = '#ffd84a' // the last two: js/labels.js:14, js/declutter.js:196
const COUNTS = { arriving: 'n-arr', departing: 'n-dep', ground: 'n-gnd', passing: 'n-air' } as const

const listed = (page: Page): Promise<{ id: AircraftId; role: Role; name: string }[]> => page.evaluate(() =>
  [...document.querySelectorAll('#acList .row')].map((row) => ({
    id: row.getAttribute('data-id') as AircraftId, role: row.getAttribute('data-role') as Role, name: row.querySelector('.n')?.textContent ?? '',
  })))
const shownCounts = (page: Page) => page.evaluate((ids) => Object.fromEntries(Object.entries(ids).map(([role, id]) => [role, document.getElementById(id)?.textContent])), COUNTS)
const sorted = <T>(list: T[]): T[] => [...list].sort()

// The list is drawn every 2 s and the counts every 250 ms, so the page is compared at the end of 2.5 s in which neither
// the aircraft nor their roles changed. In a rush that is most of the time.
async function quietMoment({ server, page }: Opened): Promise<FlightsReply> {
  const said = (reply: FlightsReply) => sorted(reply.flights.map((flight) => `${flight.aircraftId} ${flight.role.value}`)).join()
  let before = await flightsOf(server)
  for (let tries = 0; tries < 12; tries++) {
    await advance(page, 2_500, { frameMs: 50 })
    const now = await flightsOf(server)
    if (said(now) === said(before)) {
      assert.deepEqual(await page.evaluate(() => { const { epoch, seq } = (viewerTest as TestSurface).connection(); return { epoch, seq } }), { epoch: now.epoch, seq: now.seq }, 'the page and the API are at the same message')
      return now
    }
    before = now
  }
  return assert.fail('the rush never stood still for 2.5 s in 30 s')
}

acceptance('VIEW-1', 'on a rush the list, the icons and the counts are those of the API', { browser: true, samples: 600, timeoutMs: 170_000 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'rush' }, { width: 1440, height: 900, timeZone: 'Asia/Tokyo' }), { page } = opened
  await advance(page, 15_000, { frameMs: 50 })

  const compare = async (vehicles: boolean, when: string): Promise<FlightsReply> => {
    const reply = await quietMoment(opened), { flights, counts } = reply
    const wanted = flights.filter((flight) => vehicles || flight.role.value !== 'vehicle')
    const rows = await listed(page)
    assert.deepEqual(sorted(rows.map((row) => `${row.id} ${row.role}`)), sorted(wanted.map((flight) => `${flight.aircraftId} ${flight.role.value}`)), `the list, ${when}`)
    const names = new Map(rows.map((row) => [row.id, row.name]))
    for (const { aircraftId, callsign, registration } of wanted) {
      const name = callsign?.value ?? registration?.value ?? aircraftId.slice('icao:'.length).toUpperCase()
      assert.ok(names.get(aircraftId)!.includes(name), `the row of ${aircraftId} says "${names.get(aircraftId)}", should name ${name}`)
      check.sample()
    }
    const [ids, icons] = await page.evaluate(() => { const t = viewerTest as TestSurface; return [t.ids(), t.drawn()] as const })
    assert.deepEqual(sorted(ids), sorted(flights.map((flight) => flight.aircraftId)), `known to the page, ${when}`)
    assert.deepEqual(sorted(icons), sorted(wanted.map((flight) => flight.aircraftId)), `drawn, ${when}`)
    for (const [role, count] of Object.entries(await shownCounts(page))) {
      assert.equal(count, String(flights.filter((flight) => flight.role.value === role).length), `the count of ${role}, ${when}`)
      assert.equal(count, String(counts[role as Role]), `the same as the server's own count of ${role}, ${when}`)
      check.sample()
    }
    return reply
  }

  const reply = await compare(false, 'at first')
  assert.ok(reply.flights.length >= 150, `${reply.flights.length} aircraft are a rush`)
  assert.ok(Object.values(reply.counts).every((count) => count > 0), `aircraft of every role: ${JSON.stringify(reply.counts)}`)
  assert.equal(await page.locator('#f-veh').isChecked(), false, 'vehicles are off at first')

  // Each is where its last report puts it: away by the way flown since then, and the rest of a correction, at most.
  const { center } = movers()
  for (const { aircraftId, position: p } of reply.flights) {
    const there = await drawn(page, aircraftId)
    assert.ok(there, `${aircraftId} is known`)
    const north = (there.lat - p.lat) * 111_320, east = (there.lon - p.lon) * 111_320 * Math.cos((center.lat * Math.PI) / 180)
    const flownS = Math.min(11, (reply.serverNow - p.observedAt) / 1000) + 1 // it is carried on for 10 s, no longer
    const most = 60 + (p.groundSpeedKt ?? 0) * 0.514444 * flownS
    assert.ok(Math.hypot(north, east) <= most, `${aircraftId} is drawn ${Math.round(Math.hypot(north, east))} m from its report, at most ${Math.round(most)}`)
    check.sample()
  }

  await check.row('P-A09', async () => {
    // Noon in Minneapolis, whatever the browser's own zone. Half a minute has passed at most.
    assert.equal((await page.locator('#clock').textContent())?.trim(), '12:00 MSP')
    await advance(page, MINUTE, { frameMs: 250, serverStepMs: 1000 })
    assert.equal((await page.locator('#clock').textContent())?.trim(), '12:01 MSP')
  })

  await setGroup(page, 'veh', true)
  await compare(true, 'with vehicles switched on')

  await check.row('P-C24', async () => {
    const seen = new Set<Role>(), flights = new Map((await flightsOf(opened.server)).flights.map((flight) => [flight.aircraftId, flight]))
    for (const aircraft of await everyDrawn(page)) {
      const role = flights.get(aircraft.aircraftId)?.role.value
      if (!aircraft.icon || !role) continue
      assert.equal(aircraft.icon.colour, COLOURS[role], `the icon of ${aircraft.aircraftId}, ${role}`)
      seen.add(role); check.sample()
    }
    assert.deepEqual(sorted([...seen]), sorted(Object.keys(COLOURS)), 'an icon of every role')
    // Selected: yellow, whatever its role, and only that one.
    const one = (await listed(page)).find((row) => row.role === 'passing')!
    await act('choose a row', page.locator(`#acList .row[data-id="${one.id}"]`).click())
    await arrived(page)
    // From far off, so that it is an icon.
    await page.evaluate((id) => (viewerTest as TestSurface).lookAt(id, { headingDeg: 0, pitchDeg: -60, rangeM: 30_000 }), one.id)
    await advance(page, SECOND)
    const chosen = await drawn(page, one.id)
    assert.equal(chosen?.icon?.colour, SELECTED, 'the icon of the selected one')
    assert.equal(chosen?.label?.colour, LABEL_SELECTED, 'the label of the selected one')
    const others = (await everyDrawn(page)).filter((aircraft) => aircraft.aircraftId !== one.id)
    assert.ok(others.some((aircraft) => aircraft.icon) && others.every((aircraft) => aircraft.icon?.colour !== SELECTED), 'no other is yellow')
    const labels = others.flatMap((aircraft) => aircraft.label?.colour ?? [])
    assert.ok(labels.length > 0 && labels.every((colour) => colour === LABEL), `other labels are white: ${[...new Set(labels)]}`)
    await press(page, '#panelClose')
    await advance(page, 300)
  })

  await setGroup(page, 'veh', false)
  await compare(false, 'with vehicles switched off again')

  await check.row('P-A10', async () => {
    await quietMoment(opened)
    // The rush goes on meanwhile, so the page may be a moment behind: it says what the server said before or says after.
    const countsNow = async () => { const { counts } = await flightsOf(opened.server); return Object.fromEntries(Object.keys(COUNTS).map((role) => [role, String(counts[role as Role])])) }
    let was = await countsNow()
    const countsStay = async (what: string): Promise<void> => {
      const shown = await shownCounts(page), is = await countsNow()
      assert.ok([was, is].some((counts) => isDeepStrictEqual(shown, counts)), `the counts do not obey ${what}: ${JSON.stringify(shown)}, before ${JSON.stringify(was)}, now ${JSON.stringify(is)}`)
      was = is
    }
    for (const group of ['arr', 'gnd', 'air'] as const) await setGroup(page, group, false)
    await advance(page, 300)
    const departures = await listed(page)
    assert.deepEqual(departures.filter((row) => row.role !== 'departing'), [], 'the list obeys the switches')
    assert.ok([was, await countsNow()].some((counts) => departures.length === Number(counts['departing'])), `all departures are listed: ${departures.length}`)
    await countsStay('the switches')
    await act('search', page.locator('#search').fill('no such aircraft'))
    await advance(page, 300)
    assert.deepEqual(await listed(page), [], 'the list obeys the search')
    await countsStay('the search')
    await act('clear the search', page.locator('#search').fill(''))
    await advance(page, 300)
    // The type filter: the first exact type that is offered.
    await openBlock(page, 'filters')
    await press(page, '#tfBtn')
    await advance(page, 100)
    await act('choose a type', page.locator('#tfList [role=option][data-kind=type]').first().click())
    await advance(page, 300)
    assert.ok((await listed(page)).length < departures.length, 'the list obeys the type filter')
    await countsStay('the type filter')
  })
  await noErrors(opened)
})

// Midnight is where a clock says 24:00, and another airport is where one says MSP. Gaborone is two hours ahead of UTC.
acceptance('VIEW-1', 'the clock is the airport\'s own, also at midnight', { browser: true, samples: 2 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'empty', settings: { airport: 'testfield' }, startMs: Date.UTC(2026, 0, 15, 21, 59, 50) }, { timeZone: 'America/New_York' }), { page } = opened
  await check.row('P-A09', async () => {
    await advance(page, SECOND)
    assert.equal((await page.locator('#clock').textContent())?.trim(), '23:59 Testfield'); check.sample()
    await advance(page, 10 * SECOND)
    assert.equal((await page.locator('#clock').textContent())?.trim(), '00:00 Testfield'); check.sample()
  })
  await noErrors(opened)
})

acceptance('VIEW-1', 'in a replay the clock shows the replay\'s time to the second', { browser: true, step: 6, samples: 2 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'thin' }), { page } = opened
  await skip(page, 10 * MINUTE, { frameMs: 1000 }) // something to replay
  await check.row('P-A09', async () => {
    await openBlock(page, 'demos')
    await press(page, '#btnReplay')
    await advance(page, 500)
    await act('see the replay bar', page.locator('#timeline').waitFor({ state: 'visible' }))
    await press(page, '#tlPlay')       // stands still
    for (const key of ['', 'ArrowLeft']) {
      if (key) await act('go back a minute', page.locator('#tlHist').press(key))
      await advance(page, 300)
      await settled(page)              // what it needs of the recording has arrived
      await advance(page, 300)
      const at = Number(await page.locator('#timeline').getAttribute('data-at'))
      const wanted = new Date(at - 6 * 60 * MINUTE).toISOString().slice(11, 19) // Minneapolis in January: six hours behind UTC
      assert.equal((await page.locator('#clock').textContent())?.trim(), `${wanted} replay`); check.sample()
    }
  })
  await noErrors(opened)
})

// js/traffic.js:58-63 of the old app
const KINDS: [category: string | undefined, kind: AircraftKind][] = [
  [undefined, 'jet'], ['A0', 'jet'], ['A1', 'light'], ['A2', 'jet'], ['A3', 'jet'], ['A5', 'jet'], ['A6', 'jet'], ['A7', 'heli'],
  ['B1', 'light'], ['B2', 'jet'], ['B4', 'light'], ['C1', 'vehicle'], ['C2', 'vehicle'], ['C3', 'jet'],
]
acceptance('VIEW-1', 'the icon shows the kind of aircraft', { browser: true, samples: KINDS.length + 1 }, async (check) => {
  const world = movers(), late = hex(99)
  const parked = KINDS.map(([category], i): Mover => ({ id: hex(i), callsign: `TST${i}`, eastM: -3500 + 1000 * (i % 7), northM: i < 7 ? 1500 : -1500, track: 90, kt: 0, ...(category ? { category } : {}) }))
  const correct: Mover = { id: late, callsign: 'LATE1', eastM: 0, northM: 0, track: 90, kt: 0 }
  // Its category is first missing, then right.
  const rows = (now: number): PositionReport[] => [...parked, now < START + 20_000 ? correct : { ...correct, category: 'A7' }].map((m) => world.report(m, now - 500))
  const opened = await openViewer(check, { sources: [controlledSource((now) => batchOf(now, rows(now))).source], settings: { map: 'plain' } }), { page } = opened
  await advance(page, 5_000, { frameMs: 100 })
  await setGroup(page, 'veh', true)
  await page.evaluate(({ lat, lon }) => (viewerTest as TestSurface).setCamera({ lat, lon, heightM: 20_000, headingDeg: 0, pitchDeg: -90 }), world.center)
  await advance(page, 500)
  const glyph = async (id: AircraftId) => ((await drawn(page, id)) as DrawnAircraft | undefined)?.icon?.glyph
  await check.row('P-B20', async () => {
    for (const [i, [category, kind]] of KINDS.entries()) {
      assert.equal(await glyph(hex(i)), kind, `category ${category ?? 'missing'}`); check.sample()
    }
    assert.equal(await glyph(late), 'jet', 'while its category is missing')
    await advance(page, 20_000, { frameMs: 100 })
    assert.equal(await glyph(late), 'heli', 'once its category is known'); check.sample()
  })
  await noErrors(opened)
  assert.ok((await readings(page, 250, 250))[0]!.drawn.length === KINDS.length + 1, 'all are still drawn')
})
