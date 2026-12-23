// VIEW-6: labels. Never two over each other, and calm. The rules of who wins are tried on the pure choice first
// (createDeclutter), then on the page with invented aircraft placed over each other.
import assert from 'node:assert/strict'
import type { AirportReply, PositionReport } from '@msp-live/model'
import { createDeclutter } from '@msp-live/viewer'
import type { Declutter, LabelWish, Rect, TestSurface } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { acceptance, controlledSource, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import {
  FT, KT, MINUTE, START, act, advance, arrived, batchOf, flightsOf, get, hex, movers, noErrors, openBlock, openViewer, press, setGroup, settled, skip, soon,
} from '../fixtures/frame-page.ts'
import type { Mover } from '../fixtures/frame-page.ts'

// ---------------------------------------------------------------- watching all labels, every frame

interface Watched { problems: string[]; counted: number; seenChanges: number; frames: number; fewest: number; most: number; largestStep: number }
// Labels are chosen every 120 ms and fade in 150, so two that come together may touch for a moment: until the next
// choice, and then until the one that goes is half gone. That is 200 ms at most. The old test allowed for the same, by
// looking only at the moments of choice and only at labels over half opaque.
const TOUCH_FRAMES = 12
const watchLabels = (page: Page, ms: number): Promise<Watched> => soon(`${ms} ms of labels`, page.evaluate(async ([time, touch]) => {
  const t = viewerTest as TestSurface, before = t.counters().labelChanges, selected = t.snapshot().ui.selected
  const meet = (a: Rect, b: Rect) => a.x + 0.5 < b.x + b.width && b.x + 0.5 < a.x + a.width && a.y + 0.5 < b.y + b.height && b.y + 0.5 < a.y + a.height
  const panels = [...document.querySelectorAll('[data-chrome]')].filter((el) => el.checkVisibility()).map((el) => ({ name: el.id || el.className, ...el.getBoundingClientRect().toJSON() as Rect }))
  const out = { problems: [] as string[], counted: 0, seenChanges: 0, frames: 0, fewest: Infinity, most: 0, largestStep: 0 }
  let touching = new Map<string, number>(), last: Map<string, number> | undefined
  const stop = t.frames.each(() => {
    const all = t.labels(), solid = all.filter((label) => label.opacity > 0.5), now = new Map<string, number>()
    const touches = (name: string) => {
      const frames = (touching.get(name) ?? 0) + 1
      now.set(name, frames)
      if (frames === touch + 1 && out.problems.length < 10) out.problems.push(name)
    }
    solid.forEach((a, i) => {
      for (const b of solid.slice(i + 1)) if (meet(a.rect, b.rect)) touches(`${a.text} (${a.kind}) and ${b.text} (${b.kind})`)
      if (selected === undefined || a.kind !== 'aircraft') for (const panel of panels) if (meet(a.rect, panel)) touches(`${a.text} (${a.kind}) and the panel ${panel.name}`)
    })
    touching = now
    const opacities = new Map(all.map((label) => [label.key, label.opacity]))
    if (last) {
      for (const [key, opacity] of opacities) {
        const was = last.get(key)
        if ((was ?? 0) > 0.5 !== opacity > 0.5) out.seenChanges++
        if (was !== undefined) out.largestStep = Math.max(out.largestStep, Math.abs(opacity - was))
      }
      for (const [key, was] of last) if (was > 0.5 && !opacities.has(key)) out.seenChanges++
    }
    last = opacities
    out.frames++; out.fewest = Math.min(out.fewest, solid.length); out.most = Math.max(out.most, solid.length)
  }, [])
  await t.clock.advance(time, { drawEvery: 1_000_000, serverStepMs: 1000 })
  stop()
  out.counted = t.counters().labelChanges - before
  return out
}, [ms, TOUCH_FRAMES] as const), 120_000)

acceptance('VIEW-6', 'on a rush no labels overlap and at most two change in a second, in every view', { browser: true, samples: 13, timeoutMs: 280_000 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'rush', settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page, server } = opened
  await advance(page, 15_000, { frameMs: 50 })
  const { pack } = await get<AirportReply>(server, '/api/v1/airport')
  const views = await page.locator('#viewButtons button[data-view]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-view')!))
  assert.equal(views.length, pack.views.length + 1 + pack.runwayEnds.length, `a button for every view: ${views}`)
  let most = 0
  for (const view of views) {
    await press(page, `#viewButtons button[data-view="${view}"]`)
    await arrived(page)
    await advance(page, 3_000)         // labels that were hidden take a moment to come back
    const seen = await watchLabels(page, 10_000)
    assert.ok(seen.frames >= 590, `${view}: ${seen.frames} frames`)
    assert.deepEqual(seen.problems, [], `${view}: labels on top of each other, or on a panel, for over 0.2 s`)
    assert.ok(seen.fewest >= 1, `${view}: there are labels`)
    assert.ok(seen.counted <= 20, `${view}: ${seen.counted} labels shown or hidden in 10 s, at most 20`)
    assert.ok(seen.seenChanges <= 20, `${view}: ${seen.seenChanges} labels seen to change in 10 s, at most 20`)
    most = Math.max(most, seen.most)
    check.sample()
  }
  assert.ok(most >= 10, `a rush has many labels; the most in a view was ${most}`)
  await noErrors(opened)
})

// ---------------------------------------------------------------- who wins, and when: the choice alone

const EVERY = 120
class Choosing {
  now = START
  readonly choice: Declutter = createDeclutter()
  /** So many checks, 120 ms apart. Ends at the moment of the last one. */
  check(times: number, wishes: LabelWish[], blocked: Rect[] = []): void {
    for (let i = 0; i < times; i++) { this.now += EVERY; this.choice.check(this.now, wishes, blocked) }
  }
  opacity(key: string, afterMs = 0): number { return this.choice.opacity(key, this.now + afterMs) }
  /** Keys that are solid once the fades are over. */
  shown(...keys: string[]): string[] { return keys.filter((key) => this.opacity(key, 150) > 0.99) }
}
const wish = (key: string, x: number, priority: number, y = 0): LabelWish => ({ key, priority, rect: { x, y, width: 60, height: 20 } })
const near = (got: number, want: number, what: string): void => assert.ok(Math.abs(got - want) <= 0.1, `${what}: ${got}, should be ${want}`)
const LONG = 15                        // 1.8 s: more than enough for any label to come back

acceptance('VIEW-6', 'the choice of labels: priority, two agreeing checks, 150 ms', { browser: true, samples: 12 }, async (check) => {
  await check.row('P-C18', () => {
    const says = (got: unknown, want: unknown, what: string): void => { assert.deepEqual(got, want, what); check.sample() }
    // The highest wins, whatever the order they come in.
    const pile = [['parked', 300], ['selected', 1000], ['passing', 450], ['sign', 800], ['gate', 100]].map(([key, priority]) => wish(key as string, 0, priority as number))
    for (const wishes of [pile, [...pile].reverse()]) {
      const c = new Choosing()
      c.check(LONG, wishes)
      says(c.shown('parked', 'selected', 'passing', 'sign', 'gate'), ['selected'], 'the highest priority wins')
    }
    // One that is not shown blocks nobody.
    const chain = new Choosing()
    chain.check(LONG, [wish('c', 80, 80), wish('b', 40, 90), wish('a', 0, 100)])
    says(chain.shown('a', 'b', 'c'), ['a', 'c'], 'b yields to a, so c has room')
    const beside = new Choosing()
    beside.check(LONG, [wish('a', 0, 100), wish('b', 75, 90), wish('c', 0, 80, 35)])
    says(beside.shown('a', 'b', 'c'), ['a', 'b', 'c'], 'those beside each other are all shown')

    // Goes at the first check that says so, in 150 ms; comes back only after two.
    const c = new Choosing(), low = wish('low', 0, 300), high = wish('high', 30, 500)
    c.check(LONG, [low])
    says([c.shown('low'), c.choice.changes], [['low'], 1], 'shown once')
    c.check(1, [low, high])
    near(c.opacity('low', 0), 1, 'as the fade begins'); near(c.opacity('low', 75), 0.5, 'half way'); near(c.opacity('low', 150), 0, 'after 150 ms'); check.sample()
    c.check(LONG, [low, high])
    says([c.shown('low', 'high'), c.choice.changes], [['high'], 3], 'one went, one came')
    c.check(1, [low])                  // the first check that finds room
    assert.equal(c.opacity('low', EVERY - 1), 0, 'one check is not enough'); check.sample()
    c.check(1, [low, high])            // and it was a false hope
    c.check(1, [low])
    assert.equal(c.opacity('low', EVERY - 1), 0, 'the two must follow each other'); check.sample()
    c.check(1, [low, high])
    let back = 0
    while (c.opacity('low', EVERY - 1) === 0) {
      assert.ok(back < LONG, 'it comes back')
      c.check(1, [low]); back++
    }
    assert.ok(back >= 2, `back after ${back} checks`)
    near(c.opacity('low', 0), 0, 'as it begins to come back'); near(c.opacity('low', 75), 0.5, 'half way back'); near(c.opacity('low', 150), 1, 'back after 150 ms'); check.sample()

    // Panels, equal claims, and one that is no longer wanted.
    const p = new Choosing()
    p.check(LONG, [low], [{ x: 50, y: 10, width: 200, height: 200 }])
    says([p.shown('low'), p.choice.changes], [[], 0], 'none on a panel')
    const equal = new Choosing(), first = wish('first', 0, 450), second = wish('second', 30, 450)
    equal.check(LONG, [first])
    const { changes } = equal.choice
    for (let i = 0; i < LONG; i++) equal.check(1, i % 2 ? [first, second] : [second, first])
    says([equal.shown('first', 'second'), equal.choice.changes], [['first'], changes], 'between equals the one that is there stays')
    equal.check(1, [])
    says([equal.shown('first'), equal.opacity('first', 150), equal.opacity('never asked for')], [[], 0, 0], 'gone when nobody wants it')
  })
})

// ---------------------------------------------------------------- the page, with aircraft placed for it

const world = movers('testfield'), FINAL = testPack('testfield').runwayEnds.find((end) => end.name === '26R')!
const texts = (page: Page): Promise<Record<string, string>> => page.evaluate(() =>
  Object.fromEntries((viewerTest as TestSurface).labels().filter((label) => label.opacity > 0.5).map((label) => [label.text, label.kind])))
const above = async (page: Page, eastM: number, northM: number, heightM: number): Promise<void> => {
  const { lat, lon } = world.at({ id: hex(0), eastM, northM, track: 0, kt: 0 }, START)
  await page.evaluate((pose) => (viewerTest as TestSurface).setCamera({ ...pose, headingDeg: 0, pitchDeg: -90 }), { lat, lon, heightM })
  await advance(page, 3_000)
}
const openAirfield = async (check: Check, rows: (now: number) => PositionReport[]) => {
  const opened = await openViewer(check, { sources: [controlledSource((now) => batchOf(now, rows(now))).source], settings: { airport: 'testfield', map: 'plain' } }, { width: 1200, height: 800 })
  await advance(opened.page, 6_000, { frameMs: 100 })
  return opened
}
const choose = async (page: Page, id: string): Promise<void> => {
  await act(`choose ${id} in the list`, page.locator(`#acList .row[data-id="${id}"]`).click())
  await arrived(page)
}

acceptance('VIEW-6', 'who has a label, and the badge that stands in for those on the ground', { browser: true, samples: 13 }, async (check) => {
  const NM = 1852, jet = { category: 'A3', typeCode: 'A320' }
  const fleet: Mover[] = [
    { ...jet, id: hex(1), callsign: 'PARKED1', eastM: 0, northM: 0, track: 90, kt: 0 },
    { ...jet, id: hex(2), callsign: 'TAXI2', eastM: 900, northM: 700, track: 90, kt: 5 },
    { ...jet, id: hex(3), callsign: 'TAXI3', eastM: 4000, northM: 5000, track: 90, kt: 5 },
    { id: hex(4), callsign: 'OPS4', category: 'C2', eastM: -900, northM: 700, track: 90, kt: 5 },
    { ...jet, id: hex(5), eastM: -900, northM: -700, track: 90, kt: 5 },
    { ...jet, id: hex(6), registration: 'X-REG6', eastM: 900, northM: -700, track: 90, kt: 5 },
    { ...jet, id: hex(7), callsign: 'FLY7', eastM: -5000, northM: -4500, track: 90, kt: 20, heightFt: 9000, category: 'A7', typeCode: 'EC35' },
    { ...jet, id: hex(8), callsign: 'AWAY8', eastM: 20 * NM, northM: 0, track: 90, kt: 0 },
    { ...jet, id: hex(9), callsign: 'AWAY9', eastM: 45 * NM, northM: 0, track: 90, kt: 0 },
  ]
  const opened = await openAirfield(check, (now) => fleet.map((m) => world.report(m, now - 500))), { page } = opened
  await setGroup(page, 'veh', true)
  await check.row('P-C19', async () => {
    await above(page, 0, 0, 5300)
    let seen = await texts(page)
    assert.equal(seen['PARKED1'], 'aircraft', `a parked one from 5.3 km: ${Object.keys(seen)}`); check.sample()
    assert.equal(seen['TAXI2'], 'aircraft'); check.sample()
    assert.equal(seen['X-REG6'], 'aircraft', 'without a callsign, its registration'); check.sample()
    assert.deepEqual([seen['OPS4'], seen['B00005'], seen['b00005']], [undefined, undefined, undefined], 'no vehicle, and none that has no name'); check.sample()
    assert.ok((await page.evaluate((ids) => ids.map((id) => (viewerTest as TestSurface).drawn().includes(id)), [hex(4), hex(5)])).every(Boolean), 'though both are drawn')
    await above(page, 0, 0, 5700)
    seen = await texts(page)
    assert.deepEqual([seen['PARKED1'], seen['TAXI2']], [undefined, 'aircraft'], 'from 5.7 km only the one that moves'); check.sample()
    // On demand they do have one.
    await choose(page, hex(4))
    await above(page, 0, 0, 5700)
    assert.equal((await texts(page))['OPS4'], 'aircraft', 'a vehicle that is selected'); check.sample()
    await choose(page, hex(5))
    await above(page, 0, 0, 5700)
    seen = await texts(page)
    assert.deepEqual([seen['B00005'], seen['OPS4']], ['aircraft', undefined], 'a nameless one that is selected'); check.sample()
    await press(page, '#panelClose')
  })
  await check.row('P-C20', async () => {
    const badge = (seen: Record<string, string>) => Object.keys(seen).filter((text) => seen[text] === 'badge')
    await above(page, 0, 0, 24_900)
    let seen = await texts(page)
    assert.deepEqual([badge(seen), seen['TAXI3'], seen['FLY7']], [[], 'aircraft', 'aircraft'], 'just under 25 km'); check.sample()
    // 1, 2, 3, 5, 6 and 8 are on the ground; 4 is a vehicle, 7 flies, and 9 is 87 km away, over 3 times the height.
    await above(page, 0, 0, 25_100)
    seen = await texts(page)
    assert.deepEqual(badge(seen), ['Testfield · 6 on ground'], 'just over 25 km'); check.sample()
    assert.deepEqual([seen['TAXI2'], seen['TAXI3'], seen['X-REG6'], seen['FLY7']], [undefined, undefined, undefined, 'aircraft'], 'it stands in for those on the ground only'); check.sample()
    await above(page, 0, 0, 40_000)
    assert.deepEqual(badge(await texts(page)), ['Testfield · 7 on ground'], 'from 40 km the far one counts'); check.sample()
    await above(page, 0, 0, 24_900)
    seen = await texts(page)
    assert.deepEqual([badge(seen), seen['TAXI3']], [[], 'aircraft'], 'and back'); check.sample()
    // Which groups are switched on does not matter: it counts who is there.
    assert.equal((await flightsOf(opened.server)).counts.ground, 7, 'the server counts all seven'); check.sample()
  })
  await noErrors(opened)
})

acceptance('VIEW-6', 'on the page: priority, the pace of a change, and the fade', { browser: true, samples: 9, timeoutMs: 170_000 }, async (check) => {
  // ARR flies down a 3 degree final and passes under HOVER, which stands still in the air 5 nm out. MOVES taxis past PARKS.
  const NM = 1852, KTS = 130, r = (FINAL.trueBearingDeg * Math.PI) / 180
  const { lat, lon } = world.center, eastM = 111_320 * Math.cos((lat * Math.PI) / 180), [lon0, lat0] = FINAL.threshold
  const onFinal = (toGoM: number) => ({ lat: lat0 - (toGoM * Math.cos(r)) / 111_320, lon: lon0 - (toGoM * Math.sin(r)) / eastM })
  const point = onFinal(5 * NM), passesAt = START + 100_000
  const { elevationMslFt } = testPack('testfield')
  const rows = (now: number): PositionReport[] => {
    const at = now - 500, toGoM = 5 * NM - (KTS * KT * (at - passesAt)) / 1000
    const common = { observedAt: at, method: 'adsb' as const, category: 'A3', typeCode: 'A320' }
    const parked: Mover = { id: hex(3), callsign: 'PARKS', category: 'A3', typeCode: 'A320', eastM: 0, northM: 0, track: 90, kt: 0 }
    return [
      { ...common, aircraftId: hex(1), callsign: 'ARR', ...onFinal(toGoM), ground: 'air', altBaroFt: elevationMslFt + (toGoM * Math.tan(Math.PI / 60)) / FT, baroRateFpm: -690, groundSpeedKt: KTS, trackDeg: FINAL.trueBearingDeg },
      { ...common, aircraftId: hex(2), callsign: 'HOVER', ...point, ground: 'air', altBaroFt: elevationMslFt + 2600, baroRateFpm: 0, groundSpeedKt: 0, category: 'A7', typeCode: 'EC35' },
      world.report(parked, at), world.report({ ...parked, id: hex(4), callsign: 'MOVES', eastM: -170, northM: 12, kt: 5 }, at),
    ]
  }
  const opened = await openAirfield(check, rows), { page, server } = opened
  await check.row('P-C18', async () => {
    // Selected, then moving on the ground, then parked. MOVES passes PARKS after 66 s; here it is up to 110 m away.
    await skip(page, 30_000)
    await above(page, 0, 0, 5000)
    let seen = await texts(page)
    assert.deepEqual([seen['MOVES'], seen['PARKS']], ['aircraft', undefined], 'one that moves before one that is parked'); check.sample()
    await choose(page, hex(3))
    await above(page, 0, 0, 5000)
    seen = await texts(page)
    assert.deepEqual([seen['MOVES'], seen['PARKS']], [undefined, 'aircraft'], 'the selected one before all others'); check.sample()
    await press(page, '#panelClose')
    await above(page, 0, 0, 5000)
    seen = await texts(page)
    assert.deepEqual([seen['MOVES'], seen['PARKS']], ['aircraft', undefined], 'no longer selected it yields again, though it was there first'); check.sample()

    // The crossing, every frame of it.
    const camera = { lat: point.lat, lon: point.lon, heightM: 5000, headingDeg: 0, pitchDeg: -90 }
    await page.evaluate((pose) => (viewerTest as TestSurface).setCamera(pose), camera)
    const now = await page.evaluate(() => (viewerTest as TestSurface).clock.serverNow)
    assert.ok(now < passesAt - 15_000, `the test is in time: ${(passesAt - now) / 1000} s before the crossing`)
    await skip(page, passesAt - now - 12_000)
    const roles = Object.fromEntries((await flightsOf(server)).flights.map((flight) => [flight.aircraftId, flight.role.value]))
    assert.deepEqual([roles[hex(1)], roles[hex(2)]], ['arriving', 'passing'], 'the roles this part rests on')
    const frames = await soon('the crossing', page.evaluate(async () => {
      const t = viewerTest as TestSurface, out: { now: number; arr?: { opacity: number; rect: Rect }; hover?: { opacity: number; rect: Rect } }[] = []
      const stop = t.frames.each((sample) => {
        const labels = t.labels(), of = (text: string) => { const label = labels.find((l) => l.text === text); return label && { opacity: label.opacity, rect: label.rect } }
        const arr = of('ARR'), hover = of('HOVER')
        out.push({ now: sample.now, ...(arr ? { arr } : {}), ...(hover ? { hover } : {}) })
      }, [])
      await t.clock.advance(24_000, { drawEvery: 1_000_000 })
      stop()
      return out
    }), 90_000)
    const solid = frames.find(({ hover }) => (hover?.opacity ?? 0) > 0.99)
    assert.ok(solid?.hover, 'HOVER has a label before the crossing')
    const place = solid.hover.rect     // it stands still
    const meets = frames.filter(({ arr }) => arr && arr.rect.x < place.x + place.width && place.x < arr.rect.x + arr.rect.width && arr.rect.y < place.y + place.height && place.y < arr.rect.y + arr.rect.height)
    assert.ok(meets.length > 60, `the two labels meet in ${meets.length} frames`)
    assert.ok(meets.every(({ arr }) => arr!.opacity > 0.99), 'the arriving one keeps its label all the way'); check.sample()
    const met = meets[0]!.now, parted = meets.at(-1)!.now, opacityAt = (frame: typeof frames[number]) => frame.hover?.opacity ?? 0
    const half = frames.find((frame) => frame.now >= met - 1500 && opacityAt(frame) <= 0.5)
    assert.ok(half && half.now - met <= 120 + 75 + 40, `the passing one is half gone ${half ? half.now - met : 'never'} ms after they meet; a check comes every 120 ms and a fade takes 150`); check.sample()
    const gone = frames.filter((frame) => frame.now >= met + 320 && frame.now <= parted)
    assert.ok(gone.length > 30 && gone.every((frame) => opacityAt(frame) === 0), 'and stays away while they meet'); check.sample()
    const returns = frames.find((frame) => frame.now > parted && opacityAt(frame) > 0)
    assert.ok(returns && returns.now - parted >= 100 && returns.now - parted <= 2500, `it returns ${returns ? returns.now - parted : 'never'} ms after they part: not at the first check, but soon`); check.sample()
    // Both fades: from solid to nothing, or back, in 150 ms.
    for (const [what, from] of [['goes', half.now - 400], ['returns', returns.now - 50]] as const) {
      const fading = frames.filter((frame) => frame.now >= from && frame.now <= from + 800 && opacityAt(frame) > 0.02 && opacityAt(frame) < 0.98)
      const took = fading.length * (1000 / 60)
      assert.ok(took >= 100 && took <= 200, `the label ${what} in ${took.toFixed(0)} ms, should be 150`); check.sample()
    }
  })
  await noErrors(opened)
})

acceptance('VIEW-6', 'in a paused replay and in one at 60 times', { browser: true, step: 6, samples: 4, timeoutMs: 170_000 }, async (check) => {
  const opened = await openViewer(check, { simulate: 'rush', settings: { map: 'plain' } }, { width: 1200, height: 800 }), { page } = opened
  await skip(page, 10 * MINUTE, { frameMs: 1000 })
  await openBlock(page, 'demos')
  await press(page, '#btnReplay')
  await advance(page, 500)
  await settled(page)
  await advance(page, 1000)
  await press(page, '#tlPlay')
  // Time stands still, yet labels must find their places in a new view.
  for (const view of ['Airspace', 'Airport']) {
    await press(page, `#viewButtons button[data-view="${view}"]`)
    await arrived(page)
    await advance(page, 3_000)
    const seen = await watchLabels(page, 3_000)
    assert.ok(seen.fewest >= 3, `${view}: ${seen.fewest} labels in a paused replay`)
    assert.deepEqual([seen.problems, seen.counted, seen.seenChanges], [[], 0, 0], `${view}: nothing moves, so nothing changes`); check.sample()
  }
  await press(page, '#tlPlay')
  await press(page, '#tlRates button[data-rate="60"]')
  const fast = await watchLabels(page, 4_000)
  assert.deepEqual(fast.problems, [], 'no overlap that lasts at 60 times'); check.sample()
  // 150 ms of real time is nine frames; a fade on the replay's time would be over in one.
  assert.ok(fast.seenChanges > 0 && fast.largestStep <= 0.3, `the opacity of a label changes by at most ${fast.largestStep.toFixed(2)} in a frame`); check.sample()
  await noErrors(opened)
})
