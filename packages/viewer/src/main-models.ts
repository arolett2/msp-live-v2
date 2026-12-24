// The page that shows every aircraft model the server has found: how it looks, how large it is, what it draws and what is
// wrong with it. In development mode it follows changes in the folders.
import {
  Cartesian2, Cartesian3, CesiumWidget, Color, DirectionalLight, HeadingPitchRange, Ion, LabelCollection, LabelStyle, Material, Matrix4, PointPrimitiveCollection,
  PolylineCollection, Transforms,
} from 'cesium'
import { createCatalog } from '@msp-live/engine/shared'
import type { AirportReply, CatalogType, VisualsReply } from '@msp-live/model'
import { createApi, createDevClock } from './api.ts'
import { standAt } from './scene/aircraft-frame.ts'
import { createServerClock } from './state/clock.ts'
import type { BrowserTime } from './state/clock.ts'
import { createStore } from './state/store.ts'
import { createStreamClient } from './state/stream.ts'
import { byId, make, setText } from './ui/elements.ts'
import { replacedBy } from './visuals/choose.ts'
import type { UsableModel } from './visuals/choose.ts'
import { readModel } from './visuals/load.ts'
import type { Look } from './visuals/load.ts'

const AGAIN_MS = 5_000, TURN_DEG_PER_S = 14
const STATUS = Color.fromCssColorString('#5fe08a')

const time: BrowserTime = {
  monotonic: () => performance.now(),
  date: () => Date.now(),
  setTimer(fn, delayMs) { const timer = setTimeout(fn, delayMs); return () => clearTimeout(timer) },
}
const askFor: typeof fetch = (input, init) => fetch(input, init)
const api = createApi(askFor)

function start({ pack, map, serverNow }: AirportReply): void {
  const clock = createServerClock(time), store = createStore(pack, map, createCatalog())
  clock.observe(serverNow)

  // ---------------------------------------------------------------- the scene: a grid, a sun, one model
  Ion.defaultAccessToken = ''          // nothing of Cesium's own service is used
  const widget = new CesiumWidget(byId('scene'), {
    baseLayer: false, globe: false, skyBox: false, skyAtmosphere: false, useBrowserRecommendedResolution: false, msaaSamples: 1,
  })
  const { scene } = widget, { camera, primitives } = scene
  scene.postProcessStages.fxaa.enabled = true
  scene.backgroundColor = Color.fromCssColorString('#20272e')
  scene.light = new DirectionalLight({ direction: new Cartesian3(-0.62, -0.53, -0.58), color: new Color(1, 0.94, 0.84), intensity: 2.6 })
  scene.canvas.setAttribute('aria-hidden', 'true')
  scene.screenSpaceCameraController.minimumZoomDistance = 5
  scene.screenSpaceCameraController.maximumZoomDistance = 500
  // Any place on earth would do: nothing of it is drawn.
  const place = Cartesian3.fromDegrees(0, 0), local = Transforms.eastNorthUpToFixedFrame(place)
  drawGrid(primitives.add(new PolylineCollection({ modelMatrix: local })) as PolylineCollection)

  const dots = primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection, names = primitives.add(new LabelCollection()) as LabelCollection
  const turntable = byId<HTMLInputElement>('turntable'), gear = byId<HTMLInputElement>('gearSwitch'), showPoints = byId<HTMLInputElement>('showPoints')
  turntable.checked = !matchMedia('(prefers-reduced-motion: reduce)').matches

  // ---------------------------------------------------------------- the chosen model, and the one that is drawn meanwhile
  interface Coming { model: UsableModel; loaded?: Look; failed: boolean }
  let chosen: UsableModel | undefined, coming: Coming | undefined, drawn: Look | undefined

  function want(model: UsableModel | undefined): void {
    if (coming?.loaded) primitives.remove(coming.loaded.model)
    coming = undefined
    if (!model) return
    const mine: Coming = coming = { model, failed: false }
    const failed = (error: unknown): void => { mine.failed = true; console.warn(`The model "${mine.model.id}" cannot be loaded.`, error) }
    readModel(mine.model, 'near').then((loaded) => {
      if (coming !== mine) { loaded.model.destroy(); return }
      loaded.model.errorEvent.addEventListener(failed) // some faults show only when it is about to be drawn
      primitives.add(loaded.model)
      mine.loaded = loaded
    }).catch(failed)
  }
  function draw(next: Look | undefined): void {
    if (drawn) primitives.remove(drawn.model)
    if (next && next.from.id !== drawn?.from.id) lookAt(next.from)
    drawn = next
    dots.removeAll()
    names.removeAll()
    gear.disabled = !next?.hasGear
    for (const { name, at } of next ? pointsOf(next.from) : []) {
      const position = new Cartesian3(...at), always = { disableDepthTestDistance: Number.POSITIVE_INFINITY }
      dots.add({ position, color: Color.YELLOW, pixelSize: 7, ...always })
      names.add({ position, text: name, font: '12px sans-serif', style: LabelStyle.FILL_AND_OUTLINE, outlineWidth: 3, pixelOffset: new Cartesian2(8, -8), ...always })
    }
  }

  let headingDeg = 215, before = clock.now()
  function step(): void {
    const now = clock.now(), elapsedMs = Math.max(0, now - before)
    before = now
    if (!chosen || coming?.failed) draw(undefined)
    else if (coming?.loaded?.model.ready) {
      draw(coming.loaded)
      coming = undefined
    }
    showState()
    if (!drawn) return
    if (turntable.checked) headingDeg = (headingDeg + TURN_DEG_PER_S * elapsedMs / 1000) % 360
    const frame = standAt(place, headingDeg, 0, [1, 1, 1])
    drawn.place(frame)
    drawn.model.show = true
    drawn.status(STATUS)
    drawn.gear(gear.checked)
    drawn.spin(now)
    dots.show = names.show = showPoints.checked
    dots.modelMatrix = names.modelMatrix = frame
  }
  scene.preRender.addEventListener(step)

  function lookAt(model: UsableModel): void {
    const { lengthM = 40, spanM = 40 } = sizeOf(model)
    camera.lookAt(Cartesian3.fromDegrees(0, 0, lengthM * 0.09), new HeadingPitchRange(0, -0.3, Math.max(lengthM, spanM) * 1.7))
  }

  // ---------------------------------------------------------------- the lists
  const buttons = byId('models')
  const sizeOf = (model: UsableModel): { lengthM?: number; spanM?: number } => (model.sizeM ? { lengthM: model.sizeM.length, spanM: model.sizeM.span } : realSize(model))
  /** Of the aircraft itself, for the first type that the model stands for exactly, else the first of all. */
  function realSize({ draws }: UsableModel): { type?: string; lengthM?: number; spanM?: number } {
    const { type } = draws.find((use) => use.fit === 'exact') ?? draws[0]!, { known, lengthM, spanM } = store.state.catalog.info(type)
    return known && lengthM !== undefined && spanM !== undefined ? { type, lengthM, spanM } : {}
  }

  /** As model:check has it. */
  const isFar = (own: ReturnType<typeof sizeOf>, real: ReturnType<typeof realSize>): boolean =>
    (['lengthM', 'spanM'] as const).some((key) => own[key] !== undefined && real[key] !== undefined && Math.abs(own[key] / real[key] - 1) > 0.1)

  function showState(): void {
    const note = byId('modelState'), state = !coming ? 'ready' : coming.failed ? 'failed' : 'loading'
    note.hidden = state === 'ready'
    if (!chosen) return
    const { id, origin } = chosen // one in plugins/ may have the name of a public one
    buttons.querySelector<HTMLElement>(`[data-model="${CSS.escape(id)}"][data-origin=${origin}]`)!.dataset.state = state
    setText(note, state === 'loading' ? `Loading ${chosen.name}…` : `${chosen.name} cannot be loaded. The browser's console says why.`)
  }

  function choose(model: UsableModel | undefined): void {
    chosen = model
    if (model?.baseUrl !== (coming?.model ?? drawn?.from)?.baseUrl || coming?.failed) want(model)
    for (const button of buttons.children as HTMLCollectionOf<HTMLElement>) button.setAttribute('aria-pressed', String(button.dataset.model === model?.id && button.dataset.origin === model?.origin))
    showState()
    describe(model)
  }

  function describe(model: UsableModel | undefined): void {
    const size = byId('modelSize'), credit = byId('modelCredit'), replaces = byId('modelReplaces')
    for (const key of Object.keys(size.dataset)) delete size.dataset[key]
    setText(byId('modelName'), model?.name ?? 'There are no models')
    const lists = { uses: [] as HTMLElement[], points: [] as HTMLElement[] }
    if (!model) { for (const one of [size, credit, replaces]) one.textContent = '' } else {
      credit.textContent = `${model.credit}${model.licence ? `. Licence: ${model.licence}` : '. No licence: for your own use only'}. `
      if (model.sourceUrl) { const link = make('a', '', 'Source'); link.href = model.sourceUrl; credit.append(link) }

      const own = sizeOf(model), real = realSize(model), metres = (value: number): string => value.toFixed(1)
      const say = ({ lengthM, spanM }: typeof own): string => (lengthM === undefined || spanM === undefined ? 'not known' : `${metres(lengthM)} m long, ${metres(spanM)} m from wing tip to wing tip`)
      size.textContent = `This model: ${say(own)}, ${model.triangles.toLocaleString('en')} triangles.${real.type ? ` A real ${real.type}: ${say(real)}.` : ''}${isFar(own, real) ? ' It is stretched to that. Does the file show this aircraft at all?' : ''}`
      const { lengthM, spanM } = own
      for (const [key, value] of Object.entries({ lengthM, spanM, realLengthM: real.lengthM, realSpanM: real.spanM, triangles: model.triangles })) if (value !== undefined) size.dataset[key] = String(value)

      lists.uses = model.draws.map(({ type, fit, airline }) => {
        const item = make('li', '', `${type.startsWith('generic:') ? `Any of the shape "${type.slice(8)}" that has no model of its own` : type}${airline ? ` of ${airline}` : ''}${fit === 'scaled' ? ', stretched to its size' : ''}`)
        Object.assign(item.dataset, { type, fit, ...(airline ? { airline } : {}) })
        return item
      })
      lists.points = pointsOf(model).map(({ point, name, at }) => {
        const item = make('li', '', name)
        item.append(make('span', '', at.map(metres).join(', ')))
        Object.assign(item.dataset, { point, at: at.join() })
        return item
      })
      const other = replacedBy(model, store.state.visuals?.aircraft ?? [], store.state.catalog)
      replaces.textContent = other ? `Drawn instead of: ${other.name}` : ''
      replaces.dataset.model = other?.id ?? ''
    }
    byId('modelUses').replaceChildren(...lists.uses)
    byId('modelPoints').replaceChildren(...lists.points)
  }

  function show({ aircraft, problems }: VisualsReply): void {
    const focused = (document.activeElement as HTMLElement | null)?.dataset
    buttons.replaceChildren(...aircraft.map((model) => {
      const button = make('button', '', model.name)
      Object.assign(button.dataset, { model: model.id, origin: model.origin })
      button.type = 'button'
      button.addEventListener('click', () => choose(model))
      if (model.id === focused?.model && model.origin === focused.origin) queueMicrotask(() => button.focus())
      return button
    }))
    byId('problems').replaceChildren(...problems.length === 0 ? [make('li', '', 'None')] : problems.map(({ kind, id, severity, message }) => {
      const item = make('li', '', `${kind}/${id}: ${message}`)
      Object.assign(item.dataset, { item: id, kind, severity })
      return item
    }))
    choose(aircraft.find(({ id, origin }) => id === chosen?.id && origin === chosen.origin) ?? aircraft[0])
  }

  // ---------------------------------------------------------------- the server
  async function load(): Promise<void> {
    try {
      const visuals = await api.visuals(), types = visuals.aircraft.flatMap(({ catalog }): CatalogType[] => (catalog ? [catalog] : []))
      store.set({ visuals, catalog: createCatalog(types) })
      show(visuals)
    } catch (error) {
      console.error('Cannot read the list of models. Trying again.', error)
      clock.setTimer(() => void load(), AGAIN_MS)
    }
  }
  void load()

  let pretended: boolean | undefined
  const onHidden = new Set<() => void>(), tellHidden = (): void => { for (const fn of onHidden) fn() }
  document.addEventListener('visibilitychange', tellHidden)
  const holdLoop = (on: boolean): void => { widget.useDefaultRenderLoop = !on }
  let version: string | undefined
  // Only a server in development mode says which version the folders have. Any other one is not asked for its traffic.
  function watch(data: string): void {
    const { type, visualsVersion } = JSON.parse(data) as { type: string; visualsVersion?: string }
    if (visualsVersion === undefined) { if (type === 'snapshot') stream.stop(); return }
    if (version === undefined) void showTests()
    else if (visualsVersion !== version) void load()
    version = visualsVersion
  }
  const stream = createStreamClient({
    store, clock,
    page: { get hidden() { return pretended ?? document.hidden }, onChange(fn) { onHidden.add(fn); return () => { onHidden.delete(fn) } } },
    open(url, on) {
      const source = new EventSource(url)
      source.onmessage = ({ data }: MessageEvent<string>) => { on.message(data); watch(data) }
      source.onerror = on.failed
      return source
    },
    observe(serverNow, held) {
      if (!held) clock.observe(serverNow)
      else if (!clock.held) { holdLoop(true); clock.hold(serverNow) }
    },
  })
  stream.start()

  async function showTests(): Promise<void> {
    const { createPageClock, until } = await import('./testing/time.ts')
    const frame = (draw: boolean): void => { if (draw) { widget.resize(); widget.render() } else step() }
    window.viewerTest = {
      page: 'models',
      ready: until(time, 30_000, () => {
        if (clock.held) frame(true)
        return !store.state.visuals ? 'the list of models' : coming && !coming.failed ? `the model ${coming.model.id}` : undefined
      }),
      clock: createPageClock({ clock, time, devClock: createDevClock(askFor), stream: () => store.state, holdLoop, frame }),
      setHidden(hidden) { pretended = hidden; tellHidden() },
    }
  }
}

const LIGHTS = { leftWing: 'left wing light', rightWing: 'right wing light', tail: 'tail light', beacon: 'beacon', landing: 'landing light' } as const
function pointsOf({ wheels = [], lights = {} }: Pick<UsableModel, 'wheels' | 'lights'>): { point: string; name: string; at: [number, number, number] }[] {
  return [
    ...wheels.map(({ at, main }) => ({ point: main ? 'wheel-main' : 'wheel-nose', name: main ? 'main wheel' : 'nose wheel', at })),
    ...Object.entries(lights).map(([point, at]) => ({ point, name: LIGHTS[point as keyof typeof LIGHTS], at })),
  ]
}

function drawGrid(lines: PolylineCollection): void {
  const REACH_M = 60, line = (from: [number, number], to: [number, number], strong: boolean): void => {
    lines.add({ positions: [new Cartesian3(...from, 0), new Cartesian3(...to, 0)], width: 1, material: Material.fromType('Color', { color: Color.WHITE.withAlpha(strong ? 0.35 : 0.12) }) })
  }
  for (let at = -REACH_M; at <= REACH_M; at += 10) {
    line([at, -REACH_M], [at, REACH_M], at === 0)
    line([-REACH_M, at], [REACH_M, at], at === 0)
  }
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
