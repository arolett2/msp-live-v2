// CAM-6 on the page: the whole Tour over busy, thin and empty skies, with and without a recording. Ports qa-demos.cjs (D1).
import assert from 'node:assert/strict'
import type { AircraftId, Counts, FlightsReply, PositionReport } from '@msp-live/model'
import type { ScenarioName } from '@msp-live/source-kit'
import { createScenario } from '../../sources/simulator/index.ts'
import { acceptance, scenarioSource } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import type { Flown, Followed, Overlay } from '../fixtures/camera-page.ts'
import { flownRecording, follow, isClean, placed, shotNames, start } from '../fixtures/camera-page.ts'
import { stand } from '../fixtures/camera-rules.ts'
import { landing } from '../fixtures/flying.ts'
import { advance, kmsp, litViews, near, on, openViewer, skySources } from '../fixtures/page.ts'
import { MIN, NM, SEC, START } from '../fixtures/resolving.ts'

const BEATS = ['establishing', 'airspace', 'hero', 'surface', 'runway', 'timelapse', 'return'], SECONDS = [12, 16, 32, 20, 15, 20, 7]
const LAST: Flown = { aircraftId: 'icao:a60011', callsign: 'DAL611', direction: 'arrival', way: landing(135, -5.5 * NM), from: START - 25 * MIN }
const QUIET = /quiet/i
// Words that say someone is there who arrives, leaves or moves. What a recording shows is said to be a replay.
const TRAFFIC = /on final|climbing out|taxiing|on the move|\b[1-9]\d* (arriving|departing|on (the )?ground|passing)|live arrival|live departure/i

interface Looked { beat: string; seen: Overlay; counts: Counts; subject?: { id: AircraftId; x: number; y: number; sizePx: number; live: boolean } | undefined; placed: Awaited<ReturnType<typeof placed>>; warm: boolean; replay?: { simulation?: string | undefined; rate: number } | undefined }
interface Tour { followed: Followed; looked: Looked[]; branches: string[]; page: Awaited<ReturnType<typeof openViewer>>['page']; words(beat: string): string }

const tour = async (check: Check, scenario: ScenarioName, recorded: boolean): Promise<Tour> => {
  const { page, errors } = await openViewer(check, {
    sources: [scenarioSource(createScenario(scenario, 7, kmsp(), { startMs: START }), { intervalMs: 1000, idleIntervalMs: 1000 })],
    ...(recorded ? { history: flownRecording(START - 80 * MIN, START - 10 * SEC, [LAST]) } : {}),
  }, { width: 640, height: 400 })
  await advance(page, 6000)
  const warmBefore = await on(page, (t) => t.scene().sunlight.warm)
  assert.equal(warmBefore, false)
  await start(page, 'tour')
  const looked: Looked[] = []
  const followed = await follow(page, 135_000, {
    frameMs: 50,
    at: async (seen, film) => {
      if (film.ended) return
      // Once in the second half of each beat: the picture has arrived.
      const last = film.shots.at(-1)!, index = BEATS.indexOf(last.name)
      if (looked.some(({ beat }) => beat === last.name) || film.cutting) return
      // On the server's clock: the shown one jumps while a beat plays a recording.
      const heldS = (await on(page, (t) => t.clock.serverNow) - film.startedAt) / SEC
      if (heldS < SECONDS.slice(0, index).reduce((a, b) => a + b, 0) + SECONDS[index]! / 2) return
      const state = await on(page, (t) => {
        const { subject } = t.film()!, drawn = subject ? t.aircraft(subject) : undefined, replay = t.replay()
        return {
          warm: t.scene().sunlight.warm, replay: replay ? { rate: replay.rate, ...(replay.simulation ? { simulation: replay.simulation } : {}) } : null,
          subject: subject ? { id: subject, x: drawn?.screen?.x ?? -1, y: drawn?.screen?.y ?? -1, sizePx: drawn?.trueSizePx ?? 0, live: !replay } : null,
        }
      })
      const { counts } = await page.evaluate(async () => (await (await fetch('/api/v1/flights')).json()) as FlightsReply)
      await isClean(page, seen)
      looked.push({ beat: last.name, seen, counts, warm: state.warm, placed: await placed(page), subject: state.subject ?? undefined, replay: state.replay ?? undefined })
    },
  })
  const { film, log } = followed
  // ---- what holds for every Tour
  assert.equal(film.ended?.reason, 'finished', JSON.stringify(film.shots))
  assert.deepEqual(shotNames(film), BEATS, 'seven beats, each once')
  const lasted = log.length // a step is a second of the page's own time, whatever a replay's clock says
  assert.ok(lasted >= 110 && lasted <= 130, `about two minutes: ${lasted} s`)
  assert.deepEqual(looked.map(({ beat }) => beat), BEATS, 'each beat lasts long enough to be looked at')
  for (const { beat, seen, warm, subject, placed } of looked) {
    assert.ok(seen.bars === 2 || beat === 'return', `${beat}: letterboxed`) // the bars open again in the last seconds
    assert.ok(warm, `${beat}: evening light`)
    assert.equal(seen.hint, 'Esc or click to exit')
    if (['hero', 'surface', 'runway'].includes(beat)) assert.deepEqual([placed.ring, placed.centreline], [0, 0], `${beat}: a clean picture`)
    if (beat === 'airspace') assert.ok(placed.ring > 0, 'the rings it speaks of are there')
    if (subject) {
      // In the central 60% of the picture, and large enough to see.
      assert.ok(subject.x > 128 && subject.x < 512 && subject.y > 80 && subject.y < 320 && subject.sizePx >= 24, `${beat}: the subject at ${subject.x}, ${subject.y}, ${subject.sizePx} px`)
      if (subject.live) assert.ok((await page.evaluate(async (id) => (await fetch(`/api/v1/flights/${id}`)).status, subject.id)) === 200, `${beat}: ${subject.id} is really there`)
    }
  }
  const [first] = looked
  assert.deepEqual([await on(page, (t) => t.scene().sunlight.warm), await on(page, (t) => t.replay() !== undefined), await litViews(page)], [false, false, ['Airport']], 'the real light, live, on Airport')
  assert.ok(first && errors.length === 0, errors.join('\n'))
  check.sample(BEATS.length)
  return { followed, looked, page, branches: film.shots.map(({ branch }) => branch ?? ''), words: (beat) => looked.find((one) => one.beat === beat)!.seen.all }
}
// The counts of the server, within the one or two that change while the picture is looked at.
const countsAreTrue = ({ looked }: Tour): void => {
  let said = 0
  for (const { beat, seen, counts } of looked) for (const [word, key] of [['arriving', 'arriving'], ['departing', 'departing'], ['on ground', 'ground'], ['passing', 'passing']] as const) {
    const number = new RegExp(`(\\d+) ${word}`).exec(seen.all)?.[1]
    if (number === undefined) continue
    near(Number(number), counts[key], 2, `${beat}: "${seen.all}"`); said++
  }
  const opening = looked.find(({ beat }) => beat === 'establishing')!.seen
  assert.deepEqual(opening.bold.map((text) => text.split(' ')[0]), ['↓', '↑', '•', '→'], `the counts stand out: ${opening.sub}`)
  assert.ok(said >= 4, 'the arriving, departing, ground and passing aircraft are counted in a caption')
}
const branchOf = ({ followed }: Tour, beat: string): string | undefined => followed.film.shots.find(({ name }) => name === beat)?.branch

acceptance('CAM-6', 'the Tour over a rush, without and with a recording', { samples: 22, browser: true, timeoutMs: 600_000 }, async (check) => {
  const plain = await tour(check, 'rush', false)
  await check.row('P-H14', () => { countsAreTrue(plain); check.sample() })
  assert.deepEqual(plain.branches, ['orbit', 'pull-back', 'arrival', 'moving', 'in-use', 'orbit', 'first-view']); check.sample()
  assert.match(plain.words('runway'), /30L/)
  for (const { beat, seen, subject } of plain.looked) {
    assert.doesNotMatch(seen.all, QUIET, beat)
    assert.equal(seen.badge, '', `${beat}: live traffic has no badge`)
    if (beat === 'hero' || beat === 'surface') assert.ok(subject, `${beat} has a subject`)
  }
  check.sample(2)
  await plain.page.context().close()

  const recorded = await tour(check, 'rush', true)
  countsAreTrue(recorded)
  assert.deepEqual(recorded.branches, ['orbit', 'pull-back', 'arrival', 'moving', 'in-use', 'last-hour', 'first-view'], 'a live arrival comes before a recorded one'); check.sample()
  const lapse = recorded.looked.find(({ beat }) => beat === 'timelapse')!
  assert.equal(lapse.replay?.rate, 185)
  assert.match(lapse.seen.badge, /^REPLAY\b.*185x/); assert.match(lapse.seen.all, /last hour/i); check.sample(3)
})

acceptance('CAM-6', 'the Tour over thin traffic, without and with a recording', { samples: 16, browser: true, timeoutMs: 600_000 }, async (check) => {
  for (const recorded of [false, true]) {
    const one = await tour(check, 'thin', recorded)
    countsAreTrue(one)
    assert.deepEqual([branchOf(one, 'hero'), branchOf(one, 'surface'), branchOf(one, 'timelapse')], ['arrival', 'moving', recorded ? 'last-hour' : 'orbit'])
    check.sample()
    await one.page.context().close()
  }
})

acceptance('CAM-6', 'the Tour over an empty sky says that it is quiet, claims nobody, and shows a recorded arrival as a replay', { samples: 22, browser: true, timeoutMs: 600_000 }, async (check) => {
  const plain = await tour(check, 'empty', false)
  assert.deepEqual(plain.branches, ['orbit', 'pull-back', 'terminal', 'empty', 'default', 'orbit', 'first-view']); check.sample()
  for (const { beat, seen, subject } of plain.looked) {
    assert.equal(subject, undefined, `${beat} has no subject`)
    if (beat === 'establishing' || beat === 'hero' || beat === 'surface') assert.match(seen.all, QUIET, `${beat} says that it is quiet`)
  }
  for (const { all } of plain.followed.log) assert.doesNotMatch(all, TRAFFIC)
  assert.doesNotMatch(plain.words('runway'), /landing 30L/i, 'nobody lands there'); check.sample(3)
  await plain.page.context().close()

  const recorded = await tour(check, 'empty', true)
  assert.deepEqual(recorded.branches, ['orbit', 'pull-back', 'recorded-arrival', 'empty', 'default', 'last-hour', 'first-view']); check.sample()
  await check.row('P-H17', () => { // and in Node, for its limits
    const hero = recorded.looked.find(({ beat }) => beat === 'hero')!, lapse = recorded.looked.find(({ beat }) => beat === 'timelapse')!
    assert.deepEqual([hero.subject?.id, hero.replay?.rate, lapse.replay?.rate], [LAST.aircraftId, 1, 185])
    for (const { seen } of [hero, lapse]) { assert.match(seen.badge, /^REPLAY\b/); assert.equal(seen.badgeSimulated, false) }
    assert.match(hero.seen.all, /DAL611/)
    check.sample(2)
  })
  await check.row('P-H15', () => { // the live arrival is in the two parts above; the whole order is in Node
    assert.deepEqual([branchOf(plain, 'hero'), branchOf(recorded, 'hero')], ['terminal', 'recorded-arrival'])
    assert.equal(recorded.looked.find(({ beat }) => beat === 'hero')?.subject?.id, LAST.aircraftId)
    check.sample()
  })
  // Everything outside the two recorded beats is live, and still claims nobody.
  for (const { shot, all, badge } of recorded.followed.log) if (shot && !['hero', 'timelapse'].includes(shot)) { assert.doesNotMatch(all, TRAFFIC, shot); assert.equal(badge, '', shot) }
  check.sample()
})

acceptance('CAM-6', 'the surface shot takes the parked aircraft that stands clear, not one of two drawn through each other', { samples: 3, browser: true, timeoutMs: 600_000 }, async (check) => {
  // Two A320s 20 m apart, and one alone. The one that is alone comes last in the feed and is not nearest the middle.
  const ALONE = 'icao:a60023', at = (aircraftId: AircraftId, callsign: string, eastM: number, now: number): PositionReport =>
    ({ aircraftId, callsign, typeCode: 'A320', category: 'A3', observedAt: now - 200, ...stand(eastM), ground: 'ground', groundSpeedKt: 0, trackDeg: 30, method: 'adsb' })
  const { page } = await openViewer(check, { sources: skySources((now) => [at('icao:a60021', 'DAL621', 0, now), at('icao:a60022', 'DAL622', 20, now), at(ALONE, 'DAL623', 250, now)], () => []).sources }, { width: 640, height: 400 })
  await advance(page, 4000)
  await start(page, 'tour')
  const { film } = await follow(page, 75_000, { frameMs: 100, until: (_, { shot, cutting }) => shot === 'surface' && !cutting })
  await check.row('P-H16', async () => { // and in Node, for how close is too close
    assert.equal(film.shot, 'surface', JSON.stringify(film.shots))
    assert.deepEqual([film.shots.at(-1)!.branch, film.subject], ['parked', ALONE]); check.sample(2)
    await advance(page, 8000)
    const drawn = await on(page, (t, id: AircraftId) => t.aircraft(id)?.trueSizePx ?? 0, ALONE)
    assert.ok(drawn >= 24, `and it is in the picture, ${drawn} px long`); check.sample()
  })
})
