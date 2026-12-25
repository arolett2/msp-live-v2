// The 3D page: asks for the airport, makes every part, and wires them together. The real clock, network and timers of
// the browser are used here and handed on. docs/ARCHITECTURE-viewer.md section 5 says what each step of a frame does.
import type { CesiumWidget } from 'cesium'
import { createCatalog } from '@msp-live/engine/shared'
import type { AirportReply, CatalogType, Ms } from '@msp-live/model'
import { createMotion, nightFactor, nightStep, sunElevationDeg } from '@msp-live/motion'
import { createApi, createDevClock } from './api.ts'
import type { Parts } from './parts.ts'
import { startCameras } from './camera/cameras.ts'
import type { Cameras } from './camera/cameras.ts'
import { startCamera } from './camera/move.ts'
import { viewsOf } from './camera/views.ts'
import { RUSH, createReplay } from './replay/controller.ts'
import { createReplayActions, offerNow, startHistoryIndex } from './replay/offers.ts'
import { aircraftLayer } from './scene/aircraft.ts'
import { airportLightsLayer } from './scene/airport-lights.ts'
import { imageDetail, openWidget } from './scene/cesium.ts'
import { createFrameLoop } from './scene/frame.ts'
import type { FrameInfo, FrameSteps } from './scene/frame.ts'
import { groundLayer } from './scene/ground.ts'
import { labelsLayer } from './scene/labels.ts'
import { createLayers } from './scene/layers.ts'
import type { SceneLayer } from './scene/layers.ts'
import { startPicking } from './scene/pick.ts'
import { openPrivate } from './scene/private.ts'
import { skyLayer } from './scene/sky.ts'
import { trailsLayer } from './scene/trails.ts'
import { createReplayClock, createServerClock } from './state/clock.ts'
import type { BrowserTime } from './state/clock.ts'
import { createRecoveryWatch, feedStatus } from './state/feed-status.ts'
import { isShown } from './state/filters.ts'
import { startInfo } from './state/info.ts'
import { startAddress } from './state/links.ts'
import { selectAircraft } from './state/selection.ts'
import { createMemory } from './state/storage.ts'
import { createStore } from './state/store.ts'
import type { SceneStore, Traffic } from './state/store.ts'
import { createStreamClient } from './state/stream.ts'
import type { OpenStream, Page } from './state/stream.ts'
import { createTrails } from './state/trails.ts'
import { startWanted } from './state/wanted.ts'
import { startClip } from './ui/clip.ts'
import { startCompass } from './ui/compass.ts'
import { sayDrawing } from './ui/drawing-notice.ts'
import { byId, setText } from './ui/elements.ts'
import { startEmergency } from './ui/emergency.ts'
import { startFlightSearch } from './ui/flight-search.ts'
import type { RecordedFlights } from './ui/flight-search.ts'
import { startHelp } from './ui/help.ts'
import { startKeyboard } from './ui/keyboard.ts'
import type { PageActions } from './ui/keyboard.ts'
import { freeArea, panelRects, startLayout } from './ui/layout.ts'
import { startList } from './ui/list.ts'
import { showOffers } from './ui/offer.ts'
import { startPanel } from './ui/panel.ts'
import { startStatus } from './ui/status.ts'
import { startTimeline } from './ui/timeline.ts'
import { startToolbar } from './ui/toolbar.ts'
import { startTypePicker } from './ui/type-picker.ts'
import { startWeather } from './ui/weather.ts'

const AGAIN_MS = 5_000                 // between attempts to get a reply the page cannot do without
const CENTRE_S = 0.12                  // time constant of the slide of the picture's middle

const time: BrowserTime = {
  monotonic: () => performance.now(),
  date: () => Date.now(),
  setTimer(fn, delayMs) { const timer = setTimeout(fn, delayMs); return () => clearTimeout(timer) },
}
const askFor: typeof fetch = (input, init) => fetch(input, init)
const api = createApi(askFor)

function start({ pack, map, serverNow }: AirportReply): void {
  // ---------------------------------------------------------------- state
  const clock = createServerClock(time), replayClock = createReplayClock(clock)
  clock.observe(serverNow)
  const store = createStore(pack, map, createCatalog()), motion = createMotion(pack), trails = createTrails(pack)
  const shown = { now: (): Ms => (store.state.replay ? replayClock.now() : clock.now()) }

  // ---------------------------------------------------------------- scene
  const counts = { streamOpens: 0, streamMessages: 0, errors: [] as string[] }
  const failed = (where: string) => (error: unknown): void => {
    const text = `${where}: ${String(error)}` // once, though it may fail in every frame
    if (!counts.errors.includes(text)) counts.errors.push(text)
  }
  let widget: CesiumWidget, drawn = false
  try {
    widget = openWidget(byId('scene'), pack, map, (error) => { failed('drawing')(error); console.error(error); sayDrawing(drawn ? 'stopped' : 'none') })
  } catch (error) {
    sayDrawing('none')
    // Nothing else on the page will start, so every button would be dead.
    for (const id of ['chrome', 'skipLink']) byId(id).hidden = true
    throw error
  }
  const cesium = openPrivate(widget), { scene } = widget
  scene.postRender.addEventListener(() => { drawn ||= counts.errors.length === 0 }) // it comes after a frame that failed too
  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const sceneStore: SceneStore = {
    get state() { return store.state },
    get shown() { return cameras.studio.shown() },
    drawn: motion.drawn,
    trails: trails.points,
    isShown(id) {
      const flight = sceneStore.shown?.flights.get(id), { ui: { filters, selected }, catalog, film } = store.state
      return flight !== undefined && (id === film?.subject || isShown(flight, filters, catalog, selected))
    },
    footprints: new Map(),
    get coveredByPanels() { return panelRects() },
    get reducedMotion() { return lessMotion.matches },
  }
  const builtIn: SceneLayer[] = [groundLayer, skyLayer, airportLightsLayer, aircraftLayer, trailsLayer, labelsLayer]
  const layers = createLayers(scene, sceneStore, pack, builtIn), moves = startCamera({ store, widget, motion, cesium })

  // ---------------------------------------------------------------- a frame
  const sky: { at?: Ms | undefined } = {}
  let nightDrawn = 0
  const night = (now: Ms): number => {
    const { lighting } = store.state.ui
    return nightDrawn = nightStep(nightDrawn, lighting === 'auto' ? nightFactor(sunElevationDeg(sky.at ?? now, pack.center.lat, pack.center.lon)) : lighting === 'night' ? 1 : 0)
  }
  // The map fills the window, so places in the window are places on the canvas.
  let centre: { x: number; y: number } | undefined, filming = false
  function aim({ realElapsedMs }: FrameInfo): void {
    const { x, y, width, height } = freeArea(), target = { x: x + width / 2, y: y + height / 2 }
    // A camera takes the controls away, and gives them back, behind a dip to black: nothing slides then.
    const cut = filming !== (filming = store.state.film !== undefined)
    if (!centre || cut || Math.hypot(target.x - centre.x, target.y - centre.y) <= 0.25) centre = target
    else {
      const left = Math.exp(-realElapsedMs / 1000 / CENTRE_S)
      centre = { x: target.x - (target.x - centre.x) * left, y: target.y - (target.y - centre.y) * left }
    }
    cesium.setPictureCentre(centre.x, centre.y)
  }

  const recovery = createRecoveryWatch()
  let known: Traffic | undefined, jump = false, easeFast = false
  const replay = createReplay({
    store, clock: replayClock, api,
    restarted(before) {
      motion.reset()
      trails.reset()
      for (const traffic of before) trails.add(traffic)
      known = undefined
    },
  })
  const steps: FrameSteps = {
    replay: replay.step,
    traffic({ serverNow }) {
      const { shown: next } = store
      if (stream.takeJump()) jump = true
      easeFast = recovery.next(store.state, serverNow, jump)
      if (next === known) return
      if (!known) jump = true          // the first picture, or the first after a replay was opened, moved or closed
      if (next && next.flights !== known?.flights) motion.setFlights(next.flights, ({ typeCode, category }) => store.state.catalog.info(typeCode?.value, category?.value))
      if (next) trails.add(next)
      known = next
    },
    motion({ now, serverNow }) {
      const { filmed } = cameras.studio
      motion.step({ now, jump, easeFast, feedFailing: feedStatus(store.state, serverNow).failing, ...(filmed ? { filmed } : {}) })
      jump = false
    },
    camera(frame) {
      moves.step(frame)
      cameras.studio.step(frame)
    },
    'picture-centre'(frame) {
      aim(frame)
      scene.globe.maximumScreenSpaceError = imageDetail(scene.camera.positionCartographic.height)
    },
    layers: ({ now, elapsedMs, serverNow, realElapsedMs }) => layers.update({ now, elapsedMs, realNow: serverNow, realElapsedMs, night: night(now) }),
    overlay() {},                      // the cameras write theirs in their own step
    sample(frame) { for (const fn of parts.afterFrame) fn(frame) },
  }
  for (const [name, step] of Object.entries(steps) as [keyof FrameSteps, FrameSteps[keyof FrameSteps]][]) {
    steps[name] = (frame) => { try { step(frame) } catch (error) { failed(name)(error); throw error } }
  }
  const frames = createFrameLoop({ shown: shown.now, server: clock.now }, steps)
  // Back to live is at once: the live aircraft are there before anything asks for them, not first an empty sky.
  let replaying = false
  store.on('info', () => trails.lookAt(store.state.detail))
  store.on('replay', () => { if (replaying !== (replaying = store.state.replay !== undefined) && !replaying) frames.run() })
  scene.preRender.addEventListener(frames.run)

  // ---------------------------------------------------------------- the parts of the page
  const parts: Parts = { api, store, clock, replayClock, shown, widget, cesium, motion, sceneStore, layers, frames, freeArea, waits: [], afterFrame: [] }
  const memory = createMemory(() => localStorage)
  startWanted(parts)
  startLayout(parts)
  const replays = createReplayActions({ store, replay, api, say: (message, offers) => showOffers(store, message, offers, () => void replays.open(RUSH)) })
  startStatus({ store, clock, shown, openReplay: (options) => void replays.open(options), opening: () => replays.opening })
  startTimeline({ store, clock, replay })
  startHistoryIndex(parts)
  parts.waits.push(() => (replays.opening ? 'a replay that was asked for' : store.state.replay?.loading ? 'a piece of the recording' : undefined))
  startTypePicker(parts)
  startHelp({ store, memory })
  const viewNames = viewsOf(pack).map(({ name }) => name)
  const actions: PageActions = {
    openView: moves.openView, follow: moves.follow, goTo: moves.goTo, flightSearch: () => byId('btnFlights').click(),
    tour: () => cameras.tour(), arrival: () => cameras.arrival(), takeoff: () => cameras.takeoff(),
    // From a camera first back to what was there: that replay is the one to close, not the camera's own.
    replay: () => void (cameras.studio.film?.end('left') ?? Promise.resolve()).then(replays.toggle),
  }
  startList({
    store, clock, shown, goTo: actions.goTo,
    quietOffer() {
      const offer = offerNow(store.state, clock.now())
      return offer && { label: offer.button, run: () => void replays.open(offer.open) }
    },
  })
  startPanel({ store, clock, shown, estimate: (id) => motion.drawn.get(id)?.estimate, follow: actions.follow, goTo: actions.goTo })
  startToolbar({ store, viewNames, actions })
  startWeather(parts)
  startEmergency(parts)
  startKeyboard({ store, viewNames, actions })
  const recorded: RecordedFlights = { movements: [] }
  startFlightSearch({ ...parts, replay, recorded })
  startClip({ store, clock, shown, recorded, film: () => cameras.filmClip() })
  startCompass(parts, moves)
  startPicking(parts)
  const cameras: Cameras = startCameras({ ...parts, moves, replay, firstView: viewNames[0]! })
  parts.waits.push(() => (cameras.studio.restoring ? 'the way back from a camera' : undefined))
  startAddress({
    store, clock, memory, viewNames, openView: moves.openView,
    address: { read: () => location.hash, write: (hash) => history.replaceState(null, '', hash || location.pathname + location.search) },
    goTo(id, follow) {
      selectAircraft(store, id)
      if (follow) moves.follow(true)
      else if (motion.drawn.has(id)) moves.goTo(id)
      else clock.setTimer(() => moves.goTo(id), 100) // it has only just come, and has no place before the next frame
    },
    say(notice) {
      const box = byId('linkNotice')
      box.hidden = notice === undefined
      setText(box, notice ?? '')
    },
  })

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
  // Ends after the first attempt; another one follows until it is there.
  async function load(what: string, read: () => Promise<void>): Promise<void> {
    try { await read() } catch (error) {
      console.error(`Cannot read ${what}. Trying again.`, error)
      clock.setTimer(() => void load(what, read), AGAIN_MS)
    }
  }
  const loadVisuals = (): Promise<void> => load('the list of models', async () => {
    const visuals = await api.visuals(), types = visuals.aircraft.flatMap(({ catalog }): CatalogType[] => (catalog ? [catalog] : []))
    store.set({ visuals, catalog: createCatalog(types) })
  })
  const loaded = loadVisuals()
  startInfo(parts)
  async function showTests(): Promise<void> {
    const { expose } = await import('./testing/expose.ts')
    expose({
      ...parts, time, devClock: createDevClock(askFor), holdLoop, loaded, builtIn, sky, night, counts,
      moving: () => moves.moving, film: () => cameras.studio.report, pictureCentre: () => centre ?? { x: scene.canvas.clientWidth / 2, y: scene.canvas.clientHeight / 2 },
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
