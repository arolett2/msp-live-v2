// The code behind window.viewerTest on the main page. main.ts loads it on demand, on a server in development mode only.
import { Cartesian2, Cartesian3, Cartographic, HeadingPitchRange, Math as CesiumMath, Matrix4, SceneTransforms, Transforms } from 'cesium'
import type { AircraftId, DevClockReply, DevClockRequest, Ms } from '@msp-live/model'
import type { Parts } from '../parts.ts'
import { readPose, setPose } from '../scene/cesium.ts'
import { LAYER_ORDER, plainLayer } from '../scene/layers.ts'
import type { PickId, SceneLayer } from '../scene/layers.ts'
import type { LabelsInstance } from '../scene/labels.ts'
import type { BrowserTime } from '../state/clock.ts'
import type { Rect } from '../scene/declutter.ts'
import { inventory, sceneReport } from './scene.ts'
import type { CameraReport, DrawnAircraft, FilmReport, FrameSample, PlainSnapshot, Point, TestFrames, TestSurface } from './surface.ts'
import { createPageClock, until } from './time.ts'

export interface TestParts extends Parts {
  time: BrowserTime
  devClock(body: DevClockRequest): Promise<DevClockReply | undefined>
  holdLoop(on: boolean): void
  loaded: Promise<unknown>             // the first replies besides the stream have been handled
  builtIn: readonly SceneLayer[]
  sky: { at?: Ms | undefined }         // the time used for the sun, when a test sets it
  night(now: Ms): number               // 0 by day, 1 by night
  film(): FilmReport | undefined
  moving(): boolean                    // an eased move between views is running
  pictureCentre(): Point               // on the canvas
  setHidden(hidden: boolean): void
  counts: { streamOpens: number; streamMessages: number; errors: string[] }
}

const SETTLED_MS = 30_000
const IN_FULL = 10_000                 // triangles; a smaller file is a simplified one
const UNKNOWN_M = 37.6                 // an aircraft of an unknown type is taken for a common airliner

export function expose(parts: TestParts): void {
  const { store, clock, shown, widget, cesium, motion, layers, frames, time, sky } = parts
  const { scene } = widget, { camera, canvas, globe } = scene
  let tilesPending = 0, settling = false
  globe.tileLoadProgressEvent.addEventListener((count: number) => { tilesPending = count })

  function frame(draw: boolean): void {
    if (draw) { widget.resize(); widget.render() } else cesium.frameWithoutDrawing(frames.run)
  }
  const pageClock = createPageClock({ ...parts, frame, drawingEnds: cesium.drawingEnds, stream: () => store.state })
  // Things load only in whole frames. The clock may stand still meanwhile; nobody records those frames. Only the last one
  // is drawn: nobody sees the others, and in software their pictures would take the time that the loading needs.
  async function settle(waiting: () => string | undefined): Promise<void> {
    let quiet = 0                      // in a row with nothing on its way
    settling = true
    try {
      await until(time, SETTLED_MS, () => {
        if (clock.held) {
          if (quiet > 0) frame(true)
          else { widget.resize(); cesium.frameWithoutPicture() }
        }
        const what = waiting()
        quiet = what === undefined ? quiet + 1 : 0
        return what ?? (quiet < 2 ? 'one more frame' : undefined)
      })
    } catch (error) {
      if (clock.held) frame(true)      // what did load is seen
      throw error
    } finally { settling = false }
  }
  const onItsWay = (): string | undefined => {
    if (store.state.connection.state === 'connecting') return 'the first message of the stream'
    if (!globe.tilesLoaded) return `${tilesPending} map tiles`
    if (parts.moving()) return 'a move of the camera'
    for (const id of motion.drawn.keys()) {
      const { modelLoading } = layers.instance('aircraft').report?.(id) as Partial<DrawnAircraft> | undefined ?? {}
      if (modelLoading !== undefined) return `the model ${modelLoading}`
    }
    if (labels().ready === false) return 'the letters of a label'
    for (const wait of parts.waits) { const what = wait(); if (what !== undefined) return what }
    return undefined
  }

  // ---------------------------------------------------------------- places on the screen

  const onPage = (at: Point): Point => { const { left, top } = canvas.getBoundingClientRect(); return { x: at.x + left, y: at.y + top } }
  const onCanvas = (at: Point): Cartesian2 => { const { left, top } = canvas.getBoundingClientRect(); return new Cartesian2(at.x - left, at.y - top) }
  function projected(at: Cartesian3): Point | undefined {
    if (Cartesian3.dot(Cartesian3.subtract(at, camera.positionWC, new Cartesian3()), camera.directionWC) <= 0) return undefined
    const on = SceneTransforms.worldToWindowCoordinates(scene, at)
    return on && onPage(on)
  }

  const rectOnPage = (rect: Rect): Rect => ({ ...rect, ...onPage(rect) })

  // ---------------------------------------------------------------- aircraft and camera

  /** Where the nose points on the screen: from the heading alone, not from what was drawn. */
  function projectedNoseDeg(at: Cartesian3, headingDeg: number): number | undefined {
    const heading = CesiumMath.toRadians(headingDeg), ahead = new Cartesian3(Math.sin(heading), Math.cos(heading), 0) // one metre
    const from = projected(at), to = projected(Matrix4.multiplyByPoint(Transforms.eastNorthUpToFixedFrame(at), ahead, ahead))
    return from && to && (CesiumMath.toDegrees(Math.atan2(to.x - from.x, from.y - to.y)) + 360) % 360
  }

  function aircraft(id: AircraftId): DrawnAircraft | undefined {
    const pose = motion.drawn.get(id), flight = store.shown?.flights.get(id)
    if (!pose) return undefined
    const { lat, lon, wheelHeightM, trackingHeightM, headingDeg, groundSpeedKt, onSurface, ageS, fade, touchdownDrawnAt, rotationDrawnAt, estimate } = pose
    const at = Cartesian3.fromDegrees(lon, lat, trackingHeightM), distanceM = Cartesian3.distance(at, camera.positionWC), screen = projected(at)
    const noseDeg = projectedNoseDeg(at, headingDeg)
    // Each layer adds what it draws of this one.
    const drawn: Partial<DrawnAircraft> = Object.assign({}, ...LAYER_ORDER.map((slot) => layers.instance(slot).report?.(id)))
    const { lengthM } = store.state.catalog.info(flight?.typeCode?.value, flight?.category?.value)
    return {
      aircraftId: id, lat, lon, wheelHeightM, trackingHeightM, headingDeg, groundSpeedKt, onSurface, ageS, fade, distanceM, estimated: estimate !== undefined,
      trueSizePx: ((lengthM ?? UNKNOWN_M) / distanceM) * lensPx(),
      ...(screen ? { screen } : {}),
      ...(touchdownDrawnAt === undefined ? {} : { touchdownDrawnAt }), ...(rotationDrawnAt === undefined ? {} : { rotationDrawnAt }),
      ...(noseDeg === undefined ? {} : { projectedNoseDeg: noseDeg }),
      streak: false, stem: false, lights: [], ...drawn, ...(drawn.label ? { label: { ...drawn.label, rect: rectOnPage(drawn.label.rect) } } : {}),
    }
  }
  // Cesium's angle is across the longer side of the canvas.
  const lensPx = (): number => Math.max(canvas.clientWidth, canvas.clientHeight) / 2 / Math.tan(CesiumMath.toRadians(readPose(camera).fovDeg) / 2)

  function report(): CameraReport {
    const { x, y, z } = camera.positionWC, { selected, following } = store.state.ui, subject = store.state.film?.subject ?? selected
    const tied = !Matrix4.equals(camera.transform, Matrix4.IDENTITY), pose = subject === undefined ? undefined : motion.drawn.get(subject)
    return {
      ...readPose(camera), worldPosition: [x, y, z], pictureCentre: onPage(parts.pictureCentre()), moving: parts.moving(),
      ...(following && selected !== undefined ? { following: selected } : {}),
      ...(tied && pose ? { origin: {
        aircraftId: pose.aircraftId,
        offM: Cartesian3.distance(Matrix4.getTranslation(camera.transform, new Cartesian3()), Cartesian3.fromDegrees(pose.lon, pose.lat, pose.trackingHeightM)),
      } } : {}),
    }
  }
  function stopFollowing(): void {
    store.setUi({ following: false })
    widget.trackedEntity = undefined
  }

  // ---------------------------------------------------------------- every frame

  const watchers = new Set<(sample: FrameSample) => void>()
  const testFrames: TestFrames & { kept: FrameSample[]; stopKeeping(): void } = {
    kept: [], stopKeeping() {},
    record(ids) {
      testFrames.stopKeeping()
      const kept: FrameSample[] = testFrames.kept = []
      testFrames.stopKeeping = testFrames.each((sample) => kept.push(sample), ids)
    },
    stop() { testFrames.stopKeeping(); return testFrames.kept },
    each(fn, ids) {
      const watch = (sample: FrameSample): void => fn({ ...sample, aircraft: (ids ?? [...motion.drawn.keys()]).flatMap((id) => aircraft(id) ?? []) })
      watchers.add(watch)
      return () => { watchers.delete(watch) }
    },
  }
  const drawnAt: number[] = []         // in the last second of real time
  parts.afterFrame.push(({ now, elapsedMs }) => {
    const real = time.monotonic()
    drawnAt.push(real)
    while (drawnAt[0]! < real - 1000) drawnAt.shift()
    if (settling || watchers.size === 0) return
    const { film } = store.state
    const sample: FrameSample = { frame: frames.count, now, elapsedMs, camera: report(), ...(film ? { film: { shot: film.shot, cutting: parts.film()?.cutting === true } } : {}), aircraft: [] }
    for (const watch of [...watchers]) watch(sample)
  })

  function snapshot(): PlainSnapshot {
    const { ui: { hovered: _, ...ui }, replay } = store.state, { groups, types: { types, families, unknown } } = ui.filters
    const focus = document.activeElement?.id
    return {
      camera: readPose(camera), address: location.hash, ...(focus ? { focus } : {}),
      ui: { ...ui, filters: { groups, types: [...types].sort(), families: [...families].sort(), unknown } },
      ...(replay ? { replay: {
        at: replay.at, rate: replay.rate, playing: replay.playing,
        ...(replay.simulation ? { simulation: replay.simulation } : {}), ...(replay.flight ? { flight: replay.flight } : {}),
      } } : {}),
    }
  }

  let picks = 0
  const labels = (): Partial<LabelsInstance> => layers.instance('labels') as Partial<LabelsInstance>, placed = () => LAYER_ORDER.flatMap((slot) => layers.instance(slot).placed?.() ?? [])
  let earlierChanges = 0               // of labels layers that are gone
  function modelsInFull(): number {
    const full = new Set(store.state.visuals?.aircraft.filter(({ triangles }) => triangles > IN_FULL).map(({ id }) => id))
    return [...motion.drawn.keys()].filter((id) => { const model = aircraft(id)?.model; return model?.file === 'near' && full.has(model.id) }).length
  }
  const surface: TestSurface = {
    page: 'viewer',
    ready: (async () => {
      await until(time, SETTLED_MS, () => (store.state.live ? undefined : 'the first traffic'))
      await parts.loaded
      const before = frames.count
      if (clock.held) frame(true)
      await until(time, SETTLED_MS, () => (frames.count > before ? undefined : 'a frame'))
    })(),
    settled: () => settle(onItsWay),
    clock: {
      ...pageClock,
      get now() { return shown.now() },
      get serverNow() { return pageClock.serverNow },
      get held() { return pageClock.held },
      setSky(at) { sky.at = at },
    },
    frames: testFrames,

    ids: () => [...motion.drawn.keys()],
    drawn: () => [...motion.drawn.keys()].filter((id) => { const one = aircraft(id); return one?.icon ?? one?.model }),
    aircraft,

    camera: report,
    setCamera(pose) { stopFollowing(); setPose(camera, pose) },
    lookAt(target, { headingDeg, pitchDeg, rangeM }) {
      const at = typeof target === 'string' ? motion.drawn.get(target) : target
      if (!at) throw new Error(`${String(target)} is not drawn`)
      stopFollowing()
      const heightM = 'trackingHeightM' in at ? at.trackingHeightM : at.heightM ?? 0
      camera.lookAt(Cartesian3.fromDegrees(at.lon, at.lat, heightM), new HeadingPitchRange(CesiumMath.toRadians(headingDeg), CesiumMath.toRadians(pitchDeg), rangeM))
      camera.lookAtTransform(Matrix4.IDENTITY)
    },

    film: parts.film,
    snapshot,
    connection() {
      const { connection, live } = store.state
      return { ...connection, ...(live ? { epoch: live.epoch, seq: live.seq } : {}) }
    },
    replay() {
      if (!store.state.replay) return undefined
      const { index: _, ...replay } = store.state.replay
      return replay
    },

    scene: () => sceneReport(parts, tilesPending, placed()),
    counters: () => ({
      frames: frames.count, fps: drawnAt.length, readBacks: cesium.readBacks(), picks, atlasImages: cesium.atlasImages(),
      labelChanges: earlierChanges + (labels().changes ?? 0), modelsInFull: modelsInFull(), ...parts.counts, errors: [...parts.counts.errors],
    }),
    inventory: () => inventory(widget, store.state.map.tiles.length),
    placed: (kind) => placed().filter((one) => kind === undefined || one.kind === kind),
    labels: () => labels().labels?.().map((one) => ({ ...one, rect: rectOnPage(one.rect) })) ?? [],
    setLayer(slot, use) {
      if (slot === 'labels') earlierChanges += labels().changes ?? 0
      layers.use(use === 'plain' ? plainLayer(slot) : parts.builtIn.find((layer) => layer.slot === slot) ?? plainLayer(slot))
    },

    project: ([lon, lat], heightM = 0) => projected(Cartesian3.fromDegrees(lon, lat, heightM)),
    groundAt(point) {
      const at = camera.pickEllipsoid(onCanvas(point))
      if (!at) return undefined
      const { longitude, latitude } = Cartographic.fromCartesian(at)
      return [CesiumMath.toDegrees(longitude), CesiumMath.toDegrees(latitude)]
    },
    pick(point) {
      const hit = scene.pick(onCanvas(point), 7, 7) as { id?: Partial<PickId> } | undefined
      return hit?.id?.aircraftId
    },
    freeArea() { const { x, y, width, height } = parts.freeArea(); return { ...onPage({ x, y }), width, height } },
    setHidden: parts.setHidden,
  }
  const pick = scene.pick
  scene.pick = (...args) => { picks++; return pick.apply(scene, args) as unknown }
  window.viewerTest = surface
}
