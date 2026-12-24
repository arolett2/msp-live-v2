// How the browser tests of the three cameras (CAM-*) run one and look at it, and the invented aircraft they film. The
// clock is held. A film is followed in steps, with a note of the overlay at each; what must hold in every frame is
// kept by a watcher in the page.
import assert from 'node:assert/strict'
import type { AircraftId, Fact, Flight, Ms, PositionReport, RecordedAircraft, RecordedFrame, TakeoffState } from '@msp-live/model'
import type { FilmReport, PlainSnapshot } from '@msp-live/viewer'
import type { Page } from 'playwright'
import { KT, runwayOf } from './flying.ts'
import type { Course, Runway } from './flying.ts'
import { advance, kmsp, metresBetween, near, nearAngle, on, press, until } from './page.ts'
import type { Recorded } from './page.ts'
import { FEED, SEC, accepted, engineSays, seen } from './resolving.ts'
import { courseReport } from './stage.ts'
import type { Identity } from './stage.ts'

// ---------------------------------------------------------------- aircraft on a course

export const lane = (name = '30L'): Runway => runwayOf(kmsp(), name)
// One that begins its course at `from` and sends nothing between `silent[0]` and `silent[1]` seconds into it: its last
// report stays in the feed, as it does with a real provider, or with `dropped` the feed leaves it out: the server then
// removes it 30 s later.
export interface Actor extends Identity { from: Ms; way: Course; runway?: Runway; acrossM?: number; silent?: [number, number]; dropped?: true }
export const actorReport = (actor: Actor, now: Ms): PositionReport | undefined => {
  const { from, way, runway = lane(), acrossM = 0, silent = [Infinity, Infinity], aircraftId, callsign, typeCode, category = 'A3' } = actor
  let t = (now - 200 - from) / SEC // 200 ms on its way
  if (t < 0) return undefined
  if (t >= silent[0] && t < silent[1]) {
    if (actor.dropped) return undefined
    t = silent[0]
  }
  const identity: Identity = { aircraftId, category, ...(callsign === undefined ? {} : { callsign }), ...(typeCode === undefined ? {} : { typeCode }) }
  const said = courseReport(kmsp(), runway, { endsS: way.endsS, at: (s) => way.at(s) }, identity, STAGE_START + t * SEC)
  // Its transponder says nothing of the satellite height: the page then has one height to show, not two.
  const { altGeomHaeFt: _, ...rest } = said
  return { ...rest, ...runway.at({ alongM: way.at(t).alongM, acrossM }), observedAt: from + Math.round(t * SEC) }
}
const STAGE_START = Date.UTC(2026, 0, 15, 18) // courseReport counts from the harness's own start
export const cast = (actors: () => readonly Actor[]) => (now: Ms): PositionReport[] => actors().flatMap((actor) => actorReport(actor, now) ?? [])
export const later = (way: Course, waitS: number): Course => ({ endsS: way.endsS + waitS, at: (s) => way.at(Math.max(0, s - waitS)) })
// The second at which something becomes true on a course.
export const when = (way: Course, is: (truth: ReturnType<Course['at']>) => boolean): number => {
  for (let s = 0; s <= way.endsS; s += 0.05) if (is(way.at(s))) return s
  return assert.fail('it never happens on this course')
}

// ---------------------------------------------------------------- the overlay

export interface Overlay {
  now: Ms; camera?: string; shot?: string; subject?: string
  title: string; parts: Record<string, string>; sub: string; bold: string[]; caption: string; inset: string; hint: string; badge: string; badgeSimulated: boolean
  card?: { text: string; reason: string | undefined }
  all: string                          // every word of the overlay that a person can see
  chrome: { opacity: number; clicks: boolean }; letterbox: boolean; bars: number; dip: number
}
// `chrome.clicks`: whether any control can be clicked. The layer that holds them never takes one itself: a click between
// the controls is for the map.
export const overlay = (page: Page): Promise<Overlay> => on(page, (t) => {
  // Fades run in real time, whatever the held clock says. What is read here is where they end.
  for (const one of document.getAnimations()) if (one instanceof CSSTransition) one.finish()
  const see = (el: Element | null): el is HTMLElement => !!el && !el.closest('[hidden]') && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const words = (selector: string): string => { const el = document.querySelector(selector); return see(el) ? (el.innerText ?? '').replace(/\s+/g, ' ').trim() : '' }
  const demo = document.querySelector<HTMLElement>('#demo'), card = document.querySelector<HTMLElement>('#endCard'), chrome = document.querySelector('#chrome')!, dip = document.querySelector('#dip')
  const { camera, shot, subject } = demo?.dataset ?? {}
  return {
    now: t.clock.now, ...(camera ? { camera } : {}), ...(shot ? { shot } : {}), ...(subject ? { subject } : {}),
    title: words('#ltTitle'), sub: words('#ltSub'), bold: [...document.querySelectorAll('#ltSub b')].map((el) => el.textContent ?? ''), caption: words('#caption'), inset: words('#shotInset'), hint: words('#exitHint'), badge: words('#demoBadge'),
    parts: Object.fromEntries([...document.querySelectorAll<HTMLElement>('#lowerThird [data-part]')].filter(see).map((el) => [el.dataset['part']!, el.innerText.replace(/\s+/g, ' ').trim()])),
    badgeSimulated: (document.querySelector<HTMLElement>('#demoBadge')?.dataset['simulated'] ?? 'false') !== 'false',
    ...(see(card) && card.innerText.trim() ? { card: { text: card.innerText.replace(/\s+/g, ' ').trim(), reason: card.dataset['reason'] } } : {}),
    all: ['#lowerThird', '#caption', '#shotInset', '#endCard', '#demoBadge'].map(words).filter(Boolean).join(' | '),
    chrome: {
      opacity: Number(getComputedStyle(chrome).opacity),
      clicks: [...chrome.querySelectorAll('button, input, a[href], canvas, [tabindex]')].some((el) => el.checkVisibility({ visibilityProperty: true }) && getComputedStyle(el).pointerEvents !== 'none'),
    }, letterbox: document.body.classList.contains('letterbox'),
    bars: [...document.querySelectorAll<HTMLElement>('.lb.top, .lb.bot')].filter((el) => see(el) && el.getBoundingClientRect().height > 4).length, dip: see(dip) ? Number(getComputedStyle(dip).opacity) : 0,
  }
})
export const film = async (page: Page): Promise<FilmReport | undefined> => (await on(page, (t) => t.film() ?? null)) ?? undefined
export const running = async (page: Page): Promise<FilmReport | undefined> => { const now = await film(page); return now && !now.ended ? now : undefined }
export const cameraOn = async (page: Page): Promise<string | undefined> => (await running(page))?.camera

export const KEYS = { arrival: 'c', takeoff: 'd', tour: 't' } as const
export type CameraName = keyof typeof KEYS
export const start = async (page: Page, camera: CameraName): Promise<FilmReport> => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await press(page, KEYS[camera])
  await until(page, `the ${camera} camera runs`, () => cameraOn(page), camera, 5000)
  return (await film(page))!
}

// From the middle of the picture, in small steps as a hand makes them.
export const drag = async (page: Page, rightPx: number, downPx: number): Promise<void> => {
  const { x, y } = await page.evaluate(() => { const box = document.querySelector('#scene canvas')!.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } })
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + (rightPx * i) / 10, y + (downPx * i) / 10)
  await page.mouse.up()
}

// ---------------------------------------------------------------- every frame

export interface FrameSeen {
  now: Ms; shot?: string; cutting: boolean; ended: boolean
  eye: { lon: number; lat: number; heightM: number }
  me?: {
    lat: number; lon: number; heightM: number; headingDeg: number; speedKt: number; x: number; y: number; sizePx: number; onSurface: boolean; estimated: boolean; fade: number
    label: boolean; trail: boolean; stem: boolean; outline: boolean; model: boolean; icon: boolean; pitchDeg?: number; touchdownDrawnAt?: Ms; rotationDrawnAt?: Ms
  }
  others: { id: AircraftId; icon: boolean; model: boolean; label: boolean; trail: boolean; stem: boolean; onSurface: boolean }[]
}
// From the next frame on. Call `watched` to get the frames and stop.
export const watch = (page: Page, subject: AircraftId): Promise<void> => on(page, (t, subject) => {
  const kept: unknown[] = [], stop = t.frames.each(({ now, camera, film, aircraft }) => {
    const me = aircraft.find((one) => one.aircraftId === subject)
    kept.push({
      now, cutting: film?.cutting ?? false, ended: !film, ...(film ? { shot: film.shot } : {}), eye: { lon: camera.lon, lat: camera.lat, heightM: camera.heightM },
      ...(me ? { me: {
        lat: me.lat, lon: me.lon, heightM: me.wheelHeightM, headingDeg: me.headingDeg, speedKt: me.groundSpeedKt, x: me.screen?.x ?? -1, y: me.screen?.y ?? -1, sizePx: me.trueSizePx, onSurface: me.onSurface,
        estimated: me.estimated, fade: me.fade, label: (me.label?.opacity ?? 0) > 0, trail: !!me.trail, stem: me.stem, outline: !!me.model?.outline, model: !!me.model, icon: !!me.icon,
        ...(me.model ? { pitchDeg: me.model.pitchDeg } : {}),
        ...(me.touchdownDrawnAt === undefined ? {} : { touchdownDrawnAt: me.touchdownDrawnAt }), ...(me.rotationDrawnAt === undefined ? {} : { rotationDrawnAt: me.rotationDrawnAt }),
      } } : {}),
      others: aircraft.filter((one) => one !== me).map((one) => ({ id: one.aircraftId, icon: !!one.icon, model: !!one.model, label: (one.label?.opacity ?? 0) > 0, trail: !!one.trail, stem: one.stem, onSurface: one.onSurface })),
    })
  })
  Object.assign(globalThis, { cameraTest: { kept, stop } })
}, subject)
export const watched = (page: Page): Promise<FrameSeen[]> => page.evaluate(() => {
  const { kept, stop } = (globalThis as unknown as { cameraTest: { kept: FrameSeen[]; stop(): void } }).cameraTest
  stop()
  return kept
})
type Subject = NonNullable<FrameSeen['me']>
// Neighbouring frames of one shot that show the subject, away from the cuts.
export const pairs = (frames: FrameSeen[], shots?: string[], clearMs = 600): { a: FrameSeen & { me: Subject }; b: FrameSeen & { me: Subject } }[] => {
  const cuts = frames.flatMap((f, i) => (f.cutting || (i > 0 && f.shot !== frames[i - 1]!.shot) ? [f.now] : []))
  let c = 0
  return frames.slice(1).flatMap((b, i) => {
    const a = frames[i]!
    while (c < cuts.length && cuts[c]! < a.now - clearMs) c++
    if (!a.me || !b.me || a.shot === undefined || a.shot !== b.shot || (shots && !shots.includes(a.shot)) || (cuts[c] !== undefined && cuts[c]! <= b.now + clearMs)) return []
    return [{ a: a as FrameSeen & { me: Subject }, b: b as FrameSeen & { me: Subject } }]
  })
}

// ---------------------------------------------------------------- following a film

export interface Followed { log: Overlay[]; film: FilmReport }
// Steps on until the film has ended, at most `forMs`, and notes the overlay after each step.
export const follow = async (page: Page, forMs: Ms, options: { stepMs?: number; frameMs?: number; until?: (seen: Overlay, film: FilmReport) => boolean; at?: (seen: Overlay, film: FilmReport) => Promise<void> } = {}): Promise<Followed> => {
  const { stepMs = 1000, frameMs = 1000 / 60 } = options, log: Overlay[] = []
  let now = await film(page)
  assert.ok(now, 'a camera runs')
  for (let passed = 0; passed < forMs && !now.ended; passed += stepMs) {
    // The server moves in its own short steps. A whole second ahead of the page, its reports would come from the page's future.
    await advance(page, stepMs, { frameMs })
    const looked = await overlay(page)
    log.push(looked)
    now = (await film(page))!
    assert.ok(now, 'the film is kept after it has ended')
    await options.at?.(looked, now)
    if (options.until?.(looked, now)) break
  }
  return { log, film: now }
}
export const ends = (seen: Followed, reason: string): NonNullable<FilmReport['ended']> => {
  assert.equal(seen.film.ended?.reason, reason, `it ends as "${reason}": ${JSON.stringify(seen.film.shots)}`)
  return seen.film.ended!
}
export const shotNames = ({ shots }: FilmReport): string[] => shots.map(({ name }) => name)
// The card is there for `ms` from the end, and then it and the camera are gone.
export const cardStays = async (page: Page, ended: { at: Ms }, ms: Ms, words: RegExp): Promise<void> => {
  const now = await on(page, (t) => t.clock.now), showing = await overlay(page), toCheck = ended.at + ms - 400 - now
  assert.match(showing.card?.text ?? '', words)
  if (toCheck > 0) await advance(page, toCheck)
  assert.match((await overlay(page)).card?.text ?? '', words, `the card is there ${(ms - 400) / 1000} s after the end`)
  await advance(page, 900)
  const after = await overlay(page)
  assert.deepEqual([after.card, after.camera], [undefined, undefined], `gone after ${ms / 1000} s`)
}
// All controls away and unable to take a click, and the picture aimed at the middle of the map.
export const isClean = async (page: Page, looked: Overlay): Promise<void> => {
  assert.deepEqual(looked.chrome, { opacity: 0, clicks: false }, 'the controls are away')
  const { centre, width, height } = await on(page, (t) => { const box = document.querySelector('#scene canvas')!.getBoundingClientRect(); return { centre: t.camera().pictureCentre, width: box.width, height: box.height } })
  near(centre.x, width / 2, 1, 'the picture is aimed at the middle, across')
  near(centre.y, height / 2, 1, 'and down')
}
export const placed = (page: Page): Promise<Record<'ring' | 'centreline' | 'glow', number>> => on(page, (t) => {
  const shown = (kind: string) => t.placed(kind).filter((one) => one.shown).length
  return { ring: shown('ring'), centreline: shown('centreline'), glow: shown('glow') }
})

// ---------------------------------------------------------------- before and after

export const snapshot = (page: Page): Promise<PlainSnapshot> => on(page, (t) => t.snapshot())
// Everything the same: SPEC.md C-04 and CAM-7. The camera may be 1 m and 0.1 degrees off, the replay's time 1 s.
export const sameAsBefore = (got: PlainSnapshot, want: PlainSnapshot, what: string, options: { camera?: boolean; focus?: boolean } = {}): void => {
  const { hovered: _g, ...ui } = got.ui as PlainSnapshot['ui'] & { hovered?: unknown }, { hovered: _w, ...wanted } = want.ui as PlainSnapshot['ui'] & { hovered?: unknown }
  assert.deepEqual(ui, wanted, `${what}: panels, filters, layers, selection and Follow`)
  assert.equal(got.address, want.address, `${what}: the address`)
  if (options.focus !== false) assert.equal(got.focus, want.focus, `${what}: the focus`)
  assert.equal(got.replay === undefined, want.replay === undefined, `${what}: ${want.replay ? 'back in the replay' : 'live again'}`)
  if (got.replay && want.replay) {
    const { at, ...rest } = got.replay, { at: wantedAt, ...wantedRest } = want.replay
    assert.deepEqual(rest, wantedRest, `${what}: the replay's speed, pause and clip`)
    near(at, wantedAt, 1000, `${what}: the replay's time`)
  }
  if (options.camera === false) return
  const off = Math.hypot(metresBetween(got.camera, want.camera), got.camera.heightM - want.camera.heightM)
  assert.ok(off <= 1, `${what}: the camera is ${off.toFixed(2)} m from where it was`)
  nearAngle(got.camera.headingDeg, want.camera.headingDeg, 0.1, `${what}: heading`)
  near(got.camera.pitchDeg, want.camera.pitchDeg, 0.1, `${what}: pitch`)
  nearAngle(got.camera.rollDeg, want.camera.rollDeg, 0.1, `${what}: roll`)
  near(got.camera.fovDeg, want.camera.fovDeg, 0.1, `${what}: lens`)
}

// ---------------------------------------------------------------- a recording a camera can film

export interface Flown { aircraftId: AircraftId; callsign: string; typeCode?: string; direction: 'arrival' | 'departure'; way: Course; from: Ms; runway?: string; simulated?: boolean; movementOnly?: boolean }
const fact = (value: string, asOf: Ms): Fact<string> => ({ value, basis: 'reported', source: FEED, asOf })
// Frames of `from`..`to` every 5 s, with each flight for as long as its course lasts and the status the engine would give
// it. `movementOnly` leaves an aircraft out of the frames: a recording that does not show what its index promises.
export const flownRecording = (from: Ms, to: Ms, flights: Flown[]): Recorded => {
  const frames: RecordedFrame[] = [], EVERY = 5 * SEC
  for (let t = from; t <= to; t += EVERY) frames.push({ t, simulated: false, runwaysInUse: ['30L'], aircraft: flights.flatMap((flown) => recordedAt(flown, t) ?? []) })
  return {
    frames,
    movements: flights.map((flown) => {
      const { aircraftId, callsign, typeCode = 'A321', direction, way, from: began, runway = '30L', simulated = false } = flown
      const on = when(way, ({ onSurface }) => onSurface === (direction === 'arrival')), wheels = direction === 'arrival' ? on : when(way, ({ onSurface, speedMps }) => !onSurface && speedMps > 0)
      const t = from + Math.ceil((began + wheels * SEC - from) / EVERY) * EVERY
      return { id: `${aircraftId}.${t}.${direction}`, aircraftId, direction, partial: false, t, notBefore: t - EVERY, since: Math.max(from, began), end: Math.min(to, began + way.endsS * SEC), callsign, aliases: [callsign], typeCode, runway, simulated }
    }),
  }
}
const recordedAt = ({ aircraftId, callsign, typeCode = 'A321', direction, way, from, runway: name = '30L', movementOnly }: Flown, t: Ms): RecordedAircraft | undefined => {
  const s = (t - 500 - from) / SEC, runway = lane(name)
  if (movementOnly || s < 0 || s > way.endsS) return undefined
  const truth = way.at(s), before = way.at(Math.max(0, s - 5)), leaves = direction === 'departure', { onSurface } = truth
  const takeoff: TakeoffState | undefined = !leaves ? undefined
    : onSurface ? (truth.speedMps > 2 ? { phase: 'roll', runway: name, why: 'aligned and accelerating' } : { phase: 'lineup', runway: name, why: 'aligned on the runway' })
      : { phase: 'airborne', runway: name, why: 'climb seen after the roll', liftoff: liftoffOf(way, from, t) }
  const role: Flight['role']['value'] = onSurface ? (takeoff?.phase === 'roll' ? 'departing' : 'ground') : leaves ? 'departing' : 'arriving'
  const phase: Flight['phase']['value'] = onSurface ? (takeoff?.phase === 'roll' ? 'takeoff-roll' : 'on-runway') : leaves ? 'climbing' : 'descending'
  return {
    aircraftId, kind: 'jet', identity: { callsign: fact(callsign, from), typeCode: fact(typeCode, from), category: fact('A3', from) },
    position: accepted(t - 500, runway.at({ alongM: truth.alongM, acrossM: 0 }), {
      receivedAt: t, ground: onSurface ? 'ground' : 'air', groundSpeedKt: truth.speedMps / KT, trackDeg: runway.end.trueBearingDeg,
      ...(onSurface ? {} : { altBaroFt: kmsp().elevationMslFt + truth.heightM / 0.3048, verticalRateFpm: ((truth.heightM - before.heightM) / 5 / 0.3048) * 60 }),
    }),
    status: engineSays(role, phase, t - 500, {
      runway: { state: 'known', ...seen({ name, relation: leaves ? (onSurface ? (takeoff?.phase === 'roll' ? 'rolling' : 'on') : 'rolling') : onSurface ? 'landed' : 'aligned' }, t - 500) },
      ...(takeoff ? { takeoff } : {}), landedHere: !leaves && onSurface, liftedOffHere: leaves && !onSurface,
    }),
  }
}
const liftoffOf = (way: Course, from: Ms, t: Ms): NonNullable<TakeoffState['liftoff']> => {
  const left = from + when(way, ({ onSurface, speedMps }) => !onSurface && speedMps > 0) * SEC, ago = Math.floor((t - 500 - left) / 5000) * 5000
  return { notBefore: t - 500 - ago - 5000, notAfter: t - 500 - ago, groundSpeedKt: way.at((t - 500 - ago - from) / SEC).speedMps / KT }
}
