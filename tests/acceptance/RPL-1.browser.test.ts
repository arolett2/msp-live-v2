// RPL-1 on the page: opening, speeds, the end, seeking over the edges of the 30 min pieces, trails, runways, filters, clips,
// and back to live. All traffic is invented. The rules alone are in RPL-1.test.ts; keys of the timeline in VIEW-10.
import assert from 'node:assert/strict'
import type { AircraftId, Ms, RecordedAircraft } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import { HOUR, MIN, NM, SEC, START, accepted, engineSays, move } from '../fixtures/resolving.ts'
import { A1, D1, G1, P1, advance, attribute, click, doing, eventually, field, focus, holds, kmsp, near, on, openGroup, openViewer, panelId, press, pressed, recording, rows, select, setBox, shown, sky, text, until } from '../fixtures/page.ts'
import type { Recorded, Viewer } from '../fixtures/page.ts'
import { address, bar, clipboard, flightRows, followed, isOpen, listen, listings, live, openSearch, pause, pieces, playClip, playhead, replaying, settled, skip, still } from '../fixtures/replaying.ts'

const FROM = START - 170 * MIN, TO = START - 10 * MIN // 09:10 to 11:50 at the airport, over two hour files
const PARKED: AircraftId = 'icao:c00001', LOOPS: AircraftId = 'icao:c00009', LANDS: AircraftId = 'icao:c00101', LEAVES: AircraftId = 'icao:c00102'
const LANDED = START - 100 * MIN, LEFT = START - 45 * MIN
const EDGES = [START - 2 * HOUR, START - 90 * MIN, START - HOUR] // of the pieces: on the half hours
const RUNWAY_SINCE = START - 80 * MIN
// The parked aircraft changes its callsign exactly at the edge of a piece, then back in the middle of one, 90 s later at another.
const callsignAt = (t: Ms): string => (t < EDGES[1]! ? 'DAL900' : t < EDGES[1]! + 15 * MIN ? 'DAL901' : t < EDGES[2]! ? 'DAL900' : 'DAL902')
const clockWords = (t: Ms): string => new Date(t - 6 * HOUR).toISOString().slice(11, 16) // Minneapolis in January
// One movement in some of the ten minutes, besides the two that are looked at.
const EXTRA = [START - 150 * MIN, START - 141 * MIN, START - 132 * MIN, START - 63 * MIN].map((t, i) => ({ aircraftId: `icao:c0020${i}` as AircraftId, direction: i === 1 ? 'departure' as const : 'arrival' as const, t, callsign: `SWA20${i}` }))
const recorded = (): Recorded => {
  const it = recording(FROM, TO, [{ aircraftId: LANDS, direction: 'arrival', t: LANDED, callsign: 'DAL511', registration: 'N511DL' }, { aircraftId: LEAVES, direction: 'departure', t: LEFT, callsign: 'SWA612', registration: 'N612WN', typeCode: 'B738' }, ...EXTRA])
  for (const frame of it.frames) {
    const { t } = frame
    if (t < RUNWAY_SINCE) frame.runwaysInUse = []
    const { callsign, ...identity } = frame.aircraft[0]!.identity
    frame.aircraft[0] = { ...frame.aircraft[0]!, identity: { ...identity, callsign: { ...callsign!, value: callsignAt(t), asOf: t } } }
    // Round and round at 12,000 ft for the whole recording.
    const bearing = ((t - FROM) / HOUR) * (250 / 12) * (180 / Math.PI)
    const loops: RecordedAircraft = {
      aircraftId: LOOPS, kind: 'jet', identity: { callsign: { ...callsign!, value: 'UAL77', asOf: FROM }, typeCode: { ...callsign!, value: 'A320', asOf: FROM } },
      position: accepted(t - 500, move(kmsp().center, bearing, 12 * NM), { receivedAt: t, altBaroFt: 12_000, groundSpeedKt: 250, trackDeg: (bearing + 90) % 360 }), status: engineSays('passing', 'level', FROM),
    }
    frame.aircraft.push(loops)
  }
  return it
}
const badge = (page: Page) => text(page, '#replayBadge')
const pressReplay = async (page: Page): Promise<void> => { await openGroup(page, 'demos'); await click(page, '#btnReplay') }
const setRate = async (page: Page, rate: number): Promise<void> => {
  await click(page, `#tlRates button[data-rate="${rate}"]`)
  await until(page, `${rate}x`, () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tlRates button[aria-pressed="true"]')].map((b) => b.dataset['rate'])), [String(rate)])
}
// Drags on the drawn bar to where `t` is, and says where that is exactly: one pixel is some 15 s.
const dragTo = async (page: Page, t: Ms): Promise<Ms> => {
  const box = await page.evaluate(() => { const { left, top, width, height } = document.querySelector('#tlHist')!.getBoundingClientRect(); return { left, top, width, height } }), { from, to } = (await bar(page))!
  const x = Math.round(box.left + ((t - from) / (to - from)) * box.width), y = box.top + box.height / 2
  await doing('drag on the timeline', (async () => { await page.mouse.move(box.left + box.width * 0.9, y); await page.mouse.down(); await page.mouse.move((x + box.left + box.width) / 2, y); await page.mouse.move(x, y); await page.mouse.up() })())
  const want = from + ((x - box.left) / box.width) * (to - from)
  await eventually(page, 'the playhead is where it was dropped', () => bar(page), (it) => it !== undefined && !it.loading && Math.abs(it.at - want) <= (to - from) / box.width + 2 * SEC * it.rate, 8000)
  await settled(page)
  return want
}

acceptance('RPL-1', 'opens, plays at each speed, seeks, stops at the end, plays again, and goes back to live', { browser: true, samples: 41, timeoutMs: 230_000 }, async (check) => {
  const recordedTraffic = recorded(), viewer = await openViewer(check, { sources: [live().source, listings()], history: recordedTraffic }, { timeZone: 'Asia/Tokyo' }), { page } = viewer, asked = listen(page)
  await until(page, 'live traffic, some of it arriving', async () => Number(await text(page, '#n-arr')) > 0, true, 5000)
  await check.row('P-G02', async () => {
    await pressReplay(page)
    const it = await replaying(page, 'the button')
    near(it.at, TO - 30 * MIN, 45 * SEC, 'some traffic is arriving now: it opens 30 min before the end')
    assert.deepEqual([it.from, it.to, it.rate, it.playing], [FROM, TO, 30, true]); check.sample(2)
  })
  await check.row('P-G06', async () => {
    await until(page, 'the page says it is a replay', async () => [(await badge(page))?.replace(/\d\d:\d\d/, 'T').replace(/ CST/, ''), await attribute(page, '#status', 'data-level'), await text(page, '#status'), await pressed(page, '#btnReplay'), await page.evaluate(() => document.body.classList.contains('replaying')), await shown(page, '#simChip')],
      ['REPLAY · T · 30x', 'replay', 'Replay · recorded traffic, not live', true, true, false])
    const simulated = await attribute(page, '#replayBadge', 'data-simulated')
    assert.ok(simulated === undefined || simulated === 'false'); check.sample()
    // Recorded aircraft in place of live ones; the callsign that is listed today gets no gate and no city.
    const ids = await on(page, (t) => t.ids())
    assert.ok(ids.includes(PARKED) && ids.includes(LOOPS) && ![A1, D1, G1, P1].some((id) => ids.includes(id as AircraftId)), `only recorded aircraft: ${ids.join()}`); check.sample()
    await select(page, PARKED)
    await advance(page, 500)
    assert.ok([undefined, 'No flight schedule in a replay'].includes(await field(page, 'schedule')), await field(page, 'schedule'))
    assert.ok([undefined, '', '—', 'not recorded'].includes(await field(page, 'gate')), `gate: ${await field(page, 'gate')}`)
    assert.ok(!/→/.test((await text(page, '#pRoute')) ?? ''), 'no route'); check.sample()
  })

  await check.row('P-G01', async () => {
    for (const rate of [1, 10, 30, 60]) {
      await setRate(page, rate)
      const before = await playhead(page)
      await advance(page, 2000)
      near(await playhead(page) - before, 2000 * rate, 20 * rate + 1, `2 s at ${rate}x`)
      await until(page, 'the badge says so', async () => (await badge(page))?.endsWith(` · ${rate}x`), true); check.sample()
    }
    assert.equal(await attribute(page, '#tlPlay', 'aria-label'), 'Pause')
    await click(page, '#tlPlay')
    await until(page, 'paused', async () => [(await bar(page))?.playing, await attribute(page, '#tlPlay', 'aria-label'), (await badge(page))?.endsWith(' · paused')], [false, 'Play', true])
    await holds(page, 'the playhead stands', () => playhead(page), await playhead(page), 3000)
    await click(page, '#tlPlay')
    await until(page, 'plays on', async () => (await bar(page))?.playing, true)
    const before = await playhead(page)
    await advance(page, 1000)
    near(await playhead(page) - before, 60 * SEC, 1300, 'at the same speed'); check.sample(2)
  })

  await check.row('P-G03', async () => {
    await pause(page)
    const drawn = await page.evaluate(() => { const { buckets, marks, arrivals, departures } = document.querySelector<HTMLElement>('#tlHist')!.dataset; return { buckets: JSON.parse(buckets ?? '[]') as number[][], marks: JSON.parse(marks ?? '[]') as number[], arrivals, departures } })
    // Counted here from the recording: each ten minutes with its landings, take-offs and most aircraft in one frame.
    const { frames, movements } = recordedTraffic, tens = new Map<Ms, [number, number, number]>()
    const ten = (t: Ms) => { const key = Math.floor(t / (10 * MIN)) * 10 * MIN; if (!tens.has(key)) tens.set(key, [0, 0, 0]); return tens.get(key)! }
    for (const { t, aircraft } of frames) ten(t)[2] = Math.max(ten(t)[2], aircraft.length)
    for (const { t, direction } of movements) ten(t)[direction === 'arrival' ? 0 : 1]++
    assert.deepEqual(drawn.buckets, [...tens].map(([t, counts]) => [t, ...counts])); assert.deepEqual([drawn.arrivals, drawn.departures], ['4', '2']); check.sample(2)
    assert.ok(drawn.marks.length >= 2 && drawn.marks.every((t) => t >= FROM && t <= TO && t % (10 * MIN) === 0), `clock marks: ${drawn.marks.join()}`); check.sample()
    for (const t of [LANDED, LEFT, FROM + 5 * MIN]) {
      const at = await dragTo(page, t)
      assert.equal((await bar(page))!.playing, false, 'seeking does not start it')
      await until(page, 'the time at the airport, not at the viewer', async () => (await text(page, '#tlTime'))?.startsWith(clockWords((await bar(page))!.at)), true)
      near((await bar(page))!.at, at, 20 * SEC, 'where it was dropped'); check.sample()
    }
    assert.match((await text(page, '#tlRange')) ?? '', /^09:10\s?[–-]\s?11:50/); check.sample()
  })

  await check.row('P-G01', async () => {
    await dragTo(page, TO - 3 * MIN)
    await setRate(page, 60)
    await click(page, '#tlPlay')
    await until(page, 'it stops at the end', async () => { const it = await bar(page); return [it?.playing, it?.at, (await badge(page))?.endsWith(' · end of recording')] }, [false, TO, true], 8000)
    await holds(page, 'and stays there', () => playhead(page), TO, 2000)
    assert.ok((await on(page, (t) => t.ids())).includes(PARKED), 'with its last picture'); check.sample(2)
    await setRate(page, 1)
    await click(page, '#tlPlay')
    await eventually(page, 'play again: from 30 min before the end', () => bar(page), (it) => it !== undefined && it.playing && !it.loading && it.at >= TO - 30 * MIN && it.at < TO - 30 * MIN + 10 * SEC, 8000)
    assert.ok(!(await badge(page))!.includes('end of recording')); check.sample(2)
  })
  // A recorded aircraft causes no lookup.
  assert.deepEqual(asked.filter(({ url }) => url.pathname.startsWith('/api/v1/flights/')).map(({ url }) => url.pathname), []); check.sample()

  // Live again: at once, with what has come meanwhile.
  await skip(page, 30 * SEC)
  await press(page, 'Escape', 'Escape')
  if (await shown(page, '#timeline')) await click(page, '#tlLive')
  await until(page, 'live', async () => [await shown(page, '#timeline'), await shown(page, '#replayBadge'), await pressed(page, '#btnReplay'), await page.evaluate(() => document.body.classList.contains('replaying'))], [false, false, false, false], 500)
  const now = await on(page, (t) => ({ ids: [...t.ids()].sort(), opens: t.counters().streamOpens, connection: t.connection().state, ages: t.ids().map((id) => t.aircraft(id)!.ageS), now: t.clock.now - t.clock.serverNow, errors: t.counters().errors, replay: t.replay() === undefined }))
  assert.deepEqual([now.ids, now.opens, now.connection, now.now, now.errors, now.replay], [sky(START).map(({ aircraftId }) => aircraftId).sort(), 1, 'open', 0, [], true], 'the same stream went on all the time')
  assert.ok(Math.max(...now.ages) <= 4, `live positions are fresh: ${Math.max(...now.ages)} s`); check.sample(4)
  assert.notEqual(await attribute(page, '#status', 'data-level'), 'replay')
  // The button that ends it, and opening it a second time.
  await pressReplay(page)
  await replaying(page, 'again')
  await click(page, '#tlLive')
  await until(page, 'LIVE ends it', () => shown(page, '#timeline'), false, 500); check.sample()
  assert.deepEqual([viewer.errors, viewer.consoleErrors, viewer.blocked], [[], [], []]); check.sample()
})

acceptance('RPL-1', 'the right aircraft and callsigns at every moment, over the edges of the pieces, both ways', { browser: true, samples: 38, timeoutMs: 230_000 }, async (check) => {
  const { frames, movements } = recorded(), viewer = await openViewer(check, { sources: [live().source, listings()], history: { frames, movements } }), { page } = viewer, asked = listen(page)
  await until(page, 'live', async () => (await rows(page)).length > 0, true, 5000)
  await pressReplay(page)
  await replaying(page, 'the button')
  assert.ok(pieces(asked).length <= 3, `it does not fetch it all at once: ${pieces(asked).length} requests`); check.sample()
  await pause(page)
  // The names and groups on screen against the newest frame at the playhead. The list is written every 2 s.
  const agrees = async (what: string, exact = true): Promise<void> => {
    await advance(page, 2250)
    const at = await playhead(page), frame = frames.findLast(({ t }) => t <= at)!, seen = new Map((await rows(page)).map((row) => [row.id, row]))
    const want = frame.aircraft.map((a) => a.aircraftId).sort(), ids = [...await on(page, (t) => t.ids())].sort()
    if (exact) assert.deepEqual(ids, want, `${what}: who is there at ${clockWords(at)}`)
    else for (const id of want) assert.ok(ids.includes(id), `${what}: ${id} is there at ${clockWords(at)}`)
    for (const { aircraftId, identity, status, position } of frame.aircraft) {
      const row = seen.get(aircraftId)
      assert.ok(row?.name.endsWith(identity.callsign!.value), `${what}: ${aircraftId} is ${identity.callsign!.value} at ${new Date(at).toISOString()}, the list says ${row?.name}`)
      assert.equal(row?.role, status.role.value, `${what}: ${aircraftId}`)
      const drawn = await on(page, (t, id) => { const { lat, lon } = t.aircraft(id)!; return { lat, lon } }, aircraftId)
      const offM = Math.hypot((drawn.lat - position.lat) * 111_320, (drawn.lon - position.lon) * 111_320 * Math.cos((position.lat * Math.PI) / 180))
      assert.ok(offM <= 900, `${what}: ${aircraftId} is drawn ${offM.toFixed(0)} m from its place`) // 5 s of flight at 250 kt, and more
    }
    check.sample()
  }
  await check.row('P-G04', async () => {
    // Far back, forth, and back again; into the last seconds before an edge and the first after it.
    for (const t of [LANDED - 2 * MIN, TO - 5 * MIN, EDGES[1]! + 20 * MIN, FROM, LEFT + 2 * MIN, EDGES[0]! - 40 * SEC, EDGES[2]! + 30 * SEC, FROM + MIN]) { await dragTo(page, t); await agrees(`dropped at ${clockWords(t)}`) }
    // Exactly to the edge and over it, by keys of one minute, forward and then backward.
    for (const edge of [EDGES[1]!, EDGES[2]!]) {
      await dragTo(page, edge - 2 * MIN)
      await focus(page, '#tlHist')
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) {
        const before = await playhead(page)
        await press(page, key)
        await eventually(page, key, () => playhead(page), (at) => Math.abs(at - before) >= 59 * SEC, 5000)
        await settled(page)
      }
      await agrees('after stepping over the edge and back')
    }
    // Played over an edge: the next piece is asked for before it is needed, each only once, none longer than 30 min.
    await page.context().close()
    const second = await openViewer(check, { sources: [live(still).source], history: { frames, movements } }), again = listen(second.page)
    await pressReplay(second.page)
    await replaying(second.page, 'the button')
    await pause(second.page)
    await dragTo(second.page, EDGES[1]! - 3 * MIN)
    await setRate(second.page, 10)
    await click(second.page, '#tlPlay')
    await skip(second.page, 6 * SEC)     // still 2 min before the edge
    assert.ok(await playhead(second.page) < EDGES[1]!)
    await settled(second.page)
    const covers = (t: Ms) => pieces(again).some(({ from, to }) => from <= t && to >= t)
    assert.ok(covers(EDGES[1]! + MIN) && covers(EDGES[1]! + 28 * MIN), `the piece after the edge is asked for ahead of time: ${JSON.stringify(pieces(again).map(({ from, to }) => [clockWords(from), clockWords(to)]))}`); check.sample()
    let last = '', changes = 0
    for (let i = 0; i < 16; i++) {       // 4 min in steps of 15 s
      await skip(second.page, 1500)
      const at = await playhead(second.page), there: boolean = await on(second.page, (t, id) => t.ids().includes(id), PARKED)
      assert.ok(there, `nobody vanishes at ${new Date(at).toISOString()}`)
      if (last && callsignAt(at) !== last) changes++
      last = callsignAt(at)
      check.sample()
    }
    assert.ok(changes === 1 && !(await bar(second.page))!.loading, 'it went over the edge without stopping')
    await pause(second.page)
    await until(second.page, 'the new callsign', async () => (await rows(second.page)).find(({ id }) => id === PARKED)?.name.endsWith('DAL901'), true); check.sample()
    const ranges = pieces(again)
    assert.ok(ranges.every(({ from, to }) => to > from && to - from <= 30 * MIN), 'pieces of at most 30 min')
    assert.equal(new Set(ranges.map(({ from }) => from)).size, ranges.length, 'none is asked for twice'); check.sample(2)
    // A seek rebuilds the last two minutes, and no more: they are the trail.
    await dragTo(second.page, START - 70 * MIN)
    const trail = await on(second.page, (t, id) => t.aircraft(id)?.trail, LOOPS)
    assert.ok(trail && trail.oldestMs >= 105 * SEC && trail.oldestMs <= 127 * SEC, `the trail after a seek is ${trail?.oldestMs} ms long`); check.sample()
    await second.page.context().close()
  })
})

acceptance('RPL-1', 'long trails that fade, runways of the moment, and the same filters as live', { browser: true, samples: 12, timeoutMs: 230_000 }, async (check) => {
  const { page } = await openViewer(check, { sources: [live().source, listings()], history: recorded() })
  await until(page, 'live', async () => (await rows(page)).length > 0, true, 5000)
  await pressReplay(page)
  await replaying(page, 'the button')
  await pause(page)
  const runways = async (): Promise<unknown> => ({ said: (await text(page, '#rwyUse')) || undefined, glow: await on(page, (t) => t.placed('glow').map(({ name }) => name)) })
  await dragTo(page, RUNWAY_SINCE - 3 * MIN)
  await advance(page, 1000)
  assert.deepEqual(await runways(), { said: undefined, glow: [] }, 'no landings yet'); check.sample()
  await dragTo(page, RUNWAY_SINCE + 3 * MIN)
  await until(page, 'the runway of that moment', runways, { said: 'Landing 30L', glow: ['30L'] }); check.sample()
  await check.row('P-G05', async () => {
    const trail = () => on(page, (t, id) => t.aircraft(id)?.trail, LOOPS)
    await setRate(page, 60)
    await click(page, '#tlPlay')
    await skip(page, 8 * SEC)
    near((await trail())!.oldestMs, 10 * MIN, 25 * SEC, 'eight minutes on, with the two before it'); check.sample()
    await skip(page, 12 * SEC)
    await pause(page)
    const long = (await trail())!
    near(long.oldestMs, 15 * MIN, 30 * SEC, 'never older than 15 min'); assert.equal(long.faded, true, 'older parts are fainter'); check.sample(2)
  })
  // One filter for map, list and trails, live and replayed (P-E09).
  await openGroup(page, 'filters')
  await setBox(page, '#f-air', false)
  await until(page, 'those that pass are hidden', async () => [await on(page, (t, id) => t.drawn().includes(id), LOOPS), (await on(page, (t, id) => t.aircraft(id)?.trail, LOOPS)) === undefined, (await rows(page)).find(({ id }) => id === LOOPS)?.hiddenBy ?? 'group'], [false, true, 'group'])
  assert.ok((await on(page, (t) => t.drawn())).includes(PARKED), 'the others stay'); check.sample(2)
  await dragTo(page, LEFT + 2 * MIN)
  assert.deepEqual(await on(page, (t, [a, b]) => [t.drawn().includes(a), t.drawn().includes(b)], [LOOPS, LEAVES] as const), [false, true], 'also after a seek'); check.sample()
  await click(page, '#tlLive')
  await until(page, 'and live', () => on(page, (t, [a, b]) => [t.drawn().includes(a), t.drawn().includes(b)], [P1, A1] as const), [false, true], 4000); check.sample()
  await setBox(page, '#f-air', true)
  await until(page, 'shown again', () => on(page, (t, id) => t.drawn().includes(id), P1 as AircraftId), true); check.sample()
  // A trail of the replay is not one of live traffic.
  assert.ok((await on(page, (t, id) => t.aircraft(id)?.trail?.oldestMs ?? 0, P1 as AircraftId)) < 8 * MIN); check.sample(2)
})

acceptance('RPL-1', 'quiet now: the busiest hour. Nothing recorded: it says so and offers a simulated rush at 10x', { browser: true, samples: 11, timeoutMs: 170_000 }, async (check) => {
  // Landings at 09:45, 09:52, 10:05, 10:20, 10:31 and one at 11:20: the best hour begins at 09:40.
  const minutes = [135, 128, 115, 100, 89, 40], busy = recording(START - 170 * MIN, TO, minutes.map((ago, i) => ({ aircraftId: `icao:c0030${i}` as AircraftId, direction: 'arrival', t: START - ago * MIN, callsign: `DAL30${i}` })), 10 * SEC)
  await check.row('P-G02', async () => {
    const { page } = await openViewer(check, { sources: [live(still).source], history: busy })
    await until(page, 'nobody arrives or departs', async () => [await text(page, '#n-arr'), await text(page, '#n-dep'), (await rows(page)).length > 0], ['0', '0', true], 5000)
    await pressReplay(page)
    const it = await replaying(page, 'the button')
    near(it.at, START - 140 * MIN, 45 * SEC, 'the busiest hour'); assert.deepEqual([it.rate, it.playing, it.to], [30, true, TO], 'not only that hour can be played'); check.sample(2)
    await page.context().close()
  })
  const viewer = await openViewer(check, { sources: [live().source] }), { page } = viewer
  await check.row('P-G07', async () => {
    await until(page, 'live', async () => (await rows(page)).length > 0, true, 5000)
    await pressReplay(page)
    await until(page, 'nothing recorded', async () => [await shown(page, '#timeline'), (await text(page, '#blk-offer .offer-msg'))?.startsWith('No traffic has been recorded yet.')], [false, true], 5000)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#blk-offer button[data-offer]')].map((b) => b.dataset['offer'])), ['simulated-rush'])
    assert.ok((await on(page, (t) => t.ids())).includes(A1), 'live traffic stays'); check.sample(3)
  })
  await check.row('P-G02', async () => {
    await click(page, '#blk-offer button[data-offer="simulated-rush"]')
    const it = await replaying(page, 'the rush')
    assert.deepEqual([it.rate, it.playing, it.to - it.from], [10, true, HOUR])
    await until(page, 'marked as made up', async () => [/^SIMULATED REPLAY · \d\d:\d\d( CST)? · 10x$/.test((await badge(page)) ?? ''), await shown(page, '#blk-offer')], [true, false])
    assert.notEqual(await attribute(page, '#replayBadge', 'data-simulated') ?? 'false', 'false'); check.sample(4)
    await click(page, '#tlLive')
    await until(page, 'live again', async () => [await shown(page, '#replayBadge'), (await on(page, (t) => t.ids())).includes(A1)], [false, true])
    assert.deepEqual([viewer.errors, viewer.blocked], [[], []]); check.sample(2)
  })
})

const LANDING = `${LANDS}.${LANDED}.arrival`, LEAVING = `${LEAVES}.${LEFT}.departure`
const inside = async (page: Page, selector: string): Promise<{ top: number; bottom: number }> => page.evaluate((selector) => { const { top, bottom } = document.querySelector(selector)!.getBoundingClientRect(); return { top, bottom } }, selector)

acceptance('RPL-1', 'one recorded flight: its bounds, speed and start, followed close, and its bar', { browser: true, samples: 27, timeoutMs: 230_000 }, async (check) => {
  const history = recorded()
  // Heard for much longer than a clip shows.
  for (const m of history.movements) if (m.aircraftId === LANDS || m.aircraftId === LEAVES) m.since = m.t - 20 * MIN
  const viewer: Viewer = await openViewer(check, { sources: [live().source, listings()], history }), { page } = viewer
  await check.row('P-G10', async () => {
    for (const [movement, id, bounds, start] of [[LANDING, LANDS, [LANDED - 5 * MIN, LANDED + 5 * MIN], LANDED - 90 * SEC], [LEAVING, LEAVES, [LEFT - 2 * MIN, LEFT + 5 * MIN], LEFT - 33 * SEC]] as const) {
      const it = await playClip(page, movement)
      assert.deepEqual([it.from, it.to, it.rate, it.playing], [...bounds, 1, true], movement); near(it.at, start, 4 * SEC, `${movement} starts`); check.sample(3)
      await until(page, 'followed close', () => followed(page), { selected: id, following: 'close' })
      await advance(page, 2500)
      assert.equal(await panelId(page), id)
      const far = await on(page, (t, id) => t.aircraft(id)?.distanceM ?? NaN, id)
      assert.ok(far < 600, `the camera is ${far} m from it`); check.sample(2)
      // Moving the playhead keeps it, as far as the clip goes and no farther.
      await dragTo(page, movement === LANDING ? LANDED + MIN : LEFT + MIN)
      await until(page, 'still followed after a seek', () => followed(page), { selected: id, following: 'close' }, 5000)
      await focus(page, '#tlHist')
      await press(page, 'PageUp')
      await eventually(page, 'to its beginning', () => bar(page), (at) => at !== undefined && !at.loading && at.at >= bounds[0] && at.at <= bounds[0] + 5 * SEC, 6000); check.sample(2)
    }
    // A clip stops at its end like a whole recording, and plays again from its own beginning.
    await dragTo(page, LEFT + 5 * MIN - 5 * SEC)
    await until(page, 'its end', async () => { const it = await bar(page); return [it?.playing, it?.at] }, [false, LEFT + 5 * MIN], 20_000)
    await click(page, '#tlPlay')
    await eventually(page, 'again from its beginning', () => bar(page), (it) => it !== undefined && it.playing && !it.loading && it.at <= LEFT - 2 * MIN + 5 * SEC, 6000); check.sample(2)
  })

  await check.row('P-G11', async () => {
    await playClip(page, LANDING)
    assert.match((await text(page, '#clipName')) ?? '', /^DAL511\b.*\b30L\b/); assert.match((await text(page, '#clipDetail')) ?? '', /Jan 15, 2026.*10:20:00/, 'its day and time at the airport'); check.sample(2)
    const [clip, line] = [await inside(page, '#clip'), await inside(page, '#timeline')]
    assert.ok(clip.bottom <= line.top + 1, 'the clip bar is above the timeline')
    assert.ok(await shown(page, '#clipCam')); check.sample()
    // Copying: with the browser's permission, and without.
    const want = `${viewer.url.replace(/\/$/, '')}/#flight=${encodeURIComponent(LANDING)}`, same = (link: string | null) => { const url = new URL(link ?? 'x:'); return [`${url.origin}${url.pathname}`, new URLSearchParams(url.hash.slice(1)).get('flight')] }
    const copied = await clipboard(page, true)
    await click(page, '#clipLink')
    await until(page, 'copied', () => text(page, '#clipNote'), 'Flight link copied. It works while the recording is retained.')
    assert.deepEqual(same(await copied()), same(want)); assert.equal(await shown(page, '#clipLinkText'), false); check.sample()
    await clipboard(page, false)
    await click(page, '#clipLink')
    await until(page, 'the link to copy by hand', () => shown(page, '#clipLinkText'), true)
    const box = await page.evaluate(() => { const el = document.querySelector<HTMLInputElement>('#clipLinkText')!; return { value: el.value, selected: el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0), focused: document.activeElement === el } })
    assert.deepEqual([same(box.value), box.selected === box.value, box.focused], [same(want), true, true], 'ready to copy')
    assert.ok(!(await text(page, '#clipNote'))?.includes('copied'), 'it does not say that it was copied'); assert.deepEqual(viewer.dialogs, [], 'and no window of the browser'); check.sample(2)
    // Messages open and close; "Flights" goes back to the search.
    await click(page, '#clipRadio')
    await until(page, 'messages', async () => [await shown(page, '#radioBox'), await attribute(page, '#clipRadio', 'aria-expanded')], [true, 'true'])
    await click(page, '#clipRadio')
    await until(page, 'closed', async () => [await shown(page, '#radioBox'), await attribute(page, '#clipRadio', 'aria-expanded')], [false, 'false']); check.sample()
    await click(page, '#clipBack')
    await until(page, 'the search', async () => [await isOpen(page), (await flightRows(page)).length], [true, 6], 6000)
    await click(page, '#bookClose')
    await until(page, 'the clip is still there', async () => [await isOpen(page), await attribute(page, '#clip', 'data-movement')], [false, LANDING]); check.sample()
    await click(page, '#tlLive')
    await until(page, 'live: no clip, no address', async () => [await shown(page, '#clip'), await shown(page, '#timeline'), await address(page), (await on(page, (t) => t.ids())).includes(LANDS)], [false, false, undefined, false]); check.sample()
    await openSearch(page)
    assert.deepEqual([viewer.errors, viewer.blocked], [[], []])
  })
})
