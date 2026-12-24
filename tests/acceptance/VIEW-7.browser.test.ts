// VIEW-7: text from anywhere is shown as text. Each outside string carries markup that would leave a mark if it ever ran
// or became part of the page. Nothing here is a real attack: the mark is a variable in this page.
import assert from 'node:assert/strict'
import { resolveFlight } from '@msp-live/engine'
import type { Flight, Ms } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, testPack } from '../harness/index.ts'
import {
  advance, circling, click, detailsOf, doing, eventually, fields, fill, injected, kmsp, listMessage, openGroup, openViewer, panelId, press, ready, recording, rowIds, rows, serve, shown, skySources, standing, startBrowser, text, until,
} from '../fixtures/page.ts'
import type { Viewer } from '../fixtures/page.ts'
import { MIN, NM, SEC, START, accepted, engineSays, landingEnd, listed, listingClaim, move, named, onCentreline, question, seen } from '../fixtures/resolving.ts'

const MARKUP = `"'><img src=x onerror="window.evil=1"><b data-evil>&lt;`
const evil = (words: string): string => `${words}${MARKUP}`
// Nothing ran, nothing became an element, no window opened and nothing was asked for.
const harmless = async ({ page, dialogs, popups, blocked }: Viewer, what: string): Promise<void> => {
  const seen = await page.evaluate(() => ({ ran: 'evil' in window, made: document.querySelectorAll('[data-evil], img[src="x"], [onerror], [onmouseover]').length,
    unsafe: [...document.querySelectorAll('a[href], area[href], iframe, form[action], object, embed')].map((el) => {
      const address = (el as HTMLAnchorElement).href ?? ''
      try { const url = new URL(address, location.href); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && el.tagName === 'A' ? '' : address || el.tagName } catch { return address }
    }).filter(Boolean) }))
  assert.deepEqual({ ...seen, dialogs, popups, blocked }, { ran: false, made: 0, unsafe: [], dialogs: [], popups: [], blocked: [] }, what)
}
const says = async (page: Page, selector: string, words: string): Promise<void> => {
  await eventually(page, `${selector} shows ${words} as text`, () => text(page, selector), (got) => got?.toLowerCase().includes(words.toLowerCase()) === true)
}

// The names of all fields that hold free text in the replies of /airport, /airport/info, /visuals, /sources and /stream.
const FREE = new Set(['appName', 'name', 'shortName', 'iata', 'icao', 'city', 'airline', 'airlineCode', 'statusText', 'label', 'detail', 'text', 'credit', 'licence', 'attribution', 'sample', 'message', 'ref', 'defaultRunway', 'gate', 'code', 'origin', 'note'])
const FACTS = new Set(['callsign', 'registration', 'typeCode', 'squawk', 'description', 'operator', 'gate'])
const KEEP = new Set(['conflicts', 'licences', 'route.value.note']) // words of the contract, not outside text
const poison = (value: unknown, key = ''): unknown => {
  if (Array.isArray(value)) return KEEP.has(key) ? value : value.map((item) => poison(item, typeof item === 'string' ? key : ''))
  if (typeof value === 'string') return FREE.has(key) && !['public', 'private', 'scheduled', 'best-effort', 'overflight', 'likely-outdated', 'overruled'].includes(value) ? evil(value) : value
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => {
    if (FACTS.has(name) && typeof inner === 'object' && inner !== null && typeof (inner as { value?: unknown }).value === 'string') return [name, { ...inner, value: evil((inner as { value: string }).value) }]
    return [name, poison(inner, name)]
  }))
}
const BAD_ADDRESSES = [
  'javascript:window.evil=1', ' JaVaScRiPt:window.evil=1', 'java\tscript:window.evil=1', 'data:text/html,<script>window.evil=1</script>', 'vbscript:x', 'file:///tmp/x', 'https://name:secret@bad.example/', '//bad.example/', 'blob:https://bad.example/1',
]

acceptance('VIEW-7', 'every string of every reply is shown as text, and no unsafe address becomes a link', { samples: 31, browser: true, timeoutMs: 170_000 }, async (check) => {
  const flying = resolveFlight(question(kmsp(), START, {
    aircraftId: 'icao:a00100', status: engineSays('departing', 'climbing', START), position: accepted(START, move(kmsp().center, 0, 9 * NM), { altBaroFt: 9000 }),
    identity: { ...named('DAL100', START), registration: { value: 'N100XX', basis: 'reported', source: 'sample-feed', asOf: START }, typeCode: { value: 'A321', basis: 'reported', source: 'sample-feed', asOf: START }, description: { value: 'AIRBUS', basis: 'reported', source: 'sample-feed', asOf: START }, operator: { value: 'OWNER', basis: 'reported', source: 'sample-feed', asOf: START }, squawk: { value: '1200', basis: 'reported', source: 'sample-feed', asOf: START } },
    schedule: listingClaim([listed({ direction: 'departure', flightNumber: 100, scheduledAt: START, state: 'departed', statusText: 'Departed', gate: 'T1A1', place: { iata: 'ORD', city: 'Chicago' } })], START - MIN),
  })), base = injected([flying]).replies!['/api/v1/stream']!
  const server = await serve(check, { sources: skySources(() => [], () => []).sources }), open = await startBrowser(check)
  const viewer = await open(server, { keepWelcome: true, replies: {
    '/api/v1/airport': (body) => { const reply = poison(body) as { map: object }; return { ...reply, map: { ...reply.map, creditUrl: BAD_ADDRESSES[0] } } },
    '/api/v1/airport/info': (body) => ({ ...(poison(body) as object), links: BAD_ADDRESSES.map((url, i) => ({ id: `bad${i}`, label: evil(`Link ${i}`), detail: evil(`Detail ${i}`), kind: i % 2 ? 'audio' : 'page', url, opensIn: i % 2 ? 'popup' : 'tab' })).concat({ id: 'good', label: evil('Good'), detail: evil('fine'), kind: 'page', url: 'https://good.example/x', opensIn: 'tab' }) }),
    '/api/v1/visuals': (body) => poison(body), '/api/v1/sources': (body) => poison(body),
    '/api/v1/stream': (first) => {
      const reply = poison(base(first)) as { sources: { id: string }[] }
      return { ...reply, sources: reply.sources.map((s) => ({ ...s, attributionUrl: 'javascript:window.evil=1', rejectedRows: { count: 2, at: START, sample: evil('row') }, lastOkAt: START, state: 'ok' })) }
    },
  } }), { page } = viewer
  // The server has no such aircraft, so the test answers for it when the page asks about the selected one.
  let asked = 0
  await page.context().route((url) => decodeURIComponent(url.pathname) === '/api/v1/flights/icao:a00100', async (route) => {
    asked++
    await route.fulfill({ json: { apiVersion: 1, airport: 'kmsp', mode: 'live', serverNow: START, flight: poison(flying), track: [] } })
  })
  await harmless(viewer, 'the page as it opens')
  await click(page, '#helpOk')
  await says(page, '.brand', evil(kmsp().appName))
  await says(page, '#clock', evil('MSP'))
  assert.equal(await page.title(), evil(kmsp().appName))
  await says(page, '#acList', evil('DAL100'))
  check.sample(5)
  await detailsOf(page, 'icao:a00100')
  for (const [selector, words] of [['#pCallsign', 'DAL100'], ['#pSub', 'N100XX'], ['#pSub', 'A321'], ['#pSub', 'AIRBUS'], ['#pSub', 'OWNER'], ['#pRoute', 'ORD'], ['#pRoute', 'Chicago']] as const) {
    await says(page, selector, evil(words))
    check.sample()
  }
  const it = await fields(page)
  assert.ok(it['gate']?.includes(evil('T1A1')), it['gate'])
  assert.ok(it['schedule']?.startsWith(evil('Departed')), it['schedule'])
  assert.ok(it['squawk']?.includes(evil('1200')), it['squawk'])
  assert.ok(it['role']?.includes(evil('MSP')), it['role'])
  await says(page, '#announce', evil('DAL100'))
  assert.ok(asked > 0, 'the page asked about the selected aircraft')
  await harmless(viewer, 'the details')
  check.sample(6)
  // Hovering and tooltips.
  await page.mouse.move(640, 400)
  await advance(page, 500)
  // Views have the pack's names.
  const views = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#viewButtons button')].map((b) => b.dataset['view'] ?? ''))
  assert.ok(views.includes(evil('Airport')), views.join(' | '))
  check.sample()
  // The links: an unsafe one is not there, or does nothing at all when pressed.
  await openGroup(page, 'links')
  await says(page, '#linkRows', evil('Good'))
  for (let i = 0; i < BAD_ADDRESSES.length; i++) {
    const selector = `#linkRows [data-link="bad${i}"]`
    if (await shown(page, selector)) {
      await doing(`press link ${i}`, page.click(selector, { timeout: 5000 }))
      await advance(page, 300)
      if (!(await shown(page, '#linkRows'))) await openGroup(page, 'links')
    }
    await harmless(viewer, BAD_ADDRESSES[i]!)
    check.sample()
  }
  assert.ok(!page.url().includes('bad.example') && page.url().startsWith(server.url), page.url())
  // Credits: the map's and each source's.
  await page.setViewportSize({ width: 1000, height: 800 })
  await click(page, '#btnCredits')
  await until(page, 'the credits', () => shown(page, '#blk-credits'), true)
  await eventually(page, 'the credits as text', () => text(page, '#blk-credits'), (words) => words?.includes(MARKUP) === true)
  await harmless(viewer, 'the credits')
  check.sample(2)
  await advance(page, 4000)
  await harmless(viewer, 'after some time')
  assert.deepEqual([viewer.errors, viewer.consoleErrors], [[], []])
  check.sample()
})

acceptance('VIEW-7', 'hostile text through real sources, a hostile address, search and type search', { samples: 14, browser: true, timeoutMs: 170_000 }, async (check) => {
  const sources = skySources((now) => [
    circling(now, { aircraftId: 'icao:a00100', nm: 12, bearing: 20, altBaroFt: 9000, callsign: 'DAL100', typeCode: 'A321', description: evil('AIRBUS'), operator: evil('OWNER') }), standing(now, { aircraftId: 'icao:a00101', nm: 0.5, bearing: 90, callsign: 'DAL101' }),
  ], () => [listed({ direction: 'arrival', flightNumber: 100, scheduledAt: START, statusText: evil('Late'), airline: evil('Air'), place: { iata: 'SEA', city: evil('Seattle') } })])
  const viewer = await openViewer(check, { sources: sources.sources }), { page } = viewer
  await detailsOf(page, 'icao:a00100')
  for (const [selector, words] of [['#pSub', 'AIRBUS'], ['#pSub', 'OWNER'], ['#pRoute', 'Seattle'], ['#pFields', 'Late']] as const) {
    await says(page, selector, evil(words))
    check.sample()
  }
  await harmless(viewer, 'the details')
  await press(page, 'Escape')

  await fill(page, '#search', evil('x'))
  await until(page, 'the search', async () => (await listMessage(page))?.text, `No aircraft match “${evil('x')}”`)
  await harmless(viewer, 'the search')
  await fill(page, '#search', '')
  await openGroup(page, 'filters')
  await click(page, '#tfBtn')
  await fill(page, '#tfSearch', evil('y'))
  await says(page, '#tfList', evil('y'))
  await harmless(viewer, 'the type search')
  check.sample(4)

  const visit = async (hash: string): Promise<void> => {
    await page.goto('about:blank')
    await page.goto(`${viewer.url}/#${hash}`)
    await ready(page)
  }
  const mark = encodeURIComponent(MARKUP)
  for (const hash of [`view=${mark}`, `sel=${mark}&follow=1`, `view=__proto__&sel=constructor`, 'sel=%E0%A4%A&view=%', `flight=${mark}`, MARKUP]) {
    await visit(hash)
    await harmless(viewer, `#${hash}`)
    assert.deepEqual([await panelId(page), (await rowIds(page)).length], [undefined, 2], `#${hash}`)
    await press(page, 'Escape')
    check.sample()
  }
  // The message of a link that finds nothing repeats what was asked for.
  await visit(`sel=${mark}`)
  await advance(page, 58_000)
  await eventually(page, 'the message', () => text(page, '#linkNotice'), (words) => words !== undefined && words.endsWith('is not in range.'), 5000)
  await harmless(viewer, 'the message')
  assert.deepEqual(viewer.errors, [])
  check.sample()
})

acceptance('VIEW-7', 'a hostile imported file, recorded names, flight search and flight link', { samples: 12, browser: true, step: 6, timeoutMs: 170_000 }, async (check) => {
  const id = 'icao:c00101', t = START - 30 * MIN, callsign = evil('DAL511')
  const viewer = await openViewer(check, { sources: skySources().sources, history: recording(START - 60 * MIN, START - MIN, [{ aircraftId: id, direction: 'arrival', t, callsign, registration: evil('N511DL'), typeCode: 'A321' }]) }), { page } = viewer
  await press(page, 'h')
  await until(page, 'the search', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), 1, 6000)
  await says(page, '#bookRows .flight-row', callsign)
  await fill(page, '#bookQuery', evil('zz'))
  await until(page, 'nothing found', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), 0)
  await harmless(viewer, 'the flight search')
  check.sample(3)
  await fill(page, '#bookQuery', '')
  await until(page, 'the flight again', () => page.evaluate(() => document.querySelectorAll('#bookRows .flight-row').length), 1)
  await click(page, '#bookRows .flight-row')
  await until(page, 'the clip', () => shown(page, '#clip'), true, 8000)
  await says(page, '#clipName', callsign)
  await harmless(viewer, 'the clip')
  check.sample(2)

  if (!(await shown(page, '#radioMode'))) await click(page, '#clipRadio')
  const load = (name: string, content: string) => doing(`load ${name}`, page.setInputFiles('#radioFile', { name, mimeType: 'application/json', buffer: Buffer.from(content) }))
  // Every message is at the start of the recording, so it is due whatever the clip starts with.
  const due = new Date(t - 299 * SEC).toISOString()
  await load(`${MARKUP.replaceAll('/', '')}.json`, JSON.stringify([
    { time: due, kind: 'atc', source: evil('Tower'), text: evil('cleared to land'), hex: 'c00101' }, { time: due, kind: 'acars', source: 'javascript:window.evil=1', text: evil('[link](javascript:window.evil=1)'), hex: 'c00101' },
  ]))
  await until(page, 'two messages', () => page.evaluate(() => document.querySelectorAll('#radioFeed [data-message]').length), 2, 6000)
  await says(page, '#radioFeed', evil('Tower'))
  await says(page, '#radioFeed', evil('cleared to land'))
  await says(page, '#radioFeed', 'javascript:window.evil=1')
  await harmless(viewer, 'the messages')
  check.sample(3)
  for (const content of [MARKUP, `{"__proto__":{"evil":1}}`, JSON.stringify([{ time: MARKUP, kind: MARKUP, source: 'x', text: 'x', hex: MARKUP }])]) {
    await load('bad.json', content)
    await until(page, 'refused', () => text(page, '#clipNote'), 'Use a JSON array up to 2 MB with time, kind, source, text and hex or callsign.', 5000)
    await harmless(viewer, content)
    check.sample()
  }
  await page.goto('about:blank')
  await page.goto(`${viewer.url}/#flight=${encodeURIComponent(MARKUP)}`)
  await ready(page)
  await until(page, 'an unknown flight', () => text(page, '#bookSummary'), 'This flight is outside the available recording. Choose another flight.', 8000)
  await harmless(viewer, 'the flight link')
  assert.deepEqual(viewer.errors, [])
  check.sample()
})

acceptance('VIEW-7', 'hostile names in the captions of a camera', { samples: 5, browser: true, step: 7 }, async (check) => {
  const pack = testPack('kmsp'), end = landingEnd(pack)
  // 6 nm out, lined up, as the resolver gives it.
  const landing: Flight = resolveFlight(question(pack, START, {
    aircraftId: 'icao:a00100', identity: named('DAL100', START), position: accepted(START, onCentreline(end, 6 * NM), { altBaroFt: pack.elevationMslFt + 1950, verticalRateFpm: -750, groundSpeedKt: 140, trackDeg: end.trueBearingDeg }),
    status: engineSays('arriving', 'descending', START, { runway: { state: 'known', ...seen({ name: end.name, relation: 'aligned' as const }, START) } }),
    route: { state: 'found', source: 'sample-routes', asOf: START, route: { callsign: 'DAL100', airline: 'Air', origin: { iata: 'ORD', city: 'Chicago' }, destination: { iata: 'MSP', city: 'Minneapolis' } } },
  }))
  const flight = poison(landing) as Flight
  // The airport's own names are poisoned too: a runway that the pack does not know would not be filmed (CAM-8).
  const replies = { ...injected([flight]).replies, '/api/v1/airport': (body: unknown) => poison(body) }
  const viewer = await openViewer(check, { sources: skySources(() => [], () => []).sources }, { replies }), { page } = viewer
  assert.equal((await rows(page)).length, 1)
  await press(page, 'c')
  for (let i = 0; i < 12 && !(await shown(page, '#ltTitle')); i++) await advance(page, 500, { server: false })
  await says(page, '#ltTitle', evil('DAL100'))
  check.sample()
  await says(page, '#lowerThird', evil('ORD'))
  await says(page, '#lowerThird', evil(end.name))
  check.sample(2)
  await advance(page, 3000 as Ms, { server: false })
  await harmless(viewer, 'the captions')
  assert.deepEqual(viewer.errors, [])
  check.sample(2)
})
