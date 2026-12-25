// SRC-7: "The normal source fails, then recovers. Standby is polled only in between; useful data within 5 s of the
// failure." And from docs/ARCHITECTURE.md: the same with the two public feeds as shipped, without any settings.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Ms } from '@msp-live/model'
import { configureSources, findSources, loadConfig } from '@msp-live/server'
import type { ConfiguredSource } from '@msp-live/server'
import { acceptance, repositoryRoot, report } from '../harness/index.ts'
import type { FakeReply } from '../harness/index.ts'
import { MINUTE, SECOND, START, configured, runScheduler, urlOf, webSource } from '../fixtures/scheduler.ts'
import type { Run } from '../fixtures/scheduler.ts'

const LAG = 100, INTERVAL = 2000
const position = (now: Ms) => report({ aircraftId: 'icao:4b1a01', observedAt: now })
const batches = (now: Ms): FakeReply => ({ body: { positions: [position(now)] }, afterMs: LAG })
const broken: Record<string, FakeReply> = {
  'HTTP 500': { status: 500, body: 'no', afterMs: LAG },
  'no answer': { fails: 'never' },
  'no connection': { fails: 'network' },
  'a wrong format': { body: '<html>', afterMs: LAG },
  'told to wait 20 min': { status: 429, body: 'no', headers: { 'Retry-After': '1200' }, afterMs: LAG },
}
const source = (id: string, change: Partial<ConfiguredSource> = {}): ConfiguredSource => configured(webSource(id, { intervalMs: INTERVAL, idleIntervalMs: 10_000 }), change)
const askedAt = (run: Run, id: string): Ms[] => run.web.requests(urlOf(id)).map((r) => r.at - START)
const gave = (run: Run, id: string): Ms[] => run.batches.filter((b) => b.source === id && b.batch.positions?.length).map((b) => b.receivedAt - START)
const active = (run: Run, id: string): boolean => run.scheduler.standings().find((s) => s.id === id)!.active

acceptance('SRC-7', 'a standby is asked only while the normal source is failing', { samples: 5 }, async (check) => {
  for (const [name, reply] of Object.entries(broken)) {
    // Fails for requests made from 60 s to 180 s.
    const from = MINUTE, to = 3 * MINUTE
    const run = await runScheduler([source('spare', { standby: true }), source('normal')], { web(web, clock) {
      web.on(urlOf('normal'), () => { const at = clock.now() - START; return at >= from && at < to ? reply : batches(clock.now()) })
      web.on(urlOf('spare'), () => batches(clock.now()))
    } })
    await run.clock.advance(from - 1)
    assert.deepEqual(askedAt(run, 'spare'), [], `${name}: nothing while the normal source works, nor while it starts`)
    assert.deepEqual([run.health('spare').state, active(run, 'spare')], ['standby', false], name)

    await run.clock.advance(MINUTE)
    // The failure is when the attempt ended, which is what anyone can know of it.
    const failed = run.web.requests(urlOf('normal')).find((r) => r.at - START >= from)!.at - START + (name === 'no answer' ? 3000 : name === 'no connection' ? 0 : LAG)
    const first = gave(run, 'spare')[0]
    assert.ok(first !== undefined && first <= failed + 5 * SECOND, `${name}: data ${first === undefined ? 'never' : `${first - failed} ms after the failure`}`)
    assert.ok(askedAt(run, 'spare')[0]! >= failed, `${name}: not before it failed`)
    assert.deepEqual([run.health('spare').state, active(run, 'spare')], ['ok', true], name)
    assert.ok(['failing', 'resting'].includes(run.health('normal').state), name)

    // It is asked at its own rate for as long as the normal one is out, and the normal one goes on being tried.
    await run.clock.advance(MINUTE)
    const during = askedAt(run, 'spare').filter((t) => t <= run.at()).length
    assert.ok(during >= 0.9 * (run.at() - failed) / INTERVAL - 2, `${name}: ${during} polls of the standby`)
    await run.clock.advance(20 * MINUTE)
    const back = gave(run, 'normal').find((t) => t > failed)
    assert.ok(back !== undefined && back >= to, `${name}: it came back`)
    const late = askedAt(run, 'spare').filter((t) => t > back)
    assert.deepEqual(late, [], `${name}: the standby rests as soon as the normal source works`)
    // No hole in between: a batch from one or the other at least every 5 s.
    const all = run.batches.map((b) => b.receivedAt - START)
    for (let i = 1; i < all.length; i++) assert.ok(all[i]! - all[i - 1]! <= 5 * SECOND + (name === 'no answer' ? 3000 : 0), `${name}: nothing from ${all[i - 1]} to ${all[i]}`)
    assert.deepEqual([run.health('spare').state, run.health('normal').state, active(run, 'spare')], ['standby', 'ok', false], name)
    run.scheduler.stop()
    check.sample()
  }
})

acceptance('SRC-7', 'a standby takes over as quickly the second time', { samples: 2 }, async (check) => {
  const outages = [[MINUTE, 90 * SECOND], [3 * MINUTE, 210 * SECOND]] as const
  const run = await runScheduler([source('spare', { standby: true }), source('normal')], { web(web, clock) {
    web.on(urlOf('normal'), () => { const at = clock.now() - START; return outages.some(([from, to]) => at >= from && at < to) ? broken['HTTP 500']! : batches(clock.now()) })
    web.on(urlOf('spare'), () => batches(clock.now()))
  } })
  await run.clock.advance(5 * MINUTE)
  for (const [from] of outages) {
    const failed = askedAt(run, 'normal').find((t) => t >= from)! + LAG, first = gave(run, 'spare').find((t) => t >= from)
    assert.ok(first !== undefined && first >= failed && first <= failed + 5 * SECOND, `data at ${first}, after a failure at ${failed}`)
    check.sample()
  }
  run.scheduler.stop()
})

acceptance('SRC-7', 'which sources count as the normal ones', { samples: 6 }, async (check) => {
  const run = async (sources: ConfiguredSource[], bad: string[]): Promise<Run> => {
    const r = await runScheduler(sources, { web(web, clock) {
      web.on(/./, (request) => bad.some((id) => request.url === urlOf(id)) ? broken['HTTP 500']! : request.url === urlOf('weather') ? { body: { weather: { observedAt: clock.now(), qnhHpa: 1013 } } } : batches(clock.now()))
    } })
    await r.clock.advance(MINUTE)
    r.scheduler.stop()
    check.sample()
    return r
  }
  const weather = configured(webSource('weather', { provides: ['weather'], intervalMs: INTERVAL }))
  const spare = (): ConfiguredSource => source('spare', { standby: true })
  assert.equal(askedAt(await run([source('one'), source('two'), spare()], ['one']), 'spare').length, 0, 'every normal source must be out')
  assert.ok(askedAt(await run([source('one'), source('two'), spare()], ['one', 'two']), 'spare').length >= 25)
  assert.ok(askedAt(await run([source('one'), weather, spare()], ['one']), 'spare').length >= 25, 'a source of another kind is no help')
  assert.equal(askedAt(await run([source('one'), weather, spare()], ['weather']), 'spare').length, 0, 'nor is its failure a reason')
  assert.ok(askedAt(await run([source('one', { enabled: false }), spare()], []), 'spare').length >= 25, 'one that is off does not count')
  const off = await run([source('one'), source('spare', { standby: true, enabled: false })], ['one'])
  assert.deepEqual([askedAt(off, 'spare').length, off.health('spare').state], [0, 'off'], 'and a standby that is off is never asked')
})

acceptance('SRC-7', 'the public plugins with no settings: adsb.fi, with adsb.lol only while it is out', { samples: 5 }, async (check) => {
  const found = await findSources([join(repositoryRoot, 'sources'), join(repositoryRoot, 'no-such-folder')])
  const sources = configureSources(found, loadConfig(undefined, {}).config, {})
  const how = Object.fromEntries(sources.map((s) => [s.source.id, !s.enabled ? 'off' : s.standby ? 'standby' : 'on']))
  // SPEC.md, "Sources to build".
  assert.deepEqual(how, { 'adsb-fi': 'on', 'adsb-lol': 'standby', 'readsb-local': 'off', metar: 'on', adsbdb: 'off', 'vrs-routes': 'on', simulator: 'off' }); check.sample()

  const fi = /^https:\/\/opendata\.adsb\.fi\//, lol = /^https:\/\/api\.adsb\.lol\//
  const rows = [{ hex: '4b1a01', lat: 44.9, lon: -93.1, alt_baro: 5000, gs: 200, track: 90, seen_pos: 0.5, flight: 'TST101' }]
  const from = MINUTE, to = 3 * MINUTE
  const run = await runScheduler(sources, { pack: 'kmsp', web(web, clock) {
    web.on(/^https:\/\/aviationweather\.gov\//, { body: [] })
    web.on(fi, () => { const at = clock.now() - START; return at >= from && at < to ? { status: 503, body: 'no', afterMs: LAG } : { body: { now: clock.now() / 1000, aircraft: rows }, afterMs: LAG } })
    // Refuses every tenth request until the next minute, as the real one was seen to do (old feeds.mjs:58).
    web.on(lol, (_, nth) => nth % 10 === 0 ? { status: 429, headers: { 'Retry-After': String(60 - Math.floor((clock.now() - START) / 1000) % 60) }, body: 'no', afterMs: LAG } : { body: { now: clock.now(), ac: rows }, afterMs: LAG })
  } })
  await run.clock.advance(from - 1)
  assert.equal(run.web.requests(lol).length, 0)
  assert.ok(run.web.requests(fi).length >= 27); check.sample()
  await run.clock.advance(20 * SECOND)
  const failed = run.web.requests(fi).find((r) => r.at - START >= from)!.at - START + LAG
  const first = run.batches.find((b) => b.source === 'adsb-lol')
  assert.ok(first && first.receivedAt - START <= failed + 5 * SECOND && first.batch.positions![0]!.aircraftId === 'icao:4b1a01', 'useful data within 5 s'); check.sample()
  await run.clock.advance(100 * SECOND)
  const requests = run.web.requests(lol).map((r) => r.at - START), refused = requests[9]! + LAG
  assert.ok(requests[10]! >= 2 * MINUTE && requests[10]! >= refused, `asked again at ${requests[10]}, before its minute was over`); check.sample()
  await run.clock.advance(5 * MINUTE)
  const back = run.batches.find((b) => b.source === 'adsb-fi' && b.receivedAt - START > to)!.receivedAt - START
  assert.ok(run.web.requests(lol).every((r) => r.at - START <= back)); check.sample()
  run.scheduler.stop()
})
