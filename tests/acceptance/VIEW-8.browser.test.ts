// VIEW-8: every filter, sort, search and empty state, and the exact set of aircraft each time on map, labels, trails and
// list. Expected texts and orders are the old app's: js/ui/list.js, js/ui/empty.js, js/ui/typepicker.js, js/typefilter.js,
// js/plane-size.js, run on the same traffic, with its scripts/qa-filter.cjs and scripts/qa-size.mjs.
import assert from 'node:assert/strict'
import type { AircraftId, Ms, PositionReport } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import {
  A1, A2, AIRBORNE, D1, D2, G1, G2, LIST, P1, P2, ROLE_OF, V1, advance, attribute, checked, circling, click, crowd, crowdId, eventually, fields, fill, focus, focused, holds, kmsp, listMessage, map, moved, near,
  nearAngle, on, openGroup, openViewer, panelId, press, recording, rolling, row, rowIds, rows, saysOf, select, serve, setBox, shown, sky, skyRows, skySources, standing, startBrowser, tabStops, text, until, value,
} from '../fixtures/page.ts'
import { MIN, SEC, START } from '../fixtures/resolving.ts'

const sorted = (ids: readonly string[]): string[] => [...ids].sort()
const airborne = (ids: readonly string[]): string[] => sorted(ids.filter((id) => AIRBORNE.includes(id)))
// One set of aircraft everywhere. `list` when the list differs from the map, as in a search.
const showsOnly = async (page: Page, what: string, ids: readonly string[], list: readonly string[] = ids): Promise<void> => {
  await until(page, `${what}: list`, () => rowIds(page), [...list])
  await until(page, `${what}: map, labels, trails`, () => map(page), { drawn: sorted(ids), labelled: airborne(ids), trailed: airborne(ids) })
}
// The whole sky on screen, with trails begun. A flight to an aircraft just chosen ends first, or it would go on from here.
const wholeSky = async (page: Page): Promise<void> => {
  await moved(page, 'before the whole sky')
  await on(page, (t) => t.setCamera({ lon: -93.2223, lat: 44.0, heightM: 75_000, headingDeg: 0, pitchDeg: -40 }))
  await advance(page, 6000)
}

acceptance('VIEW-8', 'groups in order, search, group switches and what an empty list says', { samples: 44, browser: true, timeoutMs: 170_000 }, async (check) => {
  let extra: (now: Ms) => PositionReport[] = () => []
  const traffic = skySources((now) => [...sky(now), ...extra(now)])
  const { page } = await openViewer(check, { sources: traffic.sources })
  await wholeSky(page)

  await check.row('P-E04', async () => {
    await until(page, 'the list', async () => (await rows(page)).map(({ id, name, type, height, role }) => [id, name, type, height, role]), [
      [A1, '↓ DAL101', 'A321', '9,400 ft', 'arriving'], [A2, '↓ SWA202', 'B738', '12,000 ft', 'arriving'],
      [D1, '↑ EDV303', 'CRJ9', '11,000 ft', 'departing'], [D2, '↑ DAL404', 'A21N', '17,500 ft', 'departing'],
      [G1, '• N505SP', 'C172', 'ground', 'ground'], [G2, '• DAL606', 'A320', 'ground', 'ground'],
      [P1, '→ UAL707', 'B739', '14,000 ft', 'passing'], [P2, '→ N808ZZ', '', '16,000 ft', 'passing'],
    ])
    check.sample(8)
    // More rows than fit. New ones arrive while someone reads further down with the focus on a row.
    extra = (now) => crowd(now, 40)
    const all = [...LIST, ...Array.from({ length: 40 }, (_, i) => crowdId(i))]
    await until(page, 'with 40 more', () => rowIds(page), all, 5000)
    const list = () => page.evaluate(() => { const box = document.querySelector('#acList')!; return { top: box.scrollTop, room: box.scrollHeight - box.clientHeight } })
    assert.ok((await list()).room > 150, 'the list has to scroll for this')
    await page.evaluate((selector) => (document.querySelector(selector) as HTMLElement).focus({ preventScroll: true }), row(crowdId(4)))
    await page.evaluate(() => { document.querySelector('#acList')!.scrollTop = 90 })
    await advance(page, 4000)
    assert.deepEqual([(await list()).top, await focused(page)], [90, crowdId(4)], 'scroll and focus after a refresh with the same rows')
    check.sample()
    // One lands behind it in the list, and one far above it: the row keeps the focus and stays the Tab stop.
    extra = (now) => crowd(now, 41)
    await until(page, 'one more below', () => rowIds(page), [...all, crowdId(40)], 5000)
    assert.deepEqual([(await list()).top, await focused(page), await tabStops(page, '#acList .row')], [90, crowdId(4), [crowdId(4)]], 'after a new row below')
    extra = (now) => [circling(now, { aircraftId: 'icao:c0ffee', nm: 10, bearing: 300, altBaroFt: 9000, callsign: 'TST50', typeCode: 'A321' }), ...crowd(now, 41)]
    await until(page, 'one more above', () => rowIds(page), [...LIST.slice(0, 6), 'icao:c0ffee', ...all.slice(6), crowdId(40)], 5000)
    assert.deepEqual([await focused(page), await tabStops(page, '#acList .row')], [crowdId(4), [crowdId(4)]], 'after a new row above')
    check.sample(2)
  })
  extra = () => []
  await until(page, 'the extra aircraft have gone', () => rowIds(page), [...LIST], 40_000)

  await check.row('P-E05', async () => {
    const all = sorted(LIST), cases: [string, string[]][] = [
      ['dal', [A1, D2, G2]], ['DAL4', [D2]], ['202wn', [A2]], ['n', [...LIST]], ['b73', [A2, P1]], [' crj9 ', [D1]], ['N808', [P2]],
    ]
    for (const [query, ids] of cases) {
      await fill(page, '#search', query)
      await showsOnly(page, `search "${query}"`, all, ids)
      assert.equal(await shown(page, '#listMsg'), false, `no message with ${ids.length} rows`)
      check.sample()
    }
    // Neither who flies it nor what it is called in words, nor its id, is searched.
    for (const query of ['sample air', 'airbus', 'a0000c']) {
      await fill(page, '#search', query)
      await until(page, `search "${query}"`, () => rowIds(page), [])
      check.sample()
    }
    assert.deepEqual([await text(page, '#n-arr'), await text(page, '#n-dep'), await text(page, '#n-gnd'), await text(page, '#n-air')], ['2', '2', '2', '2'], 'the counts are the airport’s')
    await fill(page, '#search', '')
    await showsOnly(page, 'search cleared', LIST)
    check.sample()
  })

  await check.row('P-E07', async () => {
    await openGroup(page, 'filters')
    const boxes = ['#f-arr', '#f-dep', '#f-gnd', '#f-air', '#f-veh']
    assert.deepEqual(await Promise.all(boxes.map((box) => checked(page, box))), [true, true, true, true, false], 'at the start only vehicles are off')
    const groups: [string, string[]][] = [['#f-arr', [A1, A2]], ['#f-dep', [D1, D2]], ['#f-gnd', [G1, G2]], ['#f-air', [P1, P2]]]
    for (const [box, ids] of groups) {
      await setBox(page, box, false)
      await showsOnly(page, `without ${box}`, LIST.filter((id) => !ids.includes(id)))
      await setBox(page, box, true)
      check.sample()
    }
    await setBox(page, '#f-veh', true)
    await showsOnly(page, 'with vehicles', [...LIST, V1])
    assert.deepEqual((await rows(page)).at(-1), { ...(await rows(page)).at(-1)!, id: V1, name: '▪ OPS9', height: 'ground', role: 'vehicle' })
    await setBox(page, '#f-arr', false)
    await setBox(page, '#f-air', false)
    await showsOnly(page, 'two groups off and vehicles on', [D1, D2, G1, G2, V1])
    assert.equal(await text(page, '#n-arr'), '2', 'a switch does not change the airport’s counts')
    await setBox(page, '#f-arr', true)
    await setBox(page, '#f-air', true)
    await setBox(page, '#f-veh', false)
    await showsOnly(page, 'all back', LIST)
    check.sample(3)
  })

  await check.row('P-E11', async () => {
    const groupBoxes = ['#f-arr', '#f-dep', '#f-gnd', '#f-air'], all = async (to: boolean) => { for (const box of groupBoxes) await setBox(page, box, to) }
    const says = (text: string, action: string, button: string) => until(page, text, () => listMessage(page), { text, action, button })
    const switches = async () => Promise.all([...groupBoxes, '#f-veh'].map((box) => checked(page, box)))

    await fill(page, '#search', 'ZZZZ')
    await says('No aircraft match “ZZZZ”', 'clear-search', 'Clear')
    await click(page, '#listMsg button')
    await until(page, 'cleared', async () => [await value(page, '#search'), await focused(page), await saysOf(page)], ['', '#search', undefined])
    assert.deepEqual(await rowIds(page), [...LIST])
    check.sample(2)

    // Every group off, vehicles too. A search that finds nothing is said first.
    await all(false)
    await says('All groups hidden', 'show-all', 'Show all')
    await fill(page, '#search', 'dal')
    await says('No aircraft match “dal”', 'clear-search', 'Clear')
    await fill(page, '#search', '')
    await says('All groups hidden', 'show-all', 'Show all')
    await click(page, '#listMsg button')
    await showsOnly(page, 'Show all', LIST)
    assert.deepEqual(await switches(), [true, true, true, true, false], 'Show all leaves the vehicles off')
    check.sample(4)

    // Vehicles on and the rest off: a vehicle is a row, so no message. Without it, the message counts the hidden.
    await setBox(page, '#f-veh', true)
    await all(false)
    await until(page, 'only the vehicle', () => rowIds(page), [V1])
    assert.equal(await saysOf(page), undefined)
    traffic.feed.answer = (now) => ({ positions: sky(now).filter(({ aircraftId }) => aircraftId !== V1) })
    await until(page, 'the vehicle has gone', () => saysOf(page), '8 aircraft hidden by the Show filters [show-all]', 40_000)
    await click(page, '#listMsg button')
    await until(page, 'Show all again', () => rowIds(page), [...LIST])
    assert.deepEqual(await switches(), [true, true, true, true, true], 'Show all leaves the vehicles on')
    await setBox(page, '#f-veh', false)
    check.sample(3)

    // A selected aircraft stays in the list, and the list still says that it is otherwise empty.
    await select(page, A1)
    await all(false)
    await until(page, 'pinned', async () => [await rowIds(page), await saysOf(page)], [[A1], 'All groups hidden [show-all]'])
    await click(page, '#listMsg button')
    await until(page, 'all again', () => rowIds(page), [...LIST])
    check.sample(2)

    // The type filter's own two messages.
    await click(page, '#panelClose')
    await click(page, '#tfBtn')
    await fill(page, '#tfSearch', 'B744')
    await press(page, 'Enter', 'Escape')
    await says('No B744 in range right now', 'clear-types', 'Clear type filter') // vehicles are off, and do not matter
    await setBox(page, '#f-veh', true)
    await setBox(page, '#f-gnd', false)
    await says('No B744 in the groups shown right now', 'clear-types', 'Clear type filter')
    await setBox(page, '#f-gnd', true)
    await says('No B744 in range right now', 'clear-types', 'Clear type filter')
    await click(page, '#listMsg button')
    await until(page, 'types cleared', async () => [await rowIds(page), await text(page, '#tfBtn')], [[...LIST], 'Type: Any'])
    await setBox(page, '#f-veh', false)
    check.sample(4)
  })
})

acceptance('VIEW-8', 'before the first data, and when nothing flies', { samples: 5, browser: true }, async (check) => {
  const traffic = skySources()
  traffic.feed.fail = new Error('the feed is down')
  const { page } = await openViewer(check, { sources: traffic.sources })
  await until(page, 'no answer yet', async () => [await listMessage(page), await rowIds(page)], [{ text: 'Waiting for data…', action: undefined, button: undefined }, []])
  assert.deepEqual([await text(page, '#n-arr'), await text(page, '#n-air')], ['–', '–'])
  await advance(page, 12_000)
  assert.equal(await saysOf(page), 'Waiting for data…', 'also once the feeds are known to fail')
  check.sample(2)
  traffic.feed.fail = undefined
  traffic.feed.answer = () => ({ positions: [] })
  await until(page, 'an empty sky', () => listMessage(page), { text: 'No aircraft in range right now.', action: undefined, button: undefined }, 90_000)
  // Nothing in range is said before a search or a filter is blamed.
  await fill(page, '#search', 'dal')
  await holds(page, 'an empty sky and a search', () => saysOf(page), 'No aircraft in range right now.', 2500)
  check.sample(2)
  traffic.feed.answer = (now) => ({ positions: sky(now) })
  await until(page, 'they come', async () => [await rowIds(page), await shown(page, '#listMsg')], [[A1, D2, G2], false], 15_000)
  check.sample()
})

const optionList = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tfList [role=option]')].map((o) =>
  `${o.dataset['kind']} ${o.dataset['kind'] === 'unknown' ? '' : o.dataset['code']}`.trim() + ` ${o.querySelector('.tf-n')?.textContent?.trim()}${o.getAttribute('aria-selected') === 'true' ? ' chosen' : ''}`))
const pick = async (page: Page, query: string): Promise<void> => {
  await fill(page, '#tfSearch', query)
  await press(page, 'Enter')
}

acceptance('VIEW-8', 'the type filter: families, exact types and unknown, the same on map, labels, trails and list', { samples: 50, browser: true, timeoutMs: 170_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: skySources().sources })
  await wholeSky(page)
  await openGroup(page, 'filters')
  const unknown = 'unknown 1'

  await check.row('P-E08', async () => {
    assert.deepEqual([await text(page, '#tfBtn'), await shown(page, '#tfClear'), await shown(page, '#tfPanel'), await shown(page, '#tfNote')], ['Type: Any', false, false, false])
    await click(page, '#tfBtn')
    // What is here now, families first in the catalog's order, then types: the most first, then by code.
    await until(page, 'the options with no query', () => optionList(page), [
      'family A320 3', 'family B737 2', 'family CRJ 1', 'family LIGHT 1', 'type A21N 1', 'type A320 1', 'type A321 1', 'type B738 1', 'type B739 1', 'type C172 1', 'type CRJ9 1', unknown,
    ])
    check.sample(12)
    const searches: [string, string[]][] = [
      ['a321', ['type A321 1', 'type A21N 1']], // the exact code first, then by name; the family's name does not hold it
      ['737', ['family B737 2', 'type B738 1', 'type B739 1', 'type B37M 0', 'type B38M 0', 'type B39M 0', 'type B3XM 0', 'type B734 0', 'type B737 0']],
      ['CRJ', ['family CRJ 1', 'type CRJ9 1', 'type CRJ1 0', 'type CRJ2 0', 'type CRJ7 0', 'type CRJX 0']],
      ['  neo ', ['type A21N 1', 'type A19N 0', 'type A20N 0']], ['unk', [unknown]],
    ]
    for (const [query, options] of searches) {
      await fill(page, '#tfSearch', query)
      await until(page, `options for "${query}"`, () => optionList(page), options)
      check.sample()
    }
    const families: [string, string][] = [
      ['A320', 'Airbus A320 family'], ['B737', 'Boeing 737'], ['A220', 'Airbus A220'], ['CRJ', 'Bombardier CRJ'], ['EJET', 'Embraer E-Jet'], ['ERJ', 'Embraer ERJ'], ['DC9', 'MD-80 / 90 / 717'],
      ['FOKKER', 'Fokker'], ['B757', 'Boeing 757'], ['WIDE', 'Widebodies'], ['TPROP', 'Turboprops'], ['BIZ', 'Business jets'], ['LIGHT', 'Light aircraft'], ['HELI', 'Helicopters'],
    ]
    for (const [code, name] of families) {
      await fill(page, '#tfSearch', name)
      const option = `#tfList [role=option][data-kind=family][data-code="${code}"]`
      await eventually(page, `the family ${name}`, () => text(page, option), (words) => words?.includes(name) === true)
      check.sample()
    }
    await fill(page, '#tfSearch', 'zzz')
    await until(page, 'no such type', async () => [await optionList(page), await text(page, '#tfList')], [[], 'No type or family matches “zzz”'])
    check.sample()

    // Any of the chosen: two exact types, then a family, then the unknown.
    await pick(page, 'crj9')
    await showsOnly(page, 'CRJ9', [D1])
    await pick(page, 'A321')
    await showsOnly(page, 'CRJ9 or A321', [A1, D1]) // not the A21N
    assert.equal(await text(page, '#tfBtn'), 'Type: CRJ9, A321')
    await pick(page, 'Boeing 737')
    await showsOnly(page, 'and the 737 family', [A1, A2, D1, P1])
    assert.equal(await text(page, '#tfBtn'), 'Type: Boeing 737, CRJ9, A321')
    await pick(page, 'unknown')
    await showsOnly(page, 'and the unknown', [A1, A2, D1, P1, P2])
    assert.equal(await text(page, '#tfBtn'), 'Type: Boeing 737, CRJ9 +2')
    check.sample(4)
    // Chosen ones stay on offer, and choosing again takes away.
    await fill(page, '#tfSearch', '')
    assert.deepEqual((await optionList(page)).filter((o) => o.endsWith('chosen')), ['family B737 2 chosen', 'type A321 1 chosen', 'type CRJ9 1 chosen', `${unknown} chosen`])
    await pick(page, 'Boeing 737')
    await pick(page, 'A321')
    await showsOnly(page, 'two taken away', [D1, P2])
    // A type that is not here now can be chosen, and is then offered with 0.
    await pick(page, 'B744')
    await fill(page, '#tfSearch', '')
    assert.ok((await optionList(page)).includes('type B744 0 chosen'))
    await showsOnly(page, 'one more that is not here', [D1, P2])
    // With the mouse; the search box keeps the focus.
    await click(page, '#tfList [role=option][data-kind=type][data-code=B744]')
    await click(page, '#tfList [role=option][data-kind=unknown]')
    await showsOnly(page, 'by mouse', [D1])
    assert.equal(await focused(page), '#tfSearch')
    check.sample(4)
    await click(page, '#tfClear')
    await until(page, 'cleared', async () => [await text(page, '#tfBtn'), await shown(page, '#tfClear')], ['Type: Any', false])
    await showsOnly(page, 'all types again', LIST)
    check.sample()
  })

  await check.row('P-E09', async () => {
    // Groups and types together: both must let it through. A vehicle has no type to filter by.
    if (!(await shown(page, '#tfPanel'))) await click(page, '#tfBtn')
    await pick(page, 'airbus a320 family')
    await showsOnly(page, 'A320 family', [A1, D2, G2])
    await setBox(page, '#f-arr', false)
    await showsOnly(page, 'A320 family, no arrivals', [D2, G2])
    await setBox(page, '#f-veh', true)
    await showsOnly(page, 'vehicles ignore the type filter', [D2, G2, V1])
    assert.equal(await text(page, '#tfNote'), '2 of 8 aircraft shown', 'vehicles are not counted')
    await setBox(page, '#f-veh', false)
    await setBox(page, '#f-arr', true)
    check.sample(4)
  })

  await check.row('P-E10', async () => {
    await showsOnly(page, 'A320 family again', [A1, D2, G2])
    const chip = () => page.evaluate(() => { const el = document.querySelector('#typeChip'); return el && !(el as HTMLElement).hidden ? [...el.childNodes].map((n) => n.textContent?.trim()).filter(Boolean) : [] })
    await until(page, 'the chip and the note', async () => [await chip(), await text(page, '#tfNote')], [['Type filter: Airbus A320 family · 3 of 8 shown', 'Clear'], '3 of 8 aircraft shown'])
    assert.ok(await shown(page, '#tfClear'))
    assert.deepEqual([await text(page, '#n-arr'), await text(page, '#n-dep'), await text(page, '#n-gnd'), await text(page, '#n-air')], ['2', '2', '2', '2'], 'the airport’s counts stay')
    check.sample(2)
    // Selected first, filtered out after: it stays, and says so.
    await select(page, D2)
    await wholeSky(page) // choosing it in the list flies there
    assert.equal(await shown(page, '#pBadge'), false)
    await setBox(page, '#f-dep', false)
    await showsOnly(page, 'the selected one stays', [A1, D2, G2])
    const mine = async () => (await rows(page)).find(({ id }) => id === D2)!
    assert.deepEqual([(await mine()).hiddenBy, (await mine()).name], ['group', '↑ DAL404 (filtered out)'])
    assert.match((await mine()).label, /filtered out by the group filter/)
    assert.equal(await text(page, '#pBadge'), 'Filtered out')
    await until(page, 'it is not counted as shown', () => text(page, '#tfNote'), '2 of 8 aircraft shown')
    check.sample(3)
    // By type: the list says which filter it is.
    await setBox(page, '#f-dep', true)
    await until(page, 'no longer filtered out', async () => [(await mine()).hiddenBy, await shown(page, '#pBadge')], ['', false])
    if (!(await shown(page, '#tfPanel'))) await click(page, '#tfBtn')
    await pick(page, 'airbus a320 family')
    await pick(page, 'crj9')
    await showsOnly(page, 'CRJ9 and the selected A21N', [D1, D2])
    assert.deepEqual([(await mine()).hiddenBy, await text(page, '#pBadge')], ['type', 'Filtered out'])
    assert.match((await mine()).label, /filtered out by the aircraft-type filter/)
    await click(page, '#panelClose')
    await showsOnly(page, 'no longer selected', [D1])
    check.sample(3)
    await click(page, '#typeChip button')
    await until(page, 'cleared by the chip', async () => [await chip(), await text(page, '#tfBtn'), await shown(page, '#tfNote')], [[], 'Type: Any', false])
    await showsOnly(page, 'all again', LIST)
    check.sample()
  })
})

acceptance('VIEW-8', 'largest and smallest by real length', { samples: 15, browser: true }, async (check) => {
  // The aircraft of scripts/qa-size.mjs, and one whose report is just not old. Old means over 20 s.
  const id = (i: number): AircraftId => `icao:abc00${i}`
  const field = (now: Ms, i: number, more: Partial<PositionReport>): PositionReport => standing(now, { aircraftId: id(i), nm: 0.15 + i * 0.1, bearing: 60 + i * 8, callsign: `TEST${i}`, ...more })
  const traffic = (now: Ms): PositionReport[] => [
    field(now, 0, { typeCode: 'B744' }), field(now, 1, { typeCode: 'C172', category: 'A1' }), field(now, 2, { typeCode: 'ZZZZ' }),
    { ...field(now, 3, { typeCode: 'B748' }), observedAt: now - 22 * SEC }, circling(now, { aircraftId: id(4), nm: 14, bearing: 30, altBaroFt: 3800, callsign: 'TEST4', typeCode: 'A388' }),
    standing(now, { aircraftId: id(5), nm: 3.6, bearing: 90, callsign: 'TEST5', typeCode: 'B748' }), // on the ground, but not at this airport
    field(now, 6, { typeCode: 'G2CA', category: 'A7' }), field(now, 7, { typeCode: 'C172', category: 'C1' }), { ...field(now, 8, { typeCode: 'A320' }), observedAt: now - 17 * SEC },
  ]
  const { page } = await openViewer(check, { sources: skySources(traffic, () => []).sources })
  const groupOrder = [0, 1, 2, 3, 6, 8, 5, 4].map(id) // on the ground by distance, then the one that passes
  const sort = (by: string) => click(page, `.list-sort button[data-sort="${by}"]`)
  const sortedBy = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.list-sort button[aria-pressed="true"]')].map((b) => b.dataset['sort']))
  const heights = async () => (await rows(page)).map(({ height }) => height)
  await check.row('P-E06', async () => {
    await until(page, 'by group', () => rowIds(page), groupOrder, 5000)
    assert.deepEqual([await sortedBy(), await shown(page, '#sizeOptions')], [['group'], false])
    assert.equal(await attribute(page, '#acList', 'aria-label'), 'Aircraft, nearest first within each group')
    check.sample(2)

    await sort('largest')
    await until(page, 'largest first', () => rowIds(page), [0, 8, 1, 2, 6, 3].map(id))
    assert.deepEqual(await heights(), ['232 ft', '123 ft', '27 ft', '—', '—', 'Stale']) // 70.7, 37.6 and 8.3 m
    assert.deepEqual([await sortedBy(), await shown(page, '#sizeOptions'), await checked(page, '#groundOnly')], [['largest'], true, true])
    assert.deepEqual((await rows(page)).filter(({ stale }) => stale).map((r) => r.id), [id(3)])
    assert.match((await attribute(page, '#acList', 'aria-label')) ?? '', /largest first/)
    check.sample(3)
    await sort('smallest')
    await until(page, 'smallest first: unknown and old stay last', () => rowIds(page), [1, 8, 0, 2, 6, 3].map(id))
    check.sample()

    await press(page, 'Tab') // off the button, so that the next key goes where it is sent
    await focus(page, '#search')
    await press(page, 'ArrowDown', 'Enter')
    await until(page, 'the smallest is selected', async () => [await panelId(page), await fieldsOf(page, 'length', 'wingspan')], [id(1), ['27 ft', '36 ft']])
    await click(page, '#panelClose')
    check.sample()

    await fill(page, '#search', 'ZZZZ')
    await until(page, 'only an unknown size', async () => [await rowIds(page), await listMessage(page)], [[id(2)], { text: 'No current planes with known lengths.', action: undefined, button: undefined }])
    await fill(page, '#search', 'TEST3')
    await until(page, 'only an old report', async () => [await rowIds(page), await saysOf(page)], [[id(3)], 'No current planes with known lengths.'])
    await fill(page, '#search', 'A388')
    await until(page, 'only one in the air', async () => [await rowIds(page), await listMessage(page)],
      [[], { text: 'No matching aircraft on the MSP surface.', action: 'include-all', button: 'Include all traffic' }])
    await click(page, '#listMsg button')
    await until(page, 'all traffic', async () => [await rowIds(page), await checked(page, '#groundOnly'), await shown(page, '#listMsg')], [[id(4)], false, false])
    check.sample(4)
    await fill(page, '#search', '')
    await sort('largest')
    await until(page, 'the longest of all is not at the airport', () => rowIds(page), [5, 4, 0, 8, 1, 2, 6, 3].map(id))
    assert.deepEqual((await heights()).slice(0, 2), ['250 ft', '239 ft']) // 76.3 and 72.7 m
    check.sample()

    // A selected one that a filter hides goes last, whatever its size.
    await openGroup(page, 'filters')
    await select(page, id(4))
    await setBox(page, '#f-air', false)
    await until(page, 'filtered out last', () => rowIds(page), [5, 0, 8, 1, 2, 6, 3, 4].map(id))
    await setBox(page, '#f-air', true)
    await click(page, '#panelClose')
    await setBox(page, '#groundOnly', true)
    await until(page, 'ground only again', () => rowIds(page), [0, 8, 1, 2, 6, 3].map(id))
    check.sample(2)
    // Choosing another order starts at the top of the list.
    await sort('group')
    await until(page, 'by group again', async () => [await rowIds(page), await shown(page, '#sizeOptions'), (await rows(page))[0]!.height], [groupOrder, false, 'ground'])
    check.sample()
  })
})
const fieldsOf = async (page: Page, ...names: string[]): Promise<(string | undefined)[]> => { const all = await fields(page); return names.map((name) => all[name]) }

acceptance('VIEW-8', 'the details panel, trails, stems, streaks and the layer switches', { samples: 40, browser: true, timeoutMs: 170_000 }, async (check) => {
  const TAXI = 'icao:a00020', BARE = 'icao:a00021'
  const { page } = await openViewer(check, { sources: skySources((now) => [
    ...sky(now), rolling(now, { aircraftId: TAXI, nm: 0.3, bearing: 45, heading: 90, groundSpeedKt: 12, callsign: 'DAL808', typeCode: 'A320' }),
    circling(now, { aircraftId: BARE, nm: 21, bearing: 120, altBaroFt: 13_000 }), // no name of any kind
  ], skyRows).sources })
  await wholeSky(page)

  await check.row('P-E02', async () => {
    await select(page, A1)
    await advance(page, 1000)
    const all = await fields(page)
    // Old js/ui/panel.js:73-93. Gate has its own line now. Runway, estimate and note do not apply here.
    assert.deepEqual(Object.keys(all), ['status', 'role', 'schedule', 'gate', 'altitude', 'speed', 'length', 'wingspan', 'heading', 'rate', 'squawk', 'distance', 'age', 'source'])
    const dt = (name: string) => page.evaluate((name) => document.querySelector(`#pFields dd[data-field="${name}"]`)?.previousElementSibling?.textContent?.trim(), name)
    assert.equal(await dt('altitude'), 'Pressure altitude') // there is no weather report to correct it with
    assert.deepEqual(['status', 'gate', 'altitude', 'speed', 'length', 'wingspan', 'rate', 'squawk', 'distance'].map((name) => all[name]),
      ['Airborne · level', 'T1C3', '9,400 ft', '250 kt', '146 ft', '117 ft', '0 fpm', '4512', '12.0 nm']) // an A321: 44.5 m and 35.8 m
    assert.match(all['role']!, /^Arriving at MSP.*per the MSP flight schedule$/)
    assert.match(all['schedule']!, /On Time · gate T1C3 · read \d+ s ago$/)
    assert.match(all['age']!, /^\d\.\d s$/)
    assert.ok(Number.parseFloat(all['age']!) <= 3, all['age'])
    assert.match(all['source']!, /ADS-B/)
    assert.match(all['source']!, /A0000C/i)
    const track = await on(page, (t, id) => t.aircraft(id)?.headingDeg, A1 as AircraftId)
    assert.match(all['heading']!, /^\d+°$/)
    nearAngle(Number.parseInt(all['heading']!), track!, 3, 'the heading')
    check.sample(14)
    assert.deepEqual([await text(page, '#pCallsign'), await text(page, '#pSub')], ['DAL101', 'N101DX · A321 · AIRBUS A-321 · SAMPLE AIR'])
    assert.match((await text(page, '#pRoute')) ?? '', /^SEA → MSP/)
    // Above everything else the status, then the route: the reading order of the panel.
    assert.ok(await page.evaluate(() => {
      const route = document.querySelector('#pRoute')!, altitude = document.querySelector('#pFields dd[data-field=altitude]')!
      return !!(route.compareDocumentPosition(altitude) & Node.DOCUMENT_POSITION_FOLLOWING)
    }), 'the route comes before the numbers')
    for (const name of ['altitude', 'speed', 'squawk', 'gate']) assert.match((await attribute(page, `#pFields dd[data-field=${name}]`, 'title')) ?? '', / ago/, `${name} says how old it is`)
    assert.match((await attribute(page, '#pFields dd[data-field=squawk]', 'title')) ?? '', /sample-feed/, 'and who said it')
    assert.match((await attribute(page, '#pFields dd[data-field=gate]', 'title')) ?? '', /sample-listing/)
    check.sample(6)

    // On the ground: no direction, no rate; the small one's own size.
    await select(page, G1)
    const small = await eventually(page, 'the C172', () => fields(page), (f) => f['length'] === '27 ft')
    assert.deepEqual([small['status'], small['role'], small['altitude'], small['rate'], small['wingspan'], small['squawk'], small['speed']], ['On the ground · stopped', undefined, 'ground', '—', '36 ft', '—', '0 kt'])
    assert.equal(await dt('altitude'), 'Altitude')
    assert.equal(await text(page, '#pCallsign'), 'N505SP')
    check.sample(2)
    // Nothing known but where it is.
    await select(page, BARE)
    const bare = await eventually(page, 'the one with no name', () => fields(page), (f) => f['altitude'] === '13,000 ft')
    assert.deepEqual([bare['length'], bare['wingspan'], bare['gate'] === 'T1C3'], [undefined, undefined, false])
    assert.deepEqual([(await text(page, '#pCallsign'))?.toUpperCase(), await text(page, '#pSub')], ['A00021', 'No registration data'])
    // A vehicle has no direction and no listing.
    await openGroup(page, 'filters')
    await setBox(page, '#f-veh', true)
    await until(page, 'the vehicle is listed', async () => (await rowIds(page)).includes(V1), true)
    await select(page, V1)
    const vehicle = await eventually(page, 'the vehicle', () => fields(page), (f) => f['status'] === 'Ground vehicle')
    assert.deepEqual([vehicle['role'], vehicle['schedule'], vehicle['gate'], vehicle['length']], [undefined, undefined, undefined, undefined])
    await setBox(page, '#f-veh', false)
    await click(page, '#panelClose')
    await until(page, 'closed', () => shown(page, '#panel'), false)
    check.sample(2)
  })

  await check.row('P-E12', async () => {
    await wholeSky(page)
    await openGroup(page, 'layers')
    assert.deepEqual(await Promise.all(['#lyLabels', '#lyTrails', '#lyStems', '#lyTaxi'].map((box) => checked(page, box))), [true, true, true, true])
    const seen = () => on(page, (t, ids) => {
      const all = ids.map((id) => t.aircraft(id as `icao:${string}`))
      return { labels: all.filter((a) => (a?.label?.opacity ?? 0) > 0).length, trails: all.filter((a) => a?.trail).length, stems: all.filter((a) => a?.stem).length }
    }, [...AIRBORNE])
    const everything = { labels: 6, trails: 6, stems: 6 }
    await until(page, 'all on', seen, everything)
    for (const [box, off] of [['#lyLabels', { labels: 0 }], ['#lyTrails', { trails: 0 }], ['#lyStems', { stems: 0 }]] as const) {
      await setBox(page, box, false)
      await until(page, `${box} off, and nothing else`, seen, { ...everything, ...off })
      await setBox(page, box, true)
      await until(page, `${box} on`, seen, everything)
      check.sample()
    }
    // The selected one keeps its label and its trail.
    await select(page, A1)
    await wholeSky(page)
    await setBox(page, '#lyLabels', false)
    await setBox(page, '#lyTrails', false)
    await until(page, 'the selected one keeps both', () => on(page, (t, ids) => ids.map((id) => { const a = t.aircraft(id as `icao:${string}`); return [(a?.label?.opacity ?? 0) > 0, !!a?.trail] }), [A1, A2]), [[true, true], [false, false]])
    await setBox(page, '#lyLabels', true)
    await setBox(page, '#lyTrails', true)
    await click(page, '#panelClose')
    check.sample()
    // Taxi lines, taxiway and runway signs, and gate names go together. Straight down from between a runway's
    // threshold and the gate nearest to it, 300 m away, so that some of each are in view.
    const threshold = kmsp().runwayEnds.find(({ name }) => name === '30R')!.threshold, gate = kmsp().geometry.gates.find(({ ref }) => ref === 'B16')!.at
    await on(page, (t, [lon, lat]) => t.setCamera({ lon, lat, heightM: 700, headingDeg: 0, pitchDeg: -90 }), [(threshold[0] + gate[0]) / 2, (threshold[1] + gate[1]) / 2] as const)
    const surface = () => on(page, (t) => Object.fromEntries(['taxi-line', 'gate', 'sign-taxiway', 'sign-runway', 'ring'].map((kind) => [kind, t.placed(kind).some((p) => p.shown)])))
    await until(page, 'lines, gates and signs', surface, { 'taxi-line': true, gate: true, 'sign-taxiway': true, 'sign-runway': true, ring: false }, 5000)
    await setBox(page, '#lyTaxi', false)
    await until(page, 'none of them', surface, { 'taxi-line': false, gate: false, 'sign-taxiway': false, 'sign-runway': false, ring: false })
    await until(page, 'nor a label left over', () => on(page, (t) => t.labels().filter(({ kind, opacity }) => ['gate', 'taxiway', 'runway'].includes(kind) && opacity > 0).length), 0)
    await setBox(page, '#lyTaxi', true)
    await until(page, 'back', surface, { 'taxi-line': true, gate: true, 'sign-taxiway': true, 'sign-runway': true, ring: false })
    check.sample(3)
  })

  const lines = (ids: string[]) => on(page, (t, ids) => Object.fromEntries(ids.map((id) => { const a = t.aircraft(id as `icao:${string}`); return [id, [!!a?.trail, a?.stem === true, a?.streak === true]] })), ids)
  await check.row('P-C14', async () => {
    const flying = [...AIRBORNE]
    await wholeSky(page)
    // In the air a trail and a stem down to the ground; on the ground neither, and a short streak only for what moves.
    await until(page, 'trails and stems in the air', () => lines([...flying, G1, G2]), Object.fromEntries([...flying.map((id) => [id, [true, true, false]]), [G1, [false, false, false]], [G2, [false, false, false]]]))
    check.sample(8)
    const camera = (rangeM: number) => on(page, (t, [id, rangeM]) => t.lookAt(id, { headingDeg: 0, pitchDeg: -45, rangeM }), [TAXI, rangeM] as const)
    await camera(1200)
    await until(page, 'a taxiing aircraft leaves a streak', () => lines([TAXI, G2]), { [TAXI]: [false, false, true], [G2]: [false, false, false] })
    await camera(7500)
    await until(page, 'also from 7.5 km', () => lines([TAXI]), { [TAXI]: [false, false, true] })
    await camera(8500)
    await until(page, 'not from 8.5 km', () => lines([TAXI]), { [TAXI]: [false, false, false] })
    check.sample(3)
    // A trail holds 8 minutes. The clock runs coarsely here: only its length matters.
    const oldest = () => on(page, (t, id) => t.aircraft(id)?.trail?.oldestMs ?? 0, A1 as AircraftId)
    const first = await oldest()
    await advance(page, 60_000, { frameMs: 200, serverStepMs: 1000 })
    near(await oldest(), first + 60_000, 3000, 'a minute later its first point is a minute older')
    await advance(page, 8 * MIN, { frameMs: 500, serverStepMs: 1000 })
    near(await oldest(), 8 * MIN, 6000, 'then the oldest points go')
    check.sample(2)
  })
})

acceptance('VIEW-8', 'the offer when nothing arrives or departs', { samples: 13, browser: true, step: 6, timeoutMs: 200_000 }, async (check) => {
  const open = await startBrowser(check)
  const still = (now: Ms): PositionReport[] => sky(now).filter(({ aircraftId }) => ['ground', 'passing'].includes(ROLE_OF[aircraftId]!))
  const offer = async (page: Page) => await shown(page, '#quietChip') ? { offer: await attribute(page, '#quietChip', 'data-offer'), button: await text(page, '#quietChip button') } : undefined
  const RUSH = { offer: 'simulated-rush', button: 'Simulated rush (synthetic)' }
  // `count` movements, one in each ten minutes from 16:05Z: 10:05 at the airport.
  const recorded = (from: Ms, count: number) => recording(from, from + 115 * MIN, Array.from({ length: count }, (_, i) => (
    { aircraftId: `icao:c0010${i}` as AircraftId, direction: i % 2 ? 'departure' as const : 'arrival' as const, t: from + (5 + 10 * i) * MIN, callsign: `DAL1${i}` })), 10 * SEC)

  await check.row('P-E13', async () => {
    // Noon. Five movements in the last three hours are offered, four are not.
    const from = START - 2 * 60 * MIN
    for (const count of [4, 5]) {
      const traffic = skySources(still, () => [])
      const server = await serve(check, { sources: traffic.sources, history: recorded(from, count) })
      const { page } = await open(server)
      await advance(page, 2000)
      if (count === 4) assert.equal(await offer(page), undefined, 'four movements at noon')
      else {
        const busy = { offer: 'busy-hour', button: 'Replay 10:00–11:00 (5 movements)' }
        await until(page, 'five movements', () => offer(page), busy)
        // One arrival is enough to take it away.
        traffic.feed.answer = (now) => ({ positions: sky(now) })
        traffic.listing.answer = () => ({ schedule: skyRows() })
        await until(page, 'with arrivals', () => offer(page), undefined, 5000)
        traffic.feed.answer = (now) => ({ positions: still(now) })
        await until(page, 'they have gone', () => offer(page), busy, 45_000)
        await click(page, '#quietChip button')
        await until(page, 'it opens at 30x', async () => [await shown(page, '#timeline'), await attribute(page, '#timeline', 'data-rate')], [true, '30'], 6000)
        near(Number(await attribute(page, '#timeline', 'data-at')), from, 4 * MIN, 'it starts with that hour')
        assert.equal(await shown(page, '#quietChip'), false, 'no offer during a replay')
        check.sample(4)
      }
      await page.context().close()
      check.sample()
    }
    // Midnight, with five movements before: the real hour is offered, not the made-up one. 06:00Z is 00:00 there.
    const midnight = Date.UTC(2026, 0, 16, 6)
    const late = await open(await serve(check, { startMs: midnight, sources: skySources(still, () => []).sources, history: recorded(midnight - 2 * 60 * MIN, 5) }))
    await until(late.page, 'a real hour before a made-up one', () => offer(late.page), { offer: 'busy-hour', button: 'Replay 22:00–23:00 (5 movements)' })
    await late.page.context().close()
    check.sample()

    // Without a recording: the made-up rush, from 22:00 to 06:30 only.
    const evening = await open(await serve(check, { startMs: Date.UTC(2026, 0, 16, 3, 59, 40), sources: skySources(still, () => []).sources }))
    assert.equal(await offer(evening.page), undefined, '21:59:40')
    await advance(evening.page, 15_000)
    assert.equal(await offer(evening.page), undefined, '21:59:55')
    await until(evening.page, '22:00', () => offer(evening.page), RUSH, 7000)
    await click(evening.page, '#quietChip button')
    await on(evening.page, (t) => t.settled()) // the server makes the rush in real time, not in held time
    await until(evening.page, 'the rush at 10x, badged', async () => [await attribute(evening.page, '#timeline', 'data-rate'), await attribute(evening.page, '#replayBadge', 'data-simulated') !== undefined, (await text(evening.page, '#replayBadge'))?.startsWith('SIMULATED REPLAY')],
      ['10', true, true], 8000)
    await evening.page.context().close()
    check.sample(4)

    // The night's end, over an empty sky: the list offers the same.
    const morning = await open(await serve(check, { startMs: Date.UTC(2026, 0, 16, 12, 29, 40), sources: skySources(() => [], () => []).sources }))
    await until(morning.page, '06:29', async () => [await offer(morning.page), await saysOf(morning.page)], [RUSH, 'No aircraft in range right now. [quiet-offer]'])
    await until(morning.page, '06:30', async () => [await offer(morning.page), await saysOf(morning.page)], [undefined, 'No aircraft in range right now.'], 25_000)
    check.sample(2)
  })
})
