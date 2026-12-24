// PAR-1P, private: one fake feed drives the old app and the new one, side by side. Both show the same aircraft, in the
// same roles and phases, on the same runways, in the same order, at 20 set moments. What may differ is a row of SPEC
// section 3 and is worked out from the feed and the old answer, never from the new one alone. The recordings and the old
// app are read through OLD_APP; the addresses, callsigns and places in them are nowhere in this repository.
//
// The two clocks are moved together, five seconds of traffic at a time, by the page's clock on the old side and the held
// clock on the new. The old server goes by this computer's time and asks its feed at most every two seconds, so each step
// takes a little more than that.
import assert from 'node:assert/strict'
import type { FlightsReply, Flight, Role } from '@msp-live/model'
import type { Browser, Page } from 'playwright'
import { launchBrowser } from '../harness/browser.ts'
import type { TestServer } from '../harness/browser.ts'
import { acceptance, startOldApp, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { advance, on, openGroup, ready, rowIds, serve, setBox, startBrowser, text } from '../fixtures/page.ts'
import { START } from '../fixtures/resolving.ts'
import { icao } from './support/recordings.ts'
import type { FeedRow } from './support/recordings.ts'
import { oldSeen, openOldPage } from './support/old-page.ts'
import type { OldAircraft, OldPage } from './support/old-page.ts'
import { STEP_MS, cut, morning, rush, serveFeed } from './support/one-feed.ts'
import type { Feed, Traffic } from './support/one-feed.ts'

const ROLE: Record<string, Role> = { arr: 'arriving', dep: 'departing', gnd: 'ground', air: 'passing', veh: 'vehicle' }
const PHASE: Record<string, Flight['phase']['value']> = {
  veh: 'vehicle', roll: 'takeoff-roll', uncertain: 'uncertain', climbing: 'climbing', descending: 'descending', level: 'level', runway: 'on-runway', taxi: 'taxiing', stopped: 'stopped',
}
const ORDER: Role[] = ['arriving', 'departing', 'ground', 'passing', 'vehicle'] // the groups of the list, old js/classify.js CLASS_ORDER
const SHOWN = { arriving: '#n-arr', departing: '#n-dep', ground: '#n-gnd', passing: '#n-air' } as const
const SMALL = { width: 900, height: 600 }
const SERVER_WAIT_MS = 2100            // between two questions to the old server, which answers from memory for 2 s
const TIE_NM = 0.005                   // nearer to each other than this, two aircraft may change places in the list

interface Said { role: Role; phase: string; runway: string; name: string; type: string }
const oldWords = (a: OldAircraft): Said => {
  const role = ROLE[a.role]!, [runway = '', basis] = a.runway.split(' ')
  return { role, phase: PHASE[a.phase]!, name: a.name, type: a.type, runway: role === 'vehicle' || !runway ? '' : `${runway}${basis === 'inferred' ? '?' : ''}` } // a vehicle has no runway in the new contract
}
const newWords = (f: Flight): Said => ({
  role: f.role.value, phase: f.phase.value, name: f.callsign?.value ?? f.registration?.value ?? f.aircraftId.replace(/^icao:/, '').toUpperCase(), type: f.typeCode?.value ?? '',
  runway: f.runway.state === 'known' ? `${f.runway.value.name}${f.runway.value.relation === 'likely' ? '?' : ''}` : '',
})
const FIELDS = ['role', 'phase', 'runway', 'name', 'type'] as const

// What the feed has said of one aircraft so far, for the rows of section 3.
interface Heard { last?: string; high: number; slowFlyer: boolean; callsign?: string | undefined; registration?: string | undefined; type?: string | undefined }

const COUNT = 76
interface Result { facts: Map<string, number>; excused: Map<string, number>; landing: Set<string>; lists: number; swapped: number }
// Opens both on this traffic. What it gives runs them.
const prepare = async (check: Check, openNew: Awaited<ReturnType<typeof startBrowser>>, browser: Browser, traffic: Traffic, moments: readonly number[]): Promise<() => Promise<Result>> => {
  const feed = await serveFeed(check, traffic)
  const app = await startOldApp({ feedUrl: feed.url })
  check.after(app.close)
  const server = await serve(check, { startMs: START, sources: [feed.source] })
  const old = await openOldPage(browser, app, SMALL), { page, errors: newErrors } = await openNew(server, SMALL)
  await old.page.evaluate(() => { const box = document.getElementById('f-veh') as HTMLInputElement; if (!box.checked) box.click() })
  await ready(page)
  await openGroup(page, 'filters')
  await setBox(page, '#f-veh', true)
  // The new server asks at every fifth second of its clock. It is looked at 2.5 s later, when the list has been written.
  const into = await on(page, (t) => t.clock.serverNow) - START
  await advance(page, STEP_MS - (into % STEP_MS) + STEP_MS / 2)
  return () => compare(check, { traffic, moments, feed, server, old, page, newErrors })
}

interface Two { traffic: Traffic; moments: readonly number[]; feed: Feed; server: TestServer; old: OldPage; page: Page; newErrors: string[] }
const compare = async (check: Check, { traffic, moments, feed, server, old, page, newErrors }: Two): Promise<Result> => {
  const { name } = traffic, pack = testPack('kmsp')
  const heard = new Map<string, Heard>(), facts = new Map<string, number>(), excused = new Map<string, number>(), landing = new Set<string>()
  const add = (to: Map<string, number>, key: string): void => { to.set(key, (to.get(key) ?? 0) + 1) }
  const listen = (rows: FeedRow[]): void => {
    for (const row of rows) {
      const id = icao(row.hex), it = heard.get(id) ?? { high: 0, slowFlyer: false }, report = `${row.lat} ${row.lon} ${row.alt_baro}`
      heard.set(id, it)
      if (row.flight?.trim()) it.callsign = row.flight.trim()
      if (row.r) it.registration = row.r
      if (row.t) it.type = row.t
      if (report === it.last) continue
      it.last = report
      it.high = typeof row.alt_baro === 'number' && row.alt_baro - pack.elevationMslFt >= 500 ? it.high + 1 : 0
      if (row.alt_baro === 'ground') it.slowFlyer = false
    }
  }
  // The row of section 3 that allows this difference.
  const allowed = (it: Heard, field: (typeof FIELDS)[number], was: Said, is: Said): string | undefined => {
    if (field === 'name') return was.name !== is.name && (is.name === it.callsign || is.name === it.registration) ? 'C-08' : undefined
    if (field === 'type') return was.type === '' && is.type === it.type ? 'C-08' : undefined
    // The first report of the climb after a take-off: the old page says "on ground" once more.
    if (field === 'role' && was.role === 'ground' && is.role === 'departing' && was.phase === 'climbing' && is.phase === 'climbing') return 'C-41'
    // Twice in a row in the air and 500 ft up, and the old page says "on ground" because it is slow. It lasts until it lands.
    if (it.slowFlyer && is.role !== 'ground' && is.role !== 'vehicle') return 'C-02'
    return undefined
  }

  let lists = 0, swapped = 0
  listen(traffic.steps[0]!)
  for (let step = 1; step <= moments.at(-1)!; step++) {
    const asked = feed.asked, read = feed.read
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, feed.askedAt + SERVER_WAIT_MS - Date.now())))
    feed.step = step
    listen(traffic.steps[step]!)
    await Promise.all([stepOld(old.page), advance(page, STEP_MS, { frameMs: 500 })])
    assert.deepEqual([feed.asked - asked, feed.read - read], [1, 1], `${name}, step ${step}: each app has read the feed once`)
    const then = await oldSeen(old.page)
    assert.equal(then.failed, '', `${name}: the old app has read the feed`)
    for (const [id, a] of Object.entries(then.aircraft)) { const it = heard.get(id); if (it && it.high >= 2 && a.role === 'gnd') it.slowFlyer = true }
    if (!moments.includes(step)) continue

    const at = `${name}, moment ${moments.indexOf(step) + 1}`
    const { flights } = await (await fetch(new URL('/api/v1/flights', server.url))).json() as FlightsReply
    const now = new Map(flights.map((flight) => [flight.aircraftId as string, flight])), ids = Object.keys(then.aircraft)
    assert.deepEqual([...now.keys()].sort(), [...ids].sort(), `${at}: the same aircraft`)
    const wrong: string[] = [], roles = new Map<string, Role>(), unlike = new Set<string>()
    for (const id of ids) {
      const a = then.aircraft[id]!, f = now.get(id)!, was = oldWords(a), is = newWords(f), it = heard.get(id)!
      assert.ok(was.role && was.phase, `an old word this test does not know: ${a.role}, ${a.phase}`)
      assert.ok(Math.abs(f.position.lat - a.at[0]) < 1e-6 && Math.abs(f.position.lon - a.at[1]) < 1e-6, `${at}: ${was.name} at the same place`)
      roles.set(id, is.role)
      if (was.role !== is.role) unlike.add(id)
      for (const field of FIELDS) {
        if (was[field] === is[field]) continue
        const row = allowed(it, field, was, is)
        if (row) add(excused, row)
        else wrong.push(`${was.name} ${field}: ${was[field] || 'nothing'} is now ${is[field] || 'nothing'}`)
      }
      add(facts, is.role); add(facts, is.phase)
      if (is.runway) add(facts, is.runway.endsWith('?') ? 'likely runway' : 'runway')
      check.sample()
    }
    assert.deepEqual(wrong, [], `${at}: differences that belong to no row of section 3`)

    // The counts: what each page writes, against its own aircraft. Those agree already, but for the rows above.
    const count = (role: Role, of: (id: string) => Role): number => ids.filter((id) => of(id) === role).length
    for (const [role, selector] of Object.entries(SHOWN) as [keyof typeof SHOWN, string][]) {
      assert.equal(then.counts[role], count(role, (id) => ROLE[then.aircraft[id]!.role]!), `${at}: the old count of ${role}`)
      assert.equal(await text(page, selector), String(count(role, (id) => roles.get(id)!)), `${at}: the count of ${role}`)
    }
    const landingNow = (await text(page, '#rwyUse')) ?? ''
    assert.equal(landingNow, then.landing, `${at}: the runways in use`)
    if (landingNow) landing.add(landingNow)

    // The list: by group, then the nearest first, by the places the old page has.
    const nm = (id: string): number => { const [lat, lon] = then.aircraft[id]!.at; return Math.hypot((lat - pack.center.lat) * 60, (lon - pack.center.lon) * 60 * Math.cos((pack.center.lat * Math.PI) / 180)) }
    const listed = await rowIds(page)
    assert.deepEqual([...listed].sort(), [...then.order].sort(), `${at}: every one is in the list, once`)
    for (const [list, roleOf, which] of [[then.order, (id: string) => ROLE[then.aircraft[id]!.role]!, 'old'], [listed, (id: string) => roles.get(id)!, 'new']] as const) for (let i = 1; i < list.length; i++) {
      const a = list[i - 1]!, b = list[i]!, by = ORDER.indexOf(roleOf(b)) - ORDER.indexOf(roleOf(a))
      assert.ok(by > 0 || (by === 0 && nm(b) > nm(a) - TIE_NM), `${at}: the ${which} list has ${then.aircraft[a]!.name} (${roleOf(a)}, ${nm(a).toFixed(3)} nm) above ${then.aircraft[b]!.name} (${roleOf(b)}, ${nm(b).toFixed(3)} nm)`)
    }
    const alike = (list: string[]): string[] => list.filter((id) => !unlike.has(id)), before = alike(then.order), after = alike(listed)
    lists += before.length
    swapped += before.filter((id, i) => id !== after[i]).length
  }
  assert.deepEqual([old.errors, newErrors, old.blocked], [[], [], []], `${name}: no errors, and nothing outside this computer was asked`)
  await Promise.all([old.page.context().close(), page.context().close()])
  return { facts, excused, landing, lists, swapped }
}
// The page asks at the end of the first stretch. In the second its runway timer runs, which goes twice a second. What it
// says of an aircraft it keeps for one second, so the third is longer than that.
const stepOld = async (page: Page): Promise<void> => {
  await page.clock.fastForward(STEP_MS - 1700)
  const taken = () => page.evaluate(() => performance.now() - (globalThis.mspLive.state.lastOkAt as number) < 1)
  let done = await taken()
  for (let i = 0; i < 600 && !done; i++) { await new Promise((resolve) => setTimeout(resolve, 50)); done = await taken() }
  assert.ok(done, 'the old page takes the answer of its server')
  await page.clock.fastForward(500)
  await page.clock.fastForward(1200)
}

acceptance('PAR-1P', 'the old app and the new one on one feed: the same aircraft, words, counts and order at 20 set moments', { browser: true, samples: 1200, timeoutMs: 9 * 60_000 }, async (check) => {
  const traffics: [Traffic, number[]][] = [
    [rush(COUNT), [9, 26, 43, 60, 75]], [cut('one recorded morning', 'scripts/fixtures/live-2026-12-12-1006.json.gz', COUNT), [15, 30, 45, 60, 75]],
    [cut('a recorded midday', 'scripts/fixtures/live-2026-12-12-1302.json.gz', COUNT), [15, 30, 45, 60, 75]],
    [await morning('another recorded morning', 'data/recordings/raw-2026-12-11-am.ndjson.gz', Date.parse('2026-12-11T15:30:00Z'), COUNT), [15, 30, 45, 60, 75]],
  ]
  assert.equal(traffics.reduce((sum, [, moments]) => sum + moments.length, 0), 20)
  const openNew = await startBrowser(check), browser = await launchBrowser()
  check.after(() => browser.close())
  // One after the other: opening a page keeps this process busy, and a step must not wait for it.
  const ready: (() => Promise<Result>)[] = []
  for (const [traffic, moments] of traffics) ready.push(await prepare(check, openNew, browser, traffic, moments))
  const results = await Promise.all(ready.map((run) => run()))

  const total = (of: 'facts' | 'excused', key: string): number => results.reduce((sum, result) => sum + (result[of].get(key) ?? 0), 0)
  const all = (of: 'facts' | 'excused') => Object.fromEntries([...new Set(results.flatMap((result) => [...result[of].keys()]))].sort().map((key) => [key, total(of, key)]))
  const lists = results.reduce((sum, { lists }) => sum + lists, 0), swapped = results.reduce((sum, { swapped }) => sum + swapped, 0)
  console.log(`compared ${JSON.stringify(all('facts'))}; allowed by section 3 ${JSON.stringify(all('excused'))}; ${swapped} of ${lists} places in the list differ, all ties`)
  // Two empty pages would agree too.
  for (const [what, atLeast] of Object.entries({ arriving: 50, departing: 50, ground: 300, passing: 200, vehicle: 20, climbing: 50, descending: 50, level: 100, taxiing: 100, stopped: 200, 'on-runway': 5, 'takeoff-roll': 3, runway: 40 })) {
    assert.ok(total('facts', what) >= atLeast, `only ${total('facts', what)} times "${what}", ${atLeast} needed`)
  }
  assert.ok(new Set(results.flatMap(({ landing }) => [...landing])).size >= 2, 'runways in use of more than one kind')
  // And the allowed differences stay what they are: rare.
  const compared = ORDER.reduce((sum, role) => sum + total('facts', role), 0)
  for (const [row, most] of Object.entries({ 'C-41': 4, 'C-02': 12, 'C-08': 12 })) assert.ok(total('excused', row) <= most, `${total('excused', row)} differences by ${row} among ${compared} aircraft`)
  assert.ok(swapped <= lists / 50, `${swapped} of ${lists} places in the list differ`)
})
