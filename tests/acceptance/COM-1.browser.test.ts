// COM-1 on the page: importing messages for a recorded flight. They stay in the tab: no request carries them, nothing is
// stored. All invented; the rules alone are in COM-1.test.ts.
import assert from 'node:assert/strict'
import type { AircraftId } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance } from '../harness/index.ts'
import { HOUR, MIN, SEC, START } from '../fixtures/resolving.ts'
import { advance, attribute, click, eventually, focus, openViewer, press, recording, shown, text, until } from '../fixtures/page.ts'
import { bar, choose, listen, live, openSearch, pause, playClip, playhead, settled } from '../fixtures/replaying.ts'

const LANDS: AircraftId = 'icao:c00101', TWIN: AircraftId = 'icao:c00102', LANDED = START - 60 * MIN, TWIN_LANDED = LANDED + 4 * MIN
const LANDING = `${LANDS}.${LANDED}.arrival`, SECRET = 'quokka7'
const BAD = 'Use a JSON array up to 2 MB with time, kind, source, text and hex or callsign.'
const at = (t: number): string => new Date(t).toISOString()
interface Line { at: number; kind: string; basis: string; text: string }
const feed = (page: Page): Promise<Line[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#radioFeed [data-message]')].map((el) => ({ at: Number(el.dataset['at']), kind: el.dataset['kind'] ?? '', basis: el.dataset['basis'] ?? '', text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() })))
const said = async (page: Page): Promise<string[]> => (await feed(page)).map(({ text }) => /\bm-\S+/.exec(text)?.[0] ?? text)
const minute = async (page: Page, key: 'ArrowLeft' | 'ArrowRight'): Promise<void> => {
  const before = await playhead(page)
  await focus(page, '#tlHist'); await press(page, key)
  await eventually(page, key, () => bar(page), (it) => it !== undefined && !it.loading && Math.abs(it.at - before) >= 59 * SEC, 6000)
  await settled(page)
}

acceptance('COM-1', 'import, match, seek, refuse, clear; nothing leaves the tab', { browser: true, samples: 33, timeoutMs: 200_000 }, async (check) => {
  // Two aircraft with one callsign, four minutes apart: their clips overlap.
  const history = recording(START - 90 * MIN, START - MIN, [{ aircraftId: LANDS, direction: 'arrival', t: LANDED, callsign: 'DAL511' }, { aircraftId: TWIN, direction: 'arrival', t: TWIN_LANDED, callsign: 'DAL511' }])
  const viewer = await openViewer(check, { sources: [live().source], history }), { page } = viewer
  await playClip(page, LANDING)
  await click(page, '#clipRadio')
  await until(page, 'nothing imported yet', async () => [await shown(page, '#radioBox'), await text(page, '#radioMode'), (await text(page, '#radioFeed'))?.startsWith('Import a permitted transcript'), await shown(page, '#radioClear')], [true, 'Local import · offline', true, false]); check.sample()
  await pause(page)
  const now = await playhead(page), asked = listen(page)
  assert.ok(now < LANDED - 60 * SEC && now > LANDED - 95 * SEC, 'the clip has just begun')
  const row = (t: number, name: string, more: Record<string, unknown>) => ({ time: at(t), kind: 'atc', source: 'Sample tower', text: `m-${name} ${SECRET}`, ...more })
  const file = [
    row(now - 60 * SEC, 'address', { hex: 'C00101' }), row(now - 50 * SEC, 'call', { callsign: 'dal511', kind: 'acars' }), row(now - 50 * SEC, 'call', { callsign: 'dal511', kind: 'acars' }), row(now - 40 * SEC, 'both', { hex: 'c00101', callsign: 'DAL511' }),
    row(now - 45 * SEC, 'other-address', { hex: 'c00102', callsign: 'DAL511' }), row(now - 45 * SEC, 'other-call', { hex: 'c00101', callsign: 'DAL512' }), row(LANDED - 5 * MIN - SEC, 'too-early', { hex: 'c00101' }),
    row(now + 20 * SEC, 'soon', { hex: 'c00101' }), row(LANDED + 30 * SEC, 'ambiguous', { callsign: 'DAL511' }), row(LANDED + 30 * SEC, 'landed', { hex: 'c00101', callsign: 'DAL511' }),
  ]
  await check.row('P-G16', async () => {
    await choose(page, '#radioFile', 'messages.json', JSON.stringify(file))
    await until(page, 'those up to now, newest first', () => said(page), ['m-both', 'm-call', 'm-address'], 4000)
    assert.deepEqual((await feed(page)).map(({ at, kind, basis }) => [at, kind, basis]), [[now - 40 * SEC, 'atc', 'aircraft'], [now - 50 * SEC, 'acars', 'callsign'], [now - 60 * SEC, 'atc', 'aircraft']], 'and how each was matched')
    assert.ok((await feed(page)).every(({ text }) => text.includes('Sample tower')), 'with its source'); check.sample(4)
    // The recording's clock decides: played on, and back again.
    await click(page, '#tlPlay')
    await advance(page, 15 * SEC)
    assert.ok(!(await said(page)).includes('m-soon'), 'not before its time')
    await until(page, 'when it is due', async () => (await said(page))[0], 'm-soon', 8000); check.sample(2)
    await pause(page)
    await minute(page, 'ArrowLeft')
    const early = await playhead(page)
    await until(page, 'back in time they go again', async () => (await feed(page)).every((line) => line.at <= early) && !(await said(page)).includes('m-soon'), true); check.sample()
    for (let i = 0; i < 3; i++) await minute(page, 'ArrowRight')
    assert.ok(await playhead(page) > LANDED + 30 * SEC)
    await until(page, 'one of two flights is not guessed', () => said(page), ['m-landed', 'm-soon', 'm-both', 'm-call', 'm-address']); check.sample(2)
    // Every one about others.
    await choose(page, '#radioFile', 'others.json', JSON.stringify([row(now, 'other', { callsign: 'SWA612' })]))
    await until(page, 'none of these', async () => [await said(page), await text(page, '#radioFeed')], [[], 'No unambiguous matches for this flight.']); check.sample()
    // Twenty, the newest.
    await choose(page, '#radioFile', 'many.json', JSON.stringify(Array.from({ length: 30 }, (_, i) => row(now - i * SEC, `n${i}`, { hex: 'c00101' }))))
    await until(page, 'the newest twenty', () => said(page), Array.from({ length: 20 }, (_, i) => `m-n${i}`)); check.sample()
    await choose(page, '#radioFile', 'late.json', JSON.stringify([row(LANDED + 4.9 * MIN, 'late', { hex: 'c00101' })]))
    await until(page, 'all still to come', () => text(page, '#radioFeed'), 'Waiting for the first message…'); check.sample()
  })

  await check.row('P-G15', async () => {
    const good = JSON.stringify([row(now, 'kept', { hex: 'c00101' })])
    await choose(page, '#radioFile', 'good.json', good)
    await until(page, 'a good file', () => said(page), ['m-kept'])
    const size = (bytes: number): string => { const text = JSON.stringify([row(now, 'big', { hex: 'c00101' })]); return text + ' '.repeat(bytes - Buffer.byteLength(text)) }
    const many = (n: number): string => JSON.stringify(Array.from({ length: n }, (_, i) => row(now - (i % 60) * SEC, `x${i}`, { hex: 'c00101' })))
    for (const [what, content] of [
      ['no JSON', 'not JSON'], ['no list', JSON.stringify({ messages: file })], ['no time zone', JSON.stringify([{ ...row(now, 'zone', { hex: 'c00101' }), time: at(now).slice(0, 19) }])], ['no name', JSON.stringify([row(now, 'nobody', {})])],
      ['one bad row among good ones', JSON.stringify([...file, row(now, 'kind', { hex: 'c00101', kind: 'phone' })])], ['2,001 rows', many(2001)], ['one byte over 2 MB', size(2_000_001)],
    ] as const) {
      await choose(page, '#radioFile', 'bad.json', content)
      await until(page, `refused: ${what}`, () => text(page, '#clipNote'), BAD, 5000)
      assert.deepEqual(await said(page), ['m-kept'], `${what}: what was there stays`); check.sample()
      await choose(page, '#radioFile', 'good.json', good)
      await until(page, 'a good file takes the words away', async () => (await text(page, '#clipNote')) ?? '', '', 5000)
    }
    await choose(page, '#radioFile', 'edge.json', size(2_000_000))
    await until(page, 'exactly 2 MB', () => said(page), ['m-big'], 5000)
    await choose(page, '#radioFile', 'edge.json', many(2000))
    await until(page, 'exactly 2,000 rows', async () => (await said(page)).length, 20, 5000); check.sample(2)
    const long = { ...row(now, 'long', { hex: 'c00101' }), source: `${'s'.repeat(69)}EF`, text: `m-long ${'t'.repeat(492)}YZ` }
    await choose(page, '#radioFile', 'long.json', JSON.stringify([long]))
    await until(page, 'a long one', () => said(page), ['m-long'])
    const [cut] = await feed(page)
    assert.ok(cut!.text.includes(`${'s'.repeat(69)}E`) && !cut!.text.includes('EF') && cut!.text.includes('ttY') && !cut!.text.includes('YZ'), 'source and text are cut'); check.sample()

    // Nothing left the tab, and nothing is kept.
    await choose(page, '#radioFile', 'messages.json', JSON.stringify(file))
    await until(page, 'all again', async () => (await said(page)).includes('m-landed'), true)
    await advance(page, 5 * SEC)
    assert.deepEqual(asked.filter(({ method, url }) => method !== 'GET' && url.pathname !== '/api/v1/dev/clock').map(({ method, url }) => `${method} ${url.pathname}`), [], 'nothing is sent')
    for (const { url, body } of asked) assert.ok(!/quokka7|m-landed|sample.?tower|c00101/i.test(decodeURIComponent(url.href) + body), `a message is in a request: ${url.pathname}`)
    assert.deepEqual(viewer.blocked, []); check.sample(2)
    const kept = await page.evaluate(async () => {
      const boxes = [localStorage, sessionStorage].map((box) => JSON.stringify(Object.entries(box))), files: string[] = []
      for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) files.push(request.url)
      return { text: [...boxes, document.cookie, location.href, JSON.stringify(window.history.state)].join(' '), databases: (await indexedDB.databases()).map(({ name }) => name), files }
    })
    assert.ok(!/quokka7|m-landed|sample tower/i.test(kept.text), 'nothing in storage, cookies or the address'); assert.deepEqual([kept.databases, kept.files], [[], []]); check.sample(2)
    await click(page, '#radioClear')
    await until(page, 'cleared', async () => [await said(page), (await text(page, '#radioFeed'))?.startsWith('Import a permitted transcript'), await shown(page, '#radioClear')], [[], true, false]); check.sample()
  })

  // The example, marked as made up, until it is cleared.
  await click(page, '#radioExample')
  await until(page, 'an example', () => text(page, '#radioMode'), 'Example · simulated text')
  await eventually(page, 'its three lines', () => feed(page), (lines) => lines.length === 3 && lines.every(({ basis, text }) => basis === 'example' && /fictional|example|illustrative/i.test(text))); check.sample()
  await click(page, '#radioClear')
  await until(page, 'cleared too', async () => [(await feed(page)).length, await text(page, '#radioMode')], [0, 'Local import · offline']); check.sample()

  // Another flight does not show this one's; and a new page knows nothing of any.
  await choose(page, '#radioFile', 'messages.json', JSON.stringify(file))
  await until(page, 'once more', async () => (await said(page)).length > 0, true)
  await openSearch(page)
  await playClip(page, `${TWIN}.${TWIN_LANDED}.arrival`)
  if (!(await shown(page, '#radioBox'))) await click(page, '#clipRadio')
  await until(page, 'only what is certainly its own', () => said(page), [], 4000); check.sample()
  await page.reload()
  await page.waitForFunction(() => globalThis.viewerTest !== undefined, undefined, { timeout: 30_000 })
  await eventually(page, 'the page opens its clip again', () => attribute(page, '#clip', 'data-movement'), (id) => id === `${TWIN}.${TWIN_LANDED}.arrival`, 10 * SEC)
  if (!(await shown(page, '#radioBox'))) await click(page, '#clipRadio')
  assert.deepEqual([(await feed(page)).length, (await text(page, '#radioFeed'))?.startsWith('Import a permitted transcript')], [0, true], 'nothing was kept'); check.sample()
  assert.ok(START - LANDED === HOUR && viewer.errors.length === 0, viewer.errors.join()); check.sample()
})
