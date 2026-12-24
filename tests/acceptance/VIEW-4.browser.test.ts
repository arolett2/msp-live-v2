// VIEW-4: what the page says and draws when the sources fail, and when the server is gone. The traffic is invented and
// flies straight on, so how far an aircraft may drift, and where it is when reports return, can be worked out here.
import assert from 'node:assert/strict'
import type { FlightsReply, Ms } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { acceptance, controlledSource } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { startServer } from '../harness/browser.ts'
import {
  KT, MINUTE, SECOND, act, advance, batchOf, drawn, flightsOf, hex, movers, noErrors, openBlock, openViewer, post, press, readings, settled, skip, startFrames, stopFrames, until,
} from '../fixtures/frame-page.ts'
import type { Mover, Place, Reading } from '../fixtures/frame-page.ts'

const LAG_MS = 1000                    // every report is a second old when it arrives
const world = movers()
// Up to 400 s of flight stays in range. Two on the ground: one taxiing, one faster than 30 kt.
const FLEET: Mover[] = [
  { callsign: 'TST1', typeCode: 'A320', category: 'A3', eastM: 3000, northM: -20_000, track: 0, kt: 240, heightFt: 5000 },
  { callsign: 'TST2', typeCode: 'B77W', category: 'A5', eastM: -60_000, northM: 12_000, track: 90, kt: 450, heightFt: 33_000 },
  { callsign: 'TST3', typeCode: 'C172', category: 'A1', eastM: -9000, northM: 14_000, track: 180, kt: 110, heightFt: 3000 },
  { callsign: 'TST4', typeCode: 'E75L', category: 'A3', eastM: 30_000, northM: -9000, track: 270, kt: 300, heightFt: 15_000 },
  { callsign: 'TST5', typeCode: 'B738', category: 'A3', eastM: 25_000, northM: -30_000, track: 0, kt: 260, heightFt: 14_000, fpm: -900 },
  { callsign: 'TST6', typeCode: 'CRJ9', category: 'A3', eastM: -25_000, northM: 30_000, track: 180, kt: 280, heightFt: 6000, fpm: 1500 },
  { callsign: 'TST7', typeCode: 'EC35', category: 'A7', eastM: -6000, northM: -6000, track: 90, kt: 90, heightFt: 1500 },
  { callsign: 'TST8', typeCode: 'A321', category: 'A3', eastM: -1500, northM: -300, track: 90, kt: 14, heightFt: undefined },
  { callsign: 'TST9', typeCode: 'B739', category: 'A3', eastM: -900, northM: -3500, track: 0, kt: 42, heightFt: undefined },
  { callsign: 'TST10', typeCode: 'A319', category: 'A3', eastM: 600, northM: 500, track: 270, kt: 0, heightFt: undefined },
].map(({ heightFt, ...rest }, i) => ({ ...rest, id: hex(i + 1), ...(heightFt === undefined ? {} : { heightFt }) }) as Mover)
const IDS = FLEET.map((m) => m.id).sort()

interface Feed extends ReturnType<typeof controlledSource> { name: string; good: Ms[]; rejected?: { count: number; sample: string } }
const feed = (name: string): Feed => {
  const good: Ms[] = []
  const made: Feed = Object.assign(controlledSource((now) => {
    good.push(now)
    const { rejected } = made
    delete made.rejected               // in one reply only
    return { ...batchOf(now, FLEET.map((m) => world.report(m, now - LAG_MS))), ...(rejected ? { rejected } : {}) }
  }, { id: name.toLowerCase().replace(' ', '-'), name, idleIntervalMs: 2000 }), { name, good })
  return made
}
const lastGood = (feeds: Feed[], at = Infinity): Ms => Math.max(...feeds.flatMap(({ good }) => good.filter((t) => t <= at)))

// ---------------------------------------------------------------- the words

const FAILING = /^Live feeds not responding – (showing last known positions|no data yet) · retrying in (\d+)s$/
const LOST = /^Lost contact with the server – showing last known positions · retrying in (\d+)s$/

// The words are written every 250 ms, so they are right when they were right at some moment in the last 300 ms. In held
// time the server goes first, by steps of up to 250 ms, so that the page may have had an answer from a little ahead.
function rightWords({ now, status, level }: Reading, feeds: Feed[]): void {
  const problems: string[] = []
  for (let at = now; at >= now - 300; at -= 25) for (const known of [at, Math.min(now, at + 250)]) {
    const age = Math.max(0, at - lastGood(feeds, known)) / 1000, near = (shown: string | undefined, by: number) => shown !== undefined && Math.abs(Number(shown) - age) <= by
    const answered = feeds.filter(({ good }) => good.some((t) => t <= known && t >= at - 20_000)).map(({ name }) => name).join(' + ')
    const live = /^Live · updated (\d+\.\d)s ago · (.+)$/.exec(status), late = /^Delayed · last update (\d+)s ago$/.exec(status), old = /^No update for (\d+) (s|min)$/.exec(status)
    if (age < 6 ? level === 'live' && near(live?.[1], 0.051) && live?.[2] === answered
      : age < 20 ? level === 'delayed' && near(late?.[1], 1)
        : level === 'old' && (old?.[2] === 'min' ? Math.abs(Number(old[1]) * 60 - age) <= 60 : near(old?.[1], 1))) return
    problems.push(`${age.toFixed(2)} s, ${answered}`)
  }
  assert.fail(`"${status}" (${level}) at ${problems[0]} after the last good answer`)
}
/** The number in the banner is the time to the next attempt, which the feeds have noted by now. One that is due at this
 * very moment, or in the 250 ms by which the server may be ahead, may have failed already: then it is the one after. */
function countsDown(shown: { now: Ms; seconds: number }[], feeds: Feed[]): void {
  const attempts = feeds.flatMap(({ polls }) => polls).sort((a, b) => a - b)
  for (const { now, seconds } of shown) {
    const right = [now, now - 300].some((at) => [attempts.find((t) => t >= at), attempts.find((t) => t > Math.min(now, at + 250))].some((next) =>
      next !== undefined && Math.abs((next - at) / 1000 - seconds) <= 1))
    assert.ok(right, `the banner says ${seconds} s at ${now}; attempts at ${attempts.filter((t) => Math.abs(t - now) < 60_000)}`)
  }
  assert.ok(new Set(shown.map(({ seconds }) => seconds)).size >= 5, `it counts down: ${shown.map(({ seconds }) => seconds)}`)
}
const sceneFilter = (page: Page) => page.evaluate(() => getComputedStyle(document.getElementById('scene')!).filter)
const grey = (page: Page) => until(page, 'the map is grey: saturation 0.5, brightness 0.85', () => getComputedStyle(document.getElementById('scene')!).filter === 'saturate(0.5) brightness(0.85)', 5000)
const notGrey = (page: Page) => until(page, 'the map is in full colour again', () => /^(none|saturate\(1\) brightness\(1\))$/.test(getComputedStyle(document.getElementById('scene')!).filter), 5000)

// ---------------------------------------------------------------- the drawing

const mps = (m: Mover) => m.kt * KT
// PARITY P-C11: 10 s in the air, 6 s on the ground, 4 s when taxiing under 30 kt, and the report's own delay besides.
const carriedS = (m: Mover) => (m.heightFt !== undefined ? 10 : m.kt < 30 ? 4 : 6) + LAG_MS / 1000

/** From the last good answer to the next: on along its track as far as predicted, no further, and then still. */
function driftsThenHolds(m: Mover, places: Place[], from: Ms, to: Ms): void {
  const reportedAt = from - LAG_MS, most = mps(m) * carriedS(m), climbs = ((m.fpm ?? 0) / 60) * carriedS(m) * 0.3048
  const during = places.filter(({ now }) => now >= from + 500 && now < to - 300)
  assert.ok(during.length > 60, `${m.callsign}: ${during.length} frames`)
  const height0 = during[0]!.heightM - (Math.min(carriedS(m), (during[0]!.now - reportedAt) / 1000) / carriedS(m)) * climbs
  for (const place of during) {
    const { ahead, right } = world.apart(m, place, reportedAt), after = `${((place.now - from) / 1000).toFixed(1)} s after the last answer`
    assert.ok(ahead <= most + 2 && ahead >= -mps(m) - 2, `${m.callsign} is ${ahead.toFixed(1)} m ahead of its last report ${after}; predicted at most ${most.toFixed(1)}`)
    assert.ok(Math.abs(right) <= 2, `${m.callsign} is ${right.toFixed(1)} m beside its track ${after}`)
    assert.ok((place.heightM - height0) * Math.sign(climbs || 1) <= Math.abs(climbs) + 5, `${m.callsign} went from ${height0.toFixed(0)} to ${place.heightM.toFixed(0)} m ${after}; predicted ${climbs.toFixed(0)} m`)
  }
  const held = during.filter(({ now }) => now >= from + 18_000).map((place) => world.apart(m, place, reportedAt).ahead)
  assert.ok(held.length > 10, `${m.callsign}: ${held.length} frames while held`)
  assert.ok(Math.min(...held) >= most - 3, `${m.callsign} drifted only ${Math.min(...held).toFixed(1)} m of the predicted ${most.toFixed(1)}`)
  assert.ok(Math.max(...held) - Math.min(...held) <= 0.5, `${m.callsign} moved ${(Math.max(...held) - Math.min(...held)).toFixed(2)} m while it should hold`)
}

/** After the outage: from where it was held to where it is, in about a second, over many frames, and not past it. */
function easesBack(m: Mover, places: Place[], back: Ms): void {
  const frames = places.filter(({ now }) => now >= back - 500).map((place) => ({ now: place.now, at: world.apart(m, place, back).ahead }))
  const first = frames.findIndex((frame, i) => i > 0 && frame.at - frames[i - 1]!.at > 0.05)
  assert.ok(first > 0, `${m.callsign} moves on after the outage`)
  const started = frames[first - 1]!.now, behind = (frame: { now: Ms; at: number }) => (mps(m) * (frame.now - back)) / 1000 - frame.at
  assert.ok(started - back <= 600, `${m.callsign} moves on ${started - back} ms after the first answer`)
  const gap = behind(frames[first - 1]!)
  // Easing towards something that moves stays a little behind it: the old app by 0.45 s of flight.
  const trailing = mps(m) * 0.6
  assert.ok(gap > 10 * trailing, `${m.callsign} was held ${gap.toFixed(0)} m behind its true place`)
  const after = (seconds: number) => {
    const frame = frames.find(({ now }) => now >= started + seconds * 1000)
    assert.ok(frame, `${m.callsign}: a frame ${seconds} s later`)
    return behind(frame)
  }
  assert.ok(after(0.2) >= 0.3 * gap, `${m.callsign}: ${after(0.2).toFixed(0)} m of ${gap.toFixed(0)} left after 0.2 s, that is a jump`)
  assert.ok(after(1) <= 0.25 * gap + trailing, `${m.callsign}: ${after(1).toFixed(0)} m of ${gap.toFixed(0)} left after 1 s, that is slow`)
  assert.ok(after(3) <= 0.01 * gap + trailing + 2, `${m.callsign}: ${after(3).toFixed(0)} m of ${gap.toFixed(0)} left after 3 s`)
  for (let i = first; i < frames.length; i++) {
    const step = frames[i]!.at - frames[i - 1]!.at
    assert.ok(step <= 0.25 * gap, `${m.callsign} moves ${step.toFixed(0)} m of ${gap.toFixed(0)} in one frame`)
    assert.ok(step >= -0.05, `${m.callsign} moves back ${(-step).toFixed(2)} m`)
    assert.ok(behind(frames[i]!) >= -2, `${m.callsign} is ${(-behind(frames[i]!)).toFixed(1)} m past its true place`)
  }
}
const MOVING = FLEET.filter((m) => m.kt > 0)
const nobodyVanishes = (said: Reading[]): void => {
  for (const { now, ids, drawn: shown } of said) {
    assert.deepEqual([...ids].sort(), IDS, `known to the page at ${now}`)
    assert.deepEqual([...shown].sort(), IDS, `drawn at ${now}`)
  }
}

const open = async (check: Check, feeds: Feed[]) => {
  const opened = await openViewer(check, { sources: feeds.map(({ source }) => source), settings: { map: 'plain' } })
  await advance(opened.page, 12_000, { frameMs: 50 })
  return opened
}

// ---------------------------------------------------------------- the parts

acceptance('VIEW-4', 'all sources fail for half a minute', { browser: true, samples: 100, timeoutMs: 170_000 }, async (check) => {
  const feeds = [feed('North feed'), feed('South feed')], opened = await open(check, feeds), { page } = opened
  const colour = await sceneFilter(page)
  await startFrames(page, IDS)
  const before = await readings(page, 6_000, 500)
  const secret = 'open sesame 0451'
  for (const f of feeds) f.fail = new Error(secret)
  const failedAt = before.at(-1)!.now, good = lastGood(feeds)
  const during = await readings(page, 30_000, 500)
  await grey(page)
  const html = await page.evaluate(() => document.documentElement.outerHTML)
  const transition = await page.evaluate(() => { const s = getComputedStyle(document.getElementById('scene')!); return `${s.transitionProperty} ${s.transitionDuration}` })
  for (const f of feeds) f.fail = undefined
  const after = await readings(page, 15_000, 500) // the attempts wait 5, 10 and 20 s, so the next is about 37 s after the first failure
  await notGrey(page)
  const places = await stopFrames(page), all = [...before, ...during, ...after]
  const back = Math.min(...feeds.flatMap((f) => f.good.filter((t) => t > failedAt)))
  assert.ok(back - good > 30_000 && back < after.at(-1)!.now - 4000, `the first good answer comes ${(back - good) / 1000} s after the last`)

  await check.row('P-A04', () => {
    for (const reading of all) { rightWords(reading, feeds); check.sample() }
    assert.deepEqual([...new Set(all.map(({ level }) => level))], ['live', 'delayed', 'old'], 'live, then delayed, then old')
    assert.equal(after.at(-1)!.level, 'live')
  })
  await check.row('P-A05', () => {
    const shown: { now: Ms; seconds: number }[] = []
    for (const { now, banner } of all) {
      const failing = now - lastGood(feeds, now)
      if (failing < 10_000) { if (now < good + 10_000 || now > back + 500) assert.equal(banner, undefined, `${failing} ms after a good answer`) } else if (failing >= 12_000) {
        assert.ok(banner, `a banner ${failing} ms after the last good answer`)
        assert.equal(banner.kind, 'sources-failing')
        const words = FAILING.exec(banner.text)
        assert.equal(words?.[1], 'showing last known positions', banner.text)
        shown.push({ now, seconds: Number(words![2]) })
      }
    }
    assert.ok(shown.length >= 30, `${shown.length} readings with a banner`)
    countsDown(shown, feeds)
    assert.ok(!html.includes(secret), 'the raw error is nowhere on the page')
  })
  await check.row('P-A11', () => {
    assert.match(colour, /^(none|saturate\(1\) brightness\(1\))$/, 'full colour before')
    assert.match(transition, /(filter|all).*\b0\.6s/, 'over 0.6 s')
    for (const { now, stale } of all) {
      const failing = now - lastGood(feeds, now)
      if (failing >= 12_000) assert.ok(stale, `grey ${failing} ms after the last good answer`)
      if (now < good + 10_000 || now > back + 500) assert.ok(!stale, `not grey ${failing} ms after a good answer`)
    }
  })
  nobodyVanishes(all)
  for (const m of FLEET) { driftsThenHolds(m, places[m.id]!, good, back); check.sample() }
  for (const m of MOVING) { easesBack(m, places[m.id]!, back); check.sample() }
  await noErrors(opened)
})

acceptance('VIEW-4', 'all sources fail for three minutes', { browser: true, samples: 50, timeoutMs: 170_000 }, async (check) => {
  const feeds = [feed('North feed')], opened = await open(check, feeds), { page, server } = opened
  await startFrames(page, IDS)
  await post(page, '/api/v1/dev/outage', { failing: true })
  const { positions: { lastOkAt: good } } = await flightsOf(server)
  assert.ok(good, 'there was a good answer')
  const during = await readings(page, 3 * MINUTE, 3_000, { frameMs: 100, serverStepMs: 1000 })
  const { flights } = await flightsOf(server)
  assert.deepEqual([flights.map((flight) => flight.aircraftId).sort(), flights.filter((flight) => !flight.held)], [IDS, []], 'the server holds them all')
  for (const { now, banner, level, status, stale } of during) {
    if (now - good < 12_000) continue
    assert.equal(banner?.kind, 'sources-failing', `${now - good} ms after the last good answer`)
    assert.match(banner!.text, FAILING)
    assert.ok(stale)
    if (now - good > 20_500) assert.ok(level === 'old' && /^No update for \d+ (s|min)$/.test(status), `"${status}" (${level})`)
    check.sample()
  }
  await post(page, '/api/v1/dev/outage', { failing: false })
  const cleared = during.at(-1)!.now
  // Up to 5 min may pass before the next attempt. Coarse steps up to it, then every frame.
  await advance(page, 500)
  for (let tries = 0; tries < 3 && !feeds[0]!.good.some((t) => t >= cleared); tries++) {
    const { positions, serverNow } = await flightsOf(server), wait = (positions.retryAt ?? serverNow) - serverNow - 1000
    assert.ok(wait <= 5 * MINUTE, `the next attempt is in ${wait / 1000} s`)
    if (wait > 0) await skip(page, wait)
    await advance(page, 2_000)
  }
  const back = feeds[0]!.good.find((t) => t >= cleared)
  assert.ok(back, 'the source is asked again')
  const after = await readings(page, 6_000, 500), places = await stopFrames(page)
  assert.ok(!after.at(-1)!.banner && !after.at(-1)!.stale && after.at(-1)!.level === 'live', `all is well again: ${JSON.stringify(after.at(-1))}`)
  nobodyVanishes([...during, ...after])
  for (const m of FLEET) { driftsThenHolds(m, places[m.id]!, good, back); check.sample() }
  for (const m of MOVING) { easesBack(m, places[m.id]!, back); check.sample() }
  await noErrors(opened)
})

acceptance('VIEW-4', 'one of two sources fails, and a source sends bad rows', { browser: true, samples: 60 }, async (check) => {
  const north = feed('North feed'), south = feed('South feed'), feeds = [north, south], opened = await open(check, feeds), { page } = opened
  north.fail = new Error('made to fail')
  await check.row('P-A04', async () => {
    const said = await readings(page, 26_000, 1000, { frameMs: 100 })
    for (const reading of said) {
      rightWords(reading, feeds)
      assert.ok(!reading.banner && !reading.stale, 'one working source is enough'); check.sample()
    }
    assert.ok(said[0]!.status.endsWith('North feed + South feed') && said.at(-1)!.status.endsWith('ago · South feed'), `${said[0]!.status}; ${said.at(-1)!.status}`)
  })
  await check.row('P-A06', async () => {
    south.rejected = { count: 3, sample: 'row 7 has no longitude' }
    const known = south.good.length, said = await readings(page, 20_000, 500, { frameMs: 100 }), at = south.good[known]!
    for (const { now, banner, stale } of said) {
      if (now >= at + 400 && now <= at + 14_900) {
        assert.equal(banner?.kind, 'bad-rows', `${now - at} ms after the bad rows`)
        assert.equal(banner.text, 'Bad data from feed – 3 entries skipped')
        assert.ok(banner.title.includes('row 7 has no longitude'), `the tooltip has a sample: "${banner.title}"`)
      } else if (now < at || now >= at + 15_400) assert.equal(banner, undefined, `${now - at} ms after the bad rows`)
      assert.ok(!stale, 'bad rows do not make the map grey'); check.sample()
    }
    // Failing sources matter more than bad rows.
    south.rejected = { count: 1, sample: 'row 2' }
    const next = south.good.length
    await advance(page, 2_500, { frameMs: 100 })
    assert.equal(south.good.length > next, true, 'the bad row has arrived')
    south.fail = new Error('made to fail')
    const worse = await readings(page, 14_000, 500, { frameMs: 100 })
    const failing = worse.filter(({ now }) => now - lastGood(feeds) >= 12_000)
    assert.ok(failing.length > 0 && failing.every(({ banner }) => banner?.kind === 'sources-failing'), JSON.stringify(failing[0]?.banner))
  })
  await noErrors(opened)
})

acceptance('VIEW-4', 'a source that has never answered', { browser: true, samples: 30 }, async (check) => {
  const only = feed('North feed'), good = only.answer
  only.answer = () => new Promise(() => {}) // the core gives up after 3 s and calls it a time-out
  const opened = await openViewer(check, { sources: [only.source], settings: { map: 'plain' } }), { page } = opened
  const counts = () => page.evaluate(() => ['n-arr', 'n-dep', 'n-gnd', 'n-air'].map((id) => document.getElementById(id)!.textContent))
  const began = await page.evaluate(() => (viewerTest as TestSurface).clock.serverNow)
  const said = await readings(page, 24_000, 500)
  await check.row('P-A04', async () => {
    assert.deepEqual([said[0]!.status, said[0]!.level], ['Connecting…', 'connecting'])
    for (const { status, level } of said) {
      assert.ok(['Connecting…', 'No data yet'].includes(status) && level !== 'live' && level !== 'delayed', `"${status}" (${level})`); check.sample()
    }
    assert.equal(said.at(-1)!.status, 'No data yet')
    assert.deepEqual(await counts(), ['–', '–', '–', '–'], 'no counts before the first data')
  })
  await check.row('P-A05', async () => {
    for (const { now, banner } of said) {
      if (now - began < 10_000) assert.equal(banner, undefined, `${now - began} ms after opening`)
      if (now - began < 12_000) continue
      assert.equal(banner?.kind, 'sources-failing', `${now - began} ms after opening`)
      assert.equal(FAILING.exec(banner.text)?.[1], 'no data yet', banner.text)
      assert.match(banner.title, /timed out/i, 'the tooltip has the kind of error')
      assert.doesNotMatch(await page.locator('body').innerText(), /timed out|time-?out/i, 'only the tooltip has it')
    }
    only.answer = good
    for (let passed = 0; only.good.length === 0; passed += 5000) {
      assert.ok(passed < 5 * MINUTE, 'the source is asked again within 5 min')
      await skip(page, 5000)
    }
    const [last] = (await readings(page, 1000, 1000))
    assert.ok(last!.level === 'live' && !last!.banner, JSON.stringify(last))
    assert.ok((await counts()).every((count) => /^\d+$/.test(count ?? '')), 'counts once there is data')
  })
  await noErrors(opened)
})

acceptance('VIEW-4', 'the server itself stops, and comes back', { browser: true, samples: 60, timeoutMs: 170_000 }, async (check) => {
  const feeds = [feed('North feed')], { page, server, seen, stopServer } = await open(check, feeds)
  await startFrames(page, IDS)
  const good = lastGood(feeds), stopped = await page.evaluate(() => (viewerTest as TestSurface).clock.serverNow)
  await stopServer()
  await until(page, 'the page notices that its stream has ended', () => (viewerTest as TestSurface).connection().state !== 'open')
  const said = await readings(page, 40_000, 500, { server: false })
  await check.row('P-A05', () => {
    const seconds: number[] = []
    for (const { now, banner, stale } of said) {
      const since = now - stopped
      if (now - good < 10_000) assert.equal(banner, undefined, `${now - good} ms after the last good answer`)
      if (since < 12_000) continue
      assert.equal(banner?.kind, 'server-lost', `${since} ms after the server stopped`)
      const words = LOST.exec(banner.text)
      assert.ok(words, banner.text)
      assert.ok(stale)
      seconds.push(Number(words[1])); check.sample()
    }
    assert.ok(new Set(seconds).size >= 3, `it counts down: ${seconds}`)
    assert.ok(said.every(({ banner }) => banner?.kind !== 'sources-failing'), 'the sources are not blamed')
  })
  const long = await readings(page, 140_000, 5_000, { server: false, frameMs: 100 }), places = await stopFrames(page), now = long.at(-1)!.now
  assert.ok(long.every(({ banner }) => banner?.kind === 'server-lost'), 'still said after three minutes')
  nobodyVanishes([...said, ...long])
  for (const m of FLEET) { driftsThenHolds(m, places[m.id]!, good, now); check.sample() }

  // The same address, a new run of the server.
  const again = await startServer({ sources: feeds.map(({ source }) => source), settings: { map: 'plain', server: { port: Number(new URL(server.url).port) } }, startMs: now, heldClock: true })
  check.after(again.close)
  for (let tries = 0; await page.evaluate(() => (viewerTest as TestSurface).connection().state) !== 'open'; tries++) {
    assert.ok(tries < 120, 'the page finds the server again within 2 min')
    await advance(page, 1000, { server: false, frameMs: 100 })
    await page.waitForTimeout(50)      // a real connection takes real time
  }
  await settled(page)
  const after = await readings(page, 8_000, 1000), last = after.at(-1)!
  assert.ok(!last.banner && !last.stale && last.level === 'live', `all is well again: ${JSON.stringify(last)}`)
  assert.deepEqual([...last.drawn].sort(), IDS)
  for (const m of FLEET) {
    const there = await drawn(page, m.id), { ahead, right } = world.apart(m, there!, last.now)
    assert.ok(Math.abs(ahead) <= mps(m) * 0.6 + 5 && Math.abs(right) <= 5, `${m.callsign} is ${ahead.toFixed(0)} m ahead of and ${right.toFixed(0)} m beside its true place`); check.sample()
  }
  assert.deepEqual([await page.evaluate(() => (viewerTest as TestSurface).counters().errors), seen.blocked], [[], []]) // the console does report a server that is gone
})

acceptance('VIEW-4', 'a replay is never grey', { browser: true, step: 6, samples: 3 }, async (check) => {
  const feeds = [feed('North feed')], opened = await open(check, feeds), { page } = opened
  await skip(page, 3 * MINUTE)
  feeds[0]!.fail = new Error('made to fail')
  await skip(page, 15 * SECOND)
  await check.row('P-A11', async () => {
    await grey(page); check.sample()
    await openBlock(page, 'demos')
    await press(page, '#btnReplay')
    await advance(page, 500)
    await act('see the replay bar', page.locator('#timeline').waitFor({ state: 'visible' }))
    await settled(page)
    await advance(page, 500)
    await notGrey(page)
    const [reading] = await readings(page, 500, 500)
    assert.deepEqual([reading!.stale, reading!.banner, reading!.level, reading!.status], [false, undefined, 'replay', 'Replay · recorded traffic, not live']); check.sample()
    await press(page, '#tlLive')
    await advance(page, 500)
    await grey(page); check.sample()
  })
})
