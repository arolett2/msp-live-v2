// GND-3 on the pages: airport broadcasts and radio links. Both come from plugins only, so this file has sample ones with
// invented text and addresses. PAR-2P proves the same rows with the owner's plugins.
import assert from 'node:assert/strict'
import type { Bulletin, ExternalLink, Ms, PollSource, Source } from '@msp-live/model'
import type { Page } from 'playwright'
import { acceptance, controlledSource } from '../harness/index.ts'
import type { ControlledSource } from '../harness/index.ts'
import { GROUND, onSurface } from '../fixtures/ground.ts'
import { advance, click, openGroup, serve, shown, startBrowser, until } from '../fixtures/page.ts'
import { FEED, MIN, SEC, START } from '../fixtures/resolving.ts'

const every = { intervalMs: 5000, idleIntervalMs: 5000 }
const traffic = (): Source => controlledSource((now) => ({ positions: [onSurface(now, 'icao:a10001', [0, 0], { callsign: 'DAL11', groundSpeedKt: 0 })] }), { id: FEED, provides: ['positions'], ...every }).source
const broadcasts = (list: Bulletin[]): ControlledSource<PollSource> => controlledSource(() => ({ bulletins: list }), { id: 'sample-broadcasts', provides: ['bulletins'], ...every })
const said = (channel: Bulletin['channel'], code: string, issuedAt: Ms, text = `SAMPLE FIELD INFO ${code}. WIND CALM.`, updatedAt = issuedAt): Bulletin => ({ channel, code, issuedAt, updatedAt, text })
const skip = (page: Page, ms: Ms): Promise<void> => advance(page, ms, { frameMs: 250, serverStepMs: 1000 })

interface Heard { channel: string; code: string; summary: string }
const heard = (page: Page): Promise<Heard[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#messages details[data-channel]')].map((d) => (
  { channel: d.dataset['channel'] ?? '', code: d.dataset['code'] ?? '', summary: (d.querySelector('summary')?.textContent ?? '').replace(/\s+/g, ' ').trim() })))
const codes = async (page: Page): Promise<string[]> => (await heard(page)).map(({ channel, code }) => `${channel} ${code}`).sort()
const messages = (page: Page): Promise<string> => page.evaluate(() => (document.querySelector('#messages')?.textContent ?? '').replace(/\s+/g, ' ').trim())
const NONE = 'No recent broadcast available.'

acceptance('GND-3', 'only current broadcasts, each with its letter and time', { browser: true, samples: 18, timeoutMs: 200_000 }, async (check) => {
  const open = await startBrowser(check)
  await check.row('P-I09', async () => {
    // Issued 11:10 and 10:31 at the airport, 17:10Z and 16:31Z. The third is 91 min old.
    const METERING = 'SAMPLE FIELD INFO B 1710Z. LANDING RUNWAY 30L. DEPARTURE METERING IN EFFECT. ADVISE YOU HAVE INFO B.'
    const feed = broadcasts([said('arrival', 'B', START - 50 * MIN, METERING), said('departure', 'C', START - 89 * MIN), said('combined', 'D', START - 91 * MIN)])
    const { page, errors } = await open(await serve(check, { sources: [traffic(), feed.source] }), GROUND)
    await until(page, '89 min old counts, 91 min does not', () => codes(page), ['arrival B', 'departure C'], 5000); check.sample(3)
    const [arrivals, departures] = (await heard(page)).sort((a, b) => a.code.localeCompare(b.code))
    assert.match(arrivals!.summary, /^Arrivals · Information B · (11:10|17:?10 ?Z)/); assert.match(departures!.summary, /^Departures · Information C · (10:31|16:?31 ?Z)/); check.sample(2)
    const notice = (channel: string) => page.evaluate((channel) => { // beside its broadcast, inside or after it
      const all = [...document.querySelectorAll('#messages [data-notice]')], own = document.querySelector(`#messages details[data-channel="${channel}"]`)
      const [first] = all.filter((el) => own?.contains(el) || [...document.querySelectorAll('#messages details[data-channel]')].filter((d) => d.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) === own)
      return first ? (first.textContent ?? '').trim().replace(/\.$/, '') : null
    }, channel)
    assert.deepEqual([await notice('arrival'), await notice('departure')], ['DEPARTURE METERING IN EFFECT', null], 'the sentence that matters on the ground')
    assert.ok(await shown(page, '#messages [data-notice]'), 'it is there without opening anything'); check.sample(2)
    await click(page, '#messages details[data-channel="arrival"] summary')
    const isOpen = () => page.evaluate(() => (document.querySelector('#messages details[data-channel="arrival"]') as HTMLDetailsElement | null)?.open)
    await until(page, 'opened', isOpen, true)
    assert.ok((await messages(page)).includes('ADVISE YOU HAVE INFO B'), 'with the whole text'); check.sample()

    // The page stays open: the older one passes 90 minutes, and the page asks again within a minute.
    await skip(page, 2.2 * MIN)
    assert.deepEqual(await codes(page), ['arrival B'], 'gone when it is 90 min old')
    assert.equal(await isOpen(), true, 'what was opened stays open'); check.sample(2)
    feed.answer = () => ({ bulletins: [said('arrival', 'E', START + 2 * MIN), said('combined', 'F', START + 2 * MIN)] })
    await skip(page, 1.2 * MIN)
    assert.deepEqual(await codes(page), ['arrival E', 'combined F'], 'a new letter takes the place of the old')
    assert.match((await heard(page)).find(({ channel }) => channel === 'combined')!.summary, /^Combined · Information F · (12:02|18:?02 ?Z)/); check.sample(2)
    feed.answer = () => ({ bulletins: [said('arrival', 'G', START - 3 * 60 * MIN)] })
    await skip(page, 1.2 * MIN)
    assert.deepEqual([await codes(page), (await messages(page)).includes(NONE)], [[], true]); check.sample()
    assert.deepEqual(errors, [])
    await page.context().close()

    // Over midnight, by the clock that broadcasts use: issued 23:53Z, now 00:10Z.
    const late = Date.UTC(2026, 0, 16, 0, 10)
    const night = await open(await serve(check, { startMs: late, sources: [traffic(), broadcasts([said('arrival', 'Y', late - 17 * MIN), said('departure', 'Z', late - 3 * 60 * MIN)]).source] }), GROUND)
    await until(night.page, 'yesterday, 17 min ago', () => codes(night.page), ['arrival Y'], 5000)
    assert.match((await heard(night.page))[0]!.summary, /^Arrivals · Information Y · (17:53|23:?53 ?Z)/); check.sample(2)
    await night.page.context().close()

    // Sent again and again by the feed: the time of issue still counts. From tomorrow: not current either.
    const again = await open(await serve(check, { sources: [traffic(), broadcasts([said('arrival', 'H', START - 91 * MIN, 'OLD NEWS.', START - MIN), said('departure', 'I', START + 5 * MIN)]).source] }), GROUND)
    await skip(again.page, 3000)
    assert.deepEqual([await codes(again.page), (await messages(again.page)).includes(NONE)], [[], true]); check.sample(2)
    await again.page.context().close()

    // No plugin for them: the page says the same, and works.
    const bare = await open(await serve(check, { sources: [traffic()] }), GROUND)
    await until(bare.page, 'nothing to show', async () => [await codes(bare.page), (await messages(bare.page)).includes(NONE)], [[], true], 5000); check.sample()
  })
})

const LINKS: ExternalLink[] = [
  { id: 'tower', label: 'Tower', detail: '126.70', kind: 'audio', url: 'https://audio.example/listen?mount=tower&field=sample', opensIn: 'popup' },
  { id: 'ground', label: 'Ground West', detail: 'Check that it shows this airport', kind: 'audio', url: 'https://audio.example/listen?mount=ground', opensIn: 'popup' },
  { id: 'all', label: 'All channels', kind: 'page', url: 'https://audio.example/all', opensIn: 'tab' },
]
interface Opened { how: 'window' | 'link'; url: string; name: string; features: string; rel: string }
// Nothing may really open, as that would leave this computer. What the page tries is written down instead.
const catchOpening = async (page: Page): Promise<() => Promise<Opened[]>> => {
  await page.evaluate(() => {
    const opened: unknown[] = (window as unknown as { openedByPage: unknown[] }).openedByPage = []
    window.open = (url, name = '', features = '') => {
      opened.push({ how: 'window', url: String(url), name, features, rel: '' })
      return { closed: false, focus() {}, close() {}, opener: null, location: {} } as unknown as Window
    }
    window.addEventListener('click', (event) => {
      const link = (event.target as Element | null)?.closest('a')
      if (!link || event.defaultPrevented || link.origin === location.origin) return
      event.preventDefault()
      opened.push({ how: 'link', url: link.href, name: link.target, features: '', rel: link.rel })
    })
  })
  return () => page.evaluate(() => (window as unknown as { openedByPage: Opened[] }).openedByPage.splice(0))
}
const linksIn = (page: Page, box: string): Promise<{ id: string; text: string; small: string; seen: boolean }[]> => page.evaluate((box) => [...document.querySelectorAll<HTMLElement>(`${box} [data-link]`)].map((el) => {
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()
  return { id: el.dataset['link'] ?? '', text: clean(el.textContent), small: clean(el.querySelector('small')?.textContent ?? el.parentElement?.querySelector(':scope > small')?.textContent), seen: el.checkVisibility() }
}), box)

acceptance('GND-3', 'radio links on both pages: beside the map or in a tab, with their cautions', { browser: true, samples: 14, timeoutMs: 170_000 }, async (check) => {
  const open = await startBrowser(check)
  const links = controlledSource(() => ({ links: LINKS }), { id: 'sample-links', provides: ['links'], ...every }).source
  const server = await serve(check, { sources: [traffic(), links] })
  const names = LINKS.map(({ id }) => id)
  const isRight = (list: Awaited<ReturnType<typeof linksIn>>, where: string): void => {
    assert.deepEqual(list.map(({ id }) => id), names, where)
    for (const [i, { label, detail = '' }] of LINKS.entries()) {
      assert.ok(list[i]!.text.includes(label) && list[i]!.small === detail && list[i]!.seen, `${where}: ${JSON.stringify(list[i])}`); check.sample()
    }
  }
  await check.row('P-E19', async () => {
    const viewer = await open(server), { page } = viewer, opened = await catchOpening(page)
    await openGroup(page, 'links')
    await until(page, 'the links', async () => (await linksIn(page, '#linkRows')).length, 3, 5000)
    isRight(await linksIn(page, '#linkRows'), 'the 3D page')
    for (const { id, url, opensIn } of LINKS) {
      assert.equal(await page.evaluate((id) => document.querySelector<HTMLElement>(`#linkRows [data-link="${id}"]`)!.dataset['opens'], id), opensIn)
      await click(page, `#linkRows [data-link="${id}"]`)
      const tried = await opened()
      assert.deepEqual(tried.map((one) => one.url), [url], `${id} opens once, at its own address`)
      const [{ how, features, name, rel }] = tried as [Opened]
      if (opensIn === 'popup') {
        // A small window of its own beside the map, not a tab.
        const [, w] = /(?:^|,)\s*(?:inner)?width=(\d+)/i.exec(features) ?? [], [, h] = /(?:^|,)\s*(?:inner)?height=(\d+)/i.exec(features) ?? []
        assert.equal(how, 'window'); assert.ok(Number(w) >= 300 && Number(w) <= 700 && Number(h) >= 300 && Number(h) <= 800, `its size: ${features}`)
      } else assert.ok(how === 'link' ? name === '_blank' && /noopener|noreferrer/.test(rel) : !/width=|height=|popup/i.test(features) && name !== '_self', `it opens a tab: ${JSON.stringify(tried)}`)
      check.sample()
    }
    // The map goes on, on the same page.
    assert.deepEqual([new URL(page.url()).pathname, viewer.errors], ['/', []])
    await advance(page, 2 * SEC)
    assert.ok(await page.evaluate(() => globalThis.viewerTest!.page) === 'viewer'); check.sample()
    await page.context().close()
  })
  await check.row('P-I10', async () => {
    const viewer = await open(server, GROUND), { page } = viewer
    await until(page, 'the links', async () => (await linksIn(page, '#links')).length, 3, 5000)
    isRight(await linksIn(page, '#links'), 'the ground map')
    const opened = await catchOpening(page)
    for (const { id, url } of LINKS) {
      const link = await page.evaluate((id) => { const a = document.querySelector<HTMLAnchorElement>(`#links a[data-link="${id}"]`)!; return { url: a.href, target: a.target, rel: a.rel } }, id)
      assert.equal(link.url, url, 'a link a person can copy')
      await click(page, `#links a[data-link="${id}"]`)
      const [tried, ...more] = await opened()
      assert.deepEqual([tried?.url, more], [url, []]); assert.ok(tried?.how === 'window' || (link.target === '_blank' && /noopener|noreferrer/.test(link.rel)), 'the ground map stays open'); check.sample()
    }
    await page.context().close()
    // Without a plugin there is none, and nothing in their place.
    const bare = await open(await serve(check, { sources: [traffic()] }), GROUND)
    await advance(bare.page, 2 * SEC)
    assert.deepEqual([(await linksIn(bare.page, '#links')).length, bare.errors], [0, []]); check.sample()
  })
})
