// The 3D page: asks for the airport, makes every part, and wires them together. The real clock, network and timers of
// the browser are used here and handed on. docs/ARCHITECTURE-viewer.md section 5 says what each step of a frame does.
import { createCatalog } from '@msp-live/engine/shared'
import type { AirportReply, CatalogType, Ms } from '@msp-live/model'
import { createMotion, nightFactor, sunElevationDeg } from '@msp-live/motion'
import { createApi, createDevClock } from './api.ts'
import type { Parts } from './parts.ts'
import { imageDetail, openWidget } from './scene/cesium.ts'
import type { Rect } from './scene/declutter.ts'
import { createFrameLoop } from './scene/frame.ts'
import type { FrameInfo, FrameSteps } from './scene/frame.ts'
import { createLayers } from './scene/layers.ts'
import type { SceneLayer } from './scene/layers.ts'
import { openPrivate } from './scene/private.ts'
import { createReplayClock, createServerClock } from './state/clock.ts'
import type { BrowserTime } from './state/clock.ts'
import { isShown } from './state/filters.ts'
import { createStore } from './state/store.ts'
import type { SceneStore, Traffic } from './state/store.ts'
import { createStreamClient } from './state/stream.ts'
import type { OpenStream, Page } from './state/stream.ts'

const AGAIN_MS = 5_000                 // between attempts to get a reply the page cannot do without
const CENTRE_S = 0.12                  // time constant of the slide of the picture's middle

const time: BrowserTime = {
  monotonic: () => performance.now(),
  setTimer(fn, delayMs) { const timer = setTimeout(fn, delayMs); return () => clearTimeout(timer) },
}
const askFor: typeof fetch = (input, init) => fetch(input, init)
const api = createApi(askFor)

function start({ pack, map, serverNow }: AirportReply): void {
  // ---------------------------------------------------------------- state
  const clock = createServerClock(time), replayClock = createReplayClock(clock)
  clock.observe(serverNow)
  const store = createStore(pack, map, createCatalog()), motion = createMotion(pack)
  const shown = { now: (): Ms => (store.state.replay ? replayClock.now() : clock.now()) }

  // ---------------------------------------------------------------- scene
  const widget = openWidget(document.getElementById('scene')!, pack, map), cesium = openPrivate(widget), { scene } = widget
  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const sceneStore: SceneStore = {
    get state() { return store.state },
    get shown() { return store.shown },
    drawn: motion.drawn,
    trails: new Map(),
    isShown(id) {
      const flight = store.shown?.flights.get(id), { ui: { filters, selected }, catalog } = store.state
      return flight !== undefined && isShown(flight, filters, catalog, selected)
    },
    footprints: new Map(),
    coveredByPanels: [],
    get reducedMotion() { return lessMotion.matches },
  }
  const builtIn: SceneLayer[] = []
  const layers = createLayers(scene, sceneStore, pack, builtIn)

  // ---------------------------------------------------------------- a frame
  const sky: { at?: Ms | undefined } = {}
  const night = (now: Ms): number => {
    const { lighting } = store.state.ui
    return lighting === 'auto' ? nightFactor(sunElevationDeg(sky.at ?? now, pack.center.lat, pack.center.lon)) : lighting === 'night' ? 1 : 0
  }
  const freeArea = (): Rect => ({ x: 0, y: 0, width: scene.canvas.clientWidth, height: scene.canvas.clientHeight })
  let centreX: number | undefined
  function aim({ realElapsedMs }: FrameInfo): void {
    const { clientWidth: width, clientHeight: height } = scene.canvas, { x, width: free } = freeArea()
    const target = store.state.film ? width / 2 : x + free / 2, away = target - (centreX ?? target)
    centreX = Math.abs(away) <= 0.25 ? target : target - away * Math.exp(-realElapsedMs / 1000 / CENTRE_S)
    cesium.setPictureCentre(centreX, height / 2)
  }

  let known: Traffic | undefined, jump = false
  const steps: FrameSteps = {
    replay() {},
    traffic() {
      const { shown: next } = store
      if (stream.takeJump()) jump = true
      if (next === known) return
      if (next?.kind !== known?.kind) { motion.reset(); jump = true }
      if (next && next.flights !== known?.flights) motion.setFlights(next.flights, ({ typeCode, category }) => store.state.catalog.info(typeCode?.value, category?.value))
      known = next
    },
    motion({ now }) {
      motion.step({ now, jump, easeFast: false, feedFailing: false })
      jump = false
    },
    camera() { cesium.syncFollow() },
    'picture-centre'(frame) {
      aim(frame)
      scene.globe.maximumScreenSpaceError = imageDetail(scene.camera.positionCartographic.height)
    },
    layers: ({ now, elapsedMs, serverNow, realElapsedMs }) => layers.update({ now, elapsedMs, realNow: serverNow, realElapsedMs, night: night(now) }),
    overlay() {},
    sample(frame) { for (const fn of parts.afterFrame) fn(frame) },
  }
  const counts = { streamOpens: 0, streamMessages: 0, errors: [] as string[] }
  const failed = (where: string) => (error: unknown): void => { counts.errors.push(`${where}: ${String(error)}`) }
  for (const [name, step] of Object.entries(steps) as [keyof FrameSteps, FrameSteps[keyof FrameSteps]][]) {
    steps[name] = (frame) => { try { step(frame) } catch (error) { failed(name)(error); throw error } }
  }
  const frames = createFrameLoop({ shown: shown.now, server: clock.now }, steps)
  scene.preRender.addEventListener(frames.run)
  scene.renderError.addEventListener((_: unknown, error: unknown) => failed('drawing')(error))

  // ---------------------------------------------------------------- the parts of the page
  const parts: Parts = { api, store, clock, replayClock, shown, widget, cesium, motion, sceneStore, layers, frames, freeArea, waits: [], afterFrame: [] }

  // ---------------------------------------------------------------- the server
  let pretended: boolean | undefined
  const onHidden = new Set<() => void>()
  const page: Page = {
    get hidden() { return pretended ?? document.hidden },
    onChange(fn) { onHidden.add(fn); return () => { onHidden.delete(fn) } },
  }
  const tellHidden = (): void => { for (const fn of onHidden) fn() }
  document.addEventListener('visibilitychange', tellHidden)

  const holdLoop = (on: boolean): void => { widget.useDefaultRenderLoop = !on }
  const open: OpenStream = (url, on) => {
    const source = new EventSource(url)
    counts.streamOpens++
    source.onmessage = ({ data }: MessageEvent<string>) => { counts.streamMessages++; on.message(data); watchVisuals(data) }
    source.onerror = on.failed
    return source
  }
  const stream = createStreamClient({
    store, clock, page, open,
    observe(serverNow, held) {
      if (!held) clock.observe(serverNow)
      else if (!clock.held) { holdLoop(true); clock.hold(serverNow) }
    },
  })

  // Only a server in development mode ever says which version its visuals have. A key in the text is one of the
  // message's own: inside any other text the quotes would have a backslash.
  let version: string | undefined
  function watchVisuals(data: string): void {
    if (!data.includes('"visualsVersion":')) return
    const { visualsVersion } = JSON.parse(data) as { visualsVersion: string }
    if (version === undefined) void showTests()
    else if (visualsVersion !== version) void loadVisuals()
    version = visualsVersion
  }
  async function loadVisuals(): Promise<void> {
    try {
      const visuals = await api.visuals(), types = visuals.aircraft.flatMap(({ catalog }): CatalogType[] => (catalog ? [catalog] : []))
      store.set({ visuals, catalog: createCatalog(types) })
    } catch (error) { console.error('The list of models cannot be read.', error) }
  }
  const loaded = loadVisuals()
  async function showTests(): Promise<void> {
    const { expose } = await import('./testing/expose.ts')
    expose({
      ...parts, time, devClock: createDevClock(askFor), holdLoop, loaded, builtIn, sky, counts,
      moving: () => false, pictureCentre: () => ({ x: centreX ?? 0, y: scene.canvas.clientHeight / 2 }),
      setHidden(hidden) { pretended = hidden; tellHidden() },
    })
  }
  stream.start()
}

// A server that is just starting, or gone for a moment, is asked again.
async function begin(): Promise<void> {
  let airport: AirportReply
  try { airport = await api.airport() } catch (error) {
    console.error('The airport cannot be read. Trying again.', error)
    setTimeout(() => void begin(), AGAIN_MS)
    return
  }
  start(airport)
}
void begin()
