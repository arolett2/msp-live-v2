// The cameras as they run, without a page: a button, a film that only remembers, and time in frames. Invented aircraft.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Flight, HistoryIndex, Ms } from '@msp-live/model'
import { arrivalRules } from '../src/camera/run-arrival.ts'
import { takeoffRules } from '../src/camera/run-takeoff.ts'
import { runTour } from '../src/camera/run-tour.ts'
import type { Film, Runner, Shot, StudioParts, Subject } from '../src/camera/studio.ts'
import { createSubjectCamera } from '../src/camera/subject-camera.ts'
import type { CameraParts, SubjectCameraRules } from '../src/camera/subject-camera.ts'
import { NOW, drawnAt, history, idOf, movement, onFinal, traffic } from '../../../tests/fixtures/camera-rules.ts'
import { testPack } from '../../../tests/harness/index.ts'

const pack = testPack('kmsp'), SEC = 1000
const frame = (serverNow: Ms, realElapsedMs: Ms) => ({ now: serverNow, serverNow, elapsedMs: realElapsedMs, realElapsedMs })

// Just enough of a page for the button, and for the pop-up with the offers.
function fakePage(): { buttons: { offer?: string; onclick?: () => void }[] } {
  const buttons: { offer?: string; onclick?: () => void }[] = []
  const element = (): object => {
    const made = { dataset: {}, title: '', textContent: '', hidden: true, append() {}, querySelector: element, replaceChildren(...all: { dataset: { offer?: string }; onclick?: () => void }[]) {
      buttons.splice(0, Infinity, ...all.flatMap(({ dataset: { offer }, onclick }) => (offer && onclick ? [{ offer, onclick }] : [])))
    } }
    return made
  }
  Object.assign(globalThis, { document: { getElementById: element, createElement: element, querySelector: () => null, body: { classList: { remove() {} } } } })
  return { buttons }
}

/** Remembers what it is told. A cut or dip happens at once. */
function fakeFilm(find: (id: string) => Flight | undefined) {
  const cuts: { name: string; at: Ms }[] = [], ended: string[] = []
  let subject: Subject | undefined, runner: Runner | undefined, shot = '', at = 0, dips = 0
  const shots = new Proxy({}, { get: () => () => {} }) as Film['shots']
  const film = {
    get over() { return ended.length > 0 }, get shot() { return shot }, get subject() { return subject },
    startedAt: NOW, cutting: false, shots, inOwnReplay: false,
    run(next: Runner) { runner = next },
    aim(next?: { aircraftId: string }) {
      const flight = next && find(next.aircraftId)
      subject = flight && { ...next, name: 'X', flight, pose: drawnAt(flight) } as unknown as Subject
    },
    who: () => undefined, caption() {}, badge() {}, closeReplay() {},
    cut({ name }: Shot, place: () => void) { cuts.push({ name: shot = name, at }); place() },
    dip(place: () => void) { dips++; place() },
    openReplay: () => Promise.resolve(true),
    finish(reason: string, words: string) { if (ended.length === 0) ended.push(`${reason}: ${words}`) },
    end: async () => {},
  } as unknown as Film
  return { film, cuts, ended, get dips() { return dips }, step(info: ReturnType<typeof frame>) { at = info.serverNow; runner?.step(info) } }
}

function bench(rules: SubjectCameraRules, flights: Flight[], index?: HistoryIndex) {
  const page = fakePage()
  const store = {
    state: { pack, ui: { filters: {}, selected: undefined }, catalog: {}, film: undefined, replay: undefined as { atEnd: boolean } | undefined, history: index },
    shown: traffic(flights), on() {}, setUi() {},
  }
  const made = fakeFilm((id) => store.shown.flights.get(id as Flight['aircraftId']))
  const studio = { film: undefined as Film | undefined, restoring: false, settled: async () => {}, begin: async () => studio.film = made.film }
  const clock = { now: () => NOW, setTimer: () => () => {} }
  const parts = { store, clock, shown: { now: () => NOW }, replay: { place: () => undefined }, studio } as unknown as CameraParts
  // The filters are not what is tried here.
  const camera = createSubjectCamera(parts, { ...rules, choose: (all, one, now, options) => rules.choose(all, one, now, { ...options, allowed: () => true }), nobody: () => 'Nobody.' }, () => {})
  return { ...page, store, studio, camera, made }
}

test('a camera asked for while the last one is put back chooses from the viewer\'s traffic, not from that film\'s', async () => {
  const { store, studio, camera, made, buttons } = bench(arrivalRules, [onFinal(5, { id: idOf(7) })])
  let letGo = (): void => {}
  studio.restoring = true
  studio.settled = () => new Promise((resolve) => { letGo = resolve })
  const asked = camera.toggle()
  await Promise.resolve()
  store.shown = traffic([])            // the viewer's own replay is back, and nobody arrives in it
  studio.restoring = false
  letGo()
  await asked
  assert.equal(made.film.subject, undefined)
  assert.equal(studio.film, undefined, 'no film of somebody who is not there')
  assert.ok(buttons.some(({ offer }) => offer === 'watch'), 'what can be shown instead is offered')
})

test('a camera whose aircraft is gone when it begins ends instead of filming nobody for ever', async () => {
  const { store, studio, camera, made } = bench(arrivalRules, [onFinal(5)])
  studio.begin = async () => { store.shown = traffic([]); return studio.film = made.film }
  await camera.toggle()
  assert.deepEqual(made.ended, ['nothing-shown: Nobody.'])
})

test('a replay that ends before it has shown a take-off gives up after 15 s, though its clock never reaches the time to wait for', async () => {
  const last = movement('departure', NOW - 10 * SEC), { store, camera, made, buttons } = bench(takeoffRules, [], history({ lastPlayableDeparture: last }))
  await camera.toggle()
  buttons.find(({ offer }) => offer === 'last-recorded')!.onclick!()
  for (let i = 0; i < 20; i++) await Promise.resolve()
  store.state.replay = { atEnd: true }
  const atEnd = last.t + 5 * SEC       // under the 20 s after a take-off for which it waits
  for (let s = 0; s < 14; s++) made.step(frame(atEnd, SEC))
  assert.deepEqual(made.ended, [])
  for (let s = 0; s < 2; s++) made.step(frame(atEnd, SEC))
  assert.deepEqual(made.ended, ['nothing-shown: That replay did not show a take-off'])
})

function tour(flights: Flight[]) {
  fakePage()
  const store = { state: { pack, map: { tiles: [] }, live: traffic(flights), history: undefined, replay: undefined, catalog: {}, ui: { filters: {}, layers: { trails: true }, selected: flights[0]?.aircraftId } }, get shown() { return this.state.live } }
  const drawn = new Map(flights.map((one) => [one.aircraftId, drawnAt(one)]))
  const made = fakeFilm((id) => store.shown.flights.get(id as Flight['aircraftId']))
  const parts = { store, shown: { now: () => NOW }, motion: { drawn }, widget: { scene: { camera: { heading: 0 } } } } as unknown as StudioParts
  made.film.run(runTour(made.film, parts))
  return made
}

test('a tab hidden during the Tour takes nothing from any beat', () => {
  const made = tour([])
  let now = NOW
  const seen = (seconds: number): void => { for (let i = 0; i < seconds * 4; i++) made.step(frame(now += 250, 250)) }
  made.step(frame(now, 0))
  seen(3)
  made.step(frame(now += 70 * SEC, 2 * SEC)) // no frame is drawn meanwhile, and the first one after it counts as 2 s
  seen(120)
  const seconds = made.cuts.slice(1).map(({ at }, i) => (at - made.cuts[i]!.at) / SEC)
  assert.deepEqual(seconds, [3 + 70 + 7, 16, 32, 20, 15, 20])
  assert.deepEqual(made.ended, ['finished: '])
})

test('the Tour goes to the side of its arrival through a dip, and the record keeps one beat', () => {
  const made = tour([onFinal(5, { ageMs: -30 * SEC })]) // heard of just before its beat begins
  let now = NOW
  const seen = (seconds: number): void => { for (let i = 0; i < seconds * 4; i++) made.step(frame(now += 250, 250)) }
  made.step(frame(now, 0))
  seen(28 + 15.5)
  assert.deepEqual([made.cuts.at(-1)?.name, made.dips], ['hero', 0])
  seen(10)
  assert.deepEqual([made.cuts.map(({ name }) => name), made.dips], [['establishing', 'airspace', 'hero'], 1])
})
