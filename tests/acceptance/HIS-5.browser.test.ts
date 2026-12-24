// HIS-5 on the page: the search window, and links to recorded flights: on load, when the address changes, after a restart,
// and when the flight is no longer there. The matching rules alone are the last part of HIS-5.test.ts.
import assert from 'node:assert/strict'
import { cpSync } from 'node:fs'
import type { AircraftId } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, temporaryFolder } from '../harness/index.ts'
import { MIN, SEC, START } from '../fixtures/resolving.ts'
import { attribute, click, doing, fill, on, openViewer, recording, rows, serve, shown, startBrowser, text, until } from '../fixtures/page.ts'
import type { Recorded, ViewerOptions } from '../fixtures/page.ts'
import { address, flightRows, followed, isOpen, live, openSearch, playClip, replaying } from '../fixtures/replaying.ts'

const FROM = START - 170 * MIN, TO = START - 10 * MIN
const TURNS: AircraftId = 'icao:c00101', BOEING: AircraftId = 'icao:c00102', NAMELESS: AircraftId = 'icao:c00103', AIRBUS: AircraftId = 'icao:c00104'
// Newest first: what each is called, and its local time.
const TIMES = { nameless: START - 30 * MIN, leaves: START - 45 * MIN, boeing: START - 63 * MIN, airbus: START - 80 * MIN, lands: START - 100 * MIN }
const recorded = (): Recorded => {
  const it = recording(FROM, TO, [
    { aircraftId: TURNS, direction: 'arrival', t: TIMES.lands, callsign: 'SKW5511', registration: 'N551SY', typeCode: 'E75L' }, { aircraftId: TURNS, direction: 'departure', t: TIMES.leaves, callsign: 'SKW5511', registration: 'N551SY', typeCode: 'E75L' },
    { aircraftId: BOEING, direction: 'arrival', t: TIMES.boeing, callsign: 'SWA612', registration: 'N612WN', typeCode: 'B738' }, { aircraftId: AIRBUS, direction: 'departure', t: TIMES.airbus, callsign: 'DAL101', registration: 'N101DX', typeCode: 'A321' },
    { aircraftId: NAMELESS, direction: 'arrival', t: TIMES.nameless, registration: 'N505SP', typeCode: 'C172' },
  ])
  it.movements.find(({ aircraftId }) => aircraftId === AIRBUS)!.aliases = ['DAL101', 'DAL5844'] // it changed its callsign
  return it
}
const ID = {
  nameless: `${NAMELESS}.${TIMES.nameless}.arrival`, leaves: `${TURNS}.${TIMES.leaves}.departure`, boeing: `${BOEING}.${TIMES.boeing}.arrival`, airbus: `${AIRBUS}.${TIMES.airbus}.departure`, lands: `${TURNS}.${TIMES.lands}.arrival`,
}
type Name = keyof typeof ID
const NEWEST_FIRST: Name[] = ['nameless', 'leaves', 'boeing', 'airbus', 'lands']
const nameOf = (id: string): string => Object.entries(ID).find(([, it]) => it === id)?.[0] ?? id
const listedNow = async (page: Page): Promise<string[]> => (await flightRows(page)).map(({ id, match }) => nameOf(id) + (match === 'possible' ? '?' : ''))
const GONE = 'This flight is outside the available recording. Choose another flight.'
const link = (id: string): string => `/#flight=${encodeURIComponent(id)}`

acceptance('HIS-5', 'the search window: kinds, words, possible numbers, counts, reset', { browser: true, step: 6, samples: 44, timeoutMs: 180_000 }, async (check) => {
  const viewer = await openViewer(check, { sources: [live().source], history: recorded() }, { timeZone: 'Asia/Tokyo' }), { page } = viewer
  await openSearch(page)
  const summary = (n: number): string => (n ? `${n} of 5 flights · newest first` : 'No matching flights. Try a number or clear the filters.')
  const finds = async (query: string, want: string[]): Promise<void> => {
    await fill(page, '#bookQuery', query)
    await until(page, `"${query}"`, async () => [await listedNow(page), await text(page, '#bookSummary')], [want, summary(want.length)], 2000); check.sample()
  }
  await check.row('P-G08', async () => {
    assert.deepEqual([await listedNow(page), await text(page, '#bookSummary')], [NEWEST_FIRST, summary(5)])
    const all = await flightRows(page)
    assert.deepEqual(all.map(({ direction, partial, simulated }) => [direction, partial, simulated]), ['arrival', 'departure', 'arrival', 'departure', 'arrival'].map((direction) => [direction, false, false]))
    // What a person reads: callsign, else registration; airport time, though this browser is in Tokyo.
    for (const [i, parts] of ([['N505SP', '11:30:00'], ['SKW5511', '11:15:00', 'N551SY'], ['SWA612', '10:57:00', '30L'], ['DAL101', '10:40:00'], ['SKW5511', '10:20:00', 'Jan 15, 2026']] as const).entries()) for (const part of parts) assert.ok(all[i]!.text.includes(part), `row ${i} says ${part}: ${all[i]!.text}`)
    check.sample(3)
    const kind = async (name: string, want: Name[]): Promise<void> => {
      await click(page, `#bookKinds button[data-kind="${name}"]`)
      await until(page, name, async () => [await listedNow(page), await text(page, '#bookSummary'), await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#bookKinds button[aria-pressed="true"]')].map((b) => b.dataset['kind']))], [want, summary(want.length), [name]]); check.sample()
    }
    await kind('arrival', ['nameless', 'boeing', 'lands'])
    await kind('departure', ['leaves', 'airbus'])
    await finds('5511', ['leaves'])          // words and kind together
    await kind('all', ['leaves', 'lands'])
    await kind('arrival', ['lands'])
    await click(page, '#bookReset')
    await until(page, 'reset clears words and kind', async () => [await listedNow(page), await page.evaluate(() => (document.querySelector('#bookQuery') as HTMLInputElement).value), await attribute(page, '#bookKinds button[data-kind="all"]', 'aria-pressed')], [NEWEST_FIRST, '', 'true']); check.sample()
  })
  await check.row('P-G09', async () => {
    for (const [query, want] of [
      ['skw5511', ['leaves', 'lands']], ['SKW 5511', ['leaves', 'lands']], ['5511 arrival', ['lands']], ['551', ['leaves', 'lands']], ['dal101', ['airbus']], ['5844', ['airbus']],
      ['n551', ['leaves', 'lands']], ['N-551-SY', ['leaves', 'lands']], ['c00103', ['nameless']], ['e75l', ['leaves', 'lands']], ['Embraer', ['leaves', 'lands']], ['boeing', ['boeing']],
      ['30L', NEWEST_FIRST], ['rwy 30l', NEWEST_FIRST], ['30R', []], ['jan 15', NEWEST_FIRST], ['Jan 16', []], ['2026', NEWEST_FIRST], ['10:57', ['boeing']], ['16:57', []], ['01:57', []],
      ['embraer 11:15', ['leaves']], ['embraer 10:57', []], ['departure', ['leaves', 'airbus']],
      // A ticket's number may be flown by a partner airline: only possible. One that fits no partner is nothing.
      ['DL 5511', ['leaves?', 'lands?']], ['dl5511 10:20', ['lands?']], ['UA5511', ['leaves?', 'lands?']], ['NK5511', []], ['DL 551', []], ['DL', []], ['SKW5512', []],
    ] as const) await finds(query, [...want])
    await fill(page, '#bookQuery', 'DL 5511')
    await until(page, 'and it says so', async () => (await flightRows(page)).map(({ text }) => text.includes('Possible number match')), [true, true])
    await fill(page, '#bookQuery', 'SKW5511')
    await until(page, 'a sure one does not', async () => (await flightRows(page)).map(({ text }) => text.includes('Possible number match')), [false, false]); check.sample()
  })
  await click(page, '#bookClose')
  await until(page, 'closed, and the traffic is still live', async () => [await isOpen(page), await shown(page, '#timeline')], [false, false]); check.sample()
  // Unreadable: it says what is the matter.
  await page.route('**/api/v1/history/flights*', (route) => route.abort())
  await click(page, '#btnFlights')
  await until(page, 'no answer', async () => [await text(page, '#bookSummary'), (await flightRows(page)).length], ['Flight history unavailable. Check that the server is running.', 0], 5000); check.sample()
  await click(page, '#bookClose')
  await page.unroute('**/api/v1/history/flights*')
  await page.route(/\/api\/v1\/history\?/, (route) => route.abort())
  await openSearch(page)
  await click(page, '#bookReset')
  await click(page, `#bookRows .flight-row[data-movement="${ID.boeing}"]`)
  await until(page, 'its part cannot be read', async () => [await isOpen(page), await text(page, '#bookSummary')], [true, 'This section of the recording is unavailable.'], 8000); check.sample()
})

acceptance('HIS-5', 'links to a flight: on load, on a change of address, after a restart, and expired', { browser: true, step: 6, samples: 19, timeoutMs: 200_000 }, async (check) => {
  const open = await startBrowser(check), first = await serve(check, { sources: [live().source], history: recorded() }), kept = temporaryFolder('kept-history')
  const plays = async (page: Page, name: Name): Promise<void> => {
    await until(page, `the link plays ${name}`, async () => [await attribute(page, '#clip', 'data-movement'), await shown(page, '#clip')], [ID[name], true], 10_000)
    const it = await replaying(page, name)
    assert.deepEqual([it.rate, it.playing, await address(page)], [1, true, ID[name]])
    assert.equal((await followed(page)).selected, ID[name].split('.')[0]); check.sample(2)
  }
  const byLink = async (server: typeof first, id: string, more: ViewerOptions = {}) => open(server, { path: link(id), keepWelcome: true, ...more })
  await check.row('P-G12', async () => {
    // A direct link plays at once; the first-run card does not stand before it.
    const { page } = await byLink(first, ID.lands)
    await plays(page, 'lands')
    assert.equal(await shown(page, '#help'), false); check.sample()
    await page.evaluate((hash) => { location.hash = hash }, link(ID.leaves).slice(1))
    await plays(page, 'leaves')
    // An unknown one, from an open page: a clear message, and the address no longer claims it.
    await page.evaluate((hash) => { location.hash = hash }, link(`icao:c00999.${START - 50 * MIN}.arrival`).slice(1))
    await until(page, 'not there', async () => [await isOpen(page), await text(page, '#bookSummary'), await address(page)], [true, GONE, undefined], 8000); check.sample()
    // Its address is written when a clip plays from the list, and cleared by going back to live.
    await click(page, '#bookClose')
    await playClip(page, ID.boeing)
    assert.equal(await address(page), ID.boeing)
    await click(page, '#tlLive')
    await until(page, 'left', async () => [await address(page), await shown(page, '#clip'), (await rows(page)).length > 0], [undefined, false, true]); check.sample(2)
    assert.equal(await on(page, (t) => t.counters().streamOpens), 1); check.sample()
    await page.close()
  })
  cpSync(first.historyDir, kept, { recursive: true })
  await first.close()
  // Another run of the server over the same folder, an hour and a half later, in a browser that remembers nothing.
  const second = await serve(check, { sources: [live().source], history: kept, startMs: START + 90 * MIN })
  await check.row('P-G12', async () => {
    const { page } = await byLink(second, ID.lands)
    await plays(page, 'lands')
    await click(page, '#clipBack')
    await until(page, 'the same flights', () => listedNow(page), NEWEST_FIRST, 6000); check.sample()
    await page.context().clearCookies()
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
    await page.close()
    const again = await byLink(second, ID.boeing)
    await plays(again.page, 'boeing')
    await again.page.close()
    // Expired, and never a flight at all.
    for (const id of [`icao:c00101.${START - 60 * 60 * MIN}.arrival`, 'nonsense', '%E0%A4%A', '"><img src=x>']) {
      const { page, errors } = await open(second, { path: id.startsWith('%') ? `/#flight=${id}` : link(id), keepWelcome: true })
      await until(page, `${id}: a clear message`, async () => [await isOpen(page), await text(page, '#bookSummary'), await address(page), await shown(page, '#clip')], [true, GONE, undefined, false], 10_000)
      assert.deepEqual([(await listedNow(page)).length, errors, await page.evaluate(() => document.querySelectorAll('img[src="x"]').length)], [5, [], 0], 'with the flights that there are'); check.sample()
      await page.close()
    }
  })
  await second.close()
  const empty = await openViewer(check, { sources: [live().source] })
  await openSearch(empty.page)
  assert.deepEqual([await text(empty.page, '#bookSummary'), (await flightRows(empty.page)).length], ['No flights in the available recording.', 0]); check.sample()
  await doing('close it', empty.page.close(), 5 * SEC)
})
