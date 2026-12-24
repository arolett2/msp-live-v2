// Moves the camera between views, and ties it to the aircraft that is followed. Everything happens in the 'camera' step
// of a frame, when this frame's places are known. Cesium's own flights are not used: they run on a clock of their own.
import {
  CallbackPositionProperty, Cartesian3, Cartographic, ConstantPositionProperty, Ellipsoid, Entity, HeadingPitchRange, IntersectionTests, Math as CesiumMath, Matrix4, Ray, Transforms,
} from 'cesium'
import type { AircraftId, LatLon } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import type { Parts } from '../parts.ts'
import type { FrameInfo } from '../scene/frame.ts'
import { lensOf, setPose } from '../scene/cesium.ts'
import { selectAircraft } from '../state/selection.ts'
import type { PageActions } from '../ui/keyboard.ts'
import { onTheWay } from './path.ts'
import type { Shot } from './path.ts'
import type { CameraPose } from './pose.ts'
import { nextCloseUp, viewsOf } from './views.ts'

export interface CameraMoves extends Pick<PageActions, 'openView' | 'follow' | 'goTo'> {
  /** Ease to exactly this place. It ends Follow. */
  moveTo(pose: CameraPose, durationMs: number): void
  /** Round the point in the middle of the picture. */
  northUp(): void
  /** Change the distance to that point by this factor. */
  zoom(factor: number): void
  stop(): void                         // leaves the camera where it is
  readonly moving: boolean
  /** The 'camera' step of a frame, while no camera session runs. */
  step(frame: FrameInfo): void
}

const VIEW_MS = 1800, GO_MS = 1500, NORTH_MS = 600, ZOOM_MS = 450
const GO = { pitchDeg: -32, surfaceM: 240, airM: 2000 }
const TERMINAL = { headingDeg: 30, pitchDeg: -35, rangeM: 700 } // for Close-up when nothing is on the ground
/** Follow stands behind the aircraft and to one side. */
const FOLLOW_FROM_DEG = 155
const FOLLOW = { surface: { levelM: 150, upM: 70 }, air: { levelM: 2600, upM: 900 }, close: { levelM: 150, upM: 45 } }
const ZOOM_M = { nearest: 60, farthest: 2e6 }
const FLATTEST_DEG = CesiumMath.toDegrees(-0.15) // flatter than this the buttons would lift the point off the ground
const STEEPEST_DEG = -89.99            // straight down has no heading
const DRAG_PX = 3
const { toRadians, toDegrees } = CesiumMath

interface Move { from: Shot; to(): Shot; durationMs: number; passedMs: number; end?: CameraPose; leftAt: Cartesian3 }

export function startCamera({ store, widget, motion, cesium }: Pick<Parts, 'store' | 'widget' | 'motion' | 'cesium'>): CameraMoves {
  const { pack } = store.state, { scene } = widget, { camera, canvas, screenSpaceCameraController: hand } = scene
  const views = viewsOf(pack)
  let move: Move | undefined

  // ---------------------------------------------------------------- from view to view

  function stop(): void {
    if (!move) return                  // a camera session may have taken the inputs away
    move = undefined
    hand.enableInputs = true
  }
  function go(durationMs: number, to: () => Shot, end?: CameraPose): void {
    letGo()
    const from = shotOf(camera.positionWC, camera.directionWC, camera.upWC)
    move = { from, to, durationMs, passedMs: 0, leftAt: camera.positionWC.clone(), ...(end ? { end } : {}) }
    hand.enableInputs = false          // or what is left of a drag or a turn of the wheel goes on pushing
  }
  const look = (durationMs: number, shot: Shot): void => go(durationMs, () => shot)

  function advance(one: Move, realElapsedMs: number): void {
    // Somebody else has moved the camera: it is theirs.
    if (Cartesian3.distance(one.leftAt, camera.positionWC) > 0.01) return takeOver()
    one.passedMs += realElapsedMs
    const share = one.passedMs / one.durationMs, to = one.to() // an aircraft moves on meanwhile
    if (share >= 1 && one.end) setPose(camera, one.end)
    else place(onTheWay(one.from, to, Cartesian3.distance(pointOf(one.from.at), pointOf(to.at)), share))
    Cartesian3.clone(camera.positionWC, one.leftAt)
    if (share >= 1) stop()
  }
  function place({ at, headingDeg, pitchDeg, rangeM }: Shot): void {
    camera.lookAt(pointOf(at), new HeadingPitchRange(toRadians(headingDeg), toRadians(Math.max(STEEPEST_DEG, pitchDeg)), rangeM))
    camera.lookAtTransform(Matrix4.IDENTITY)
  }
  // Around the middle of the picture. Above the horizon there is no ground: then around the airport.
  function reframe(durationMs: number, change: (shot: Shot) => Partial<Shot>): void {
    const { center } = pack, heightM = camera.positionCartographic.height, ground = groundAhead(camera.positionWC, camera.directionWC)
    const shot = shotOf(camera.positionWC, camera.directionWC, camera.upWC)
    const now: Shot = ground ? shot : { ...shot, at: { ...center, heightM: 0 }, rangeM: Math.max(500, heightM) }
    store.setUi({ following: false, activeView: undefined })
    look(durationMs, { ...now, pitchDeg: Math.min(FLATTEST_DEG, now.pitchDeg), ...change(now) })
  }

  // ---------------------------------------------------------------- Follow

  // It is tied to whom the store says, so that whoever ends Follow or selects another aircraft needs to know nothing here.
  let tied: { id: AircraftId; how: 'normal' | 'close' } | undefined, place3 = new Cartesian3()
  function letGo(): void {
    if (tied) widget.trackedEntity = undefined
    tied = undefined
  }
  function tie(): void {
    const { ui: { selected, following }, film } = store.state
    if (film || !following || selected === undefined) return letGo()
    const pose = motion.drawn.get(selected)
    if (pose) place3 = pointOf({ ...pose, heightM: pose.trackingHeightM })
    if (tied?.id === selected && tied.how === following) return
    letGo()
    if (!pose) return                  // it comes with the first frame of a replay
    const { levelM, upM } = following === 'close' ? FOLLOW.close : pose.onSurface ? FOLLOW.surface : FOLLOW.air
    const from = toRadians(pose.headingDeg + FOLLOW_FROM_DEG)
    stop()
    widget.trackedEntity = new Entity({
      position: new CallbackPositionProperty(() => place3, false),
      viewFrom: new ConstantPositionProperty(new Cartesian3(Math.sin(from) * levelM, Math.cos(from) * levelM, upM)),
    })
    tied = { id: selected, how: following }
  }

  // ---------------------------------------------------------------- the user's own hand

  // A view stays lit for as long as the camera is where the view has put it.
  let rest: { position: Cartesian3; direction: Cartesian3 } | undefined
  function watchView(): void {
    if (store.state.ui.activeView === undefined || move) rest = undefined
    else if (!rest) rest = { position: camera.positionWC.clone(), direction: camera.directionWC.clone() }
    else if (Cartesian3.distance(rest.position, camera.positionWC) > 1 || Cartesian3.distance(rest.direction, camera.directionWC) > 0.001) unlight()
  }
  function unlight(): void { store.setUi({ activeView: undefined }) }
  function takeOver(): void {
    if (!move) return
    stop()
    unlight()
  }

  let pressed: { x: number; y: number } | undefined
  const release = (): void => { pressed = undefined }
  canvas.addEventListener('pointerdown', ({ clientX: x, clientY: y }) => { pressed = { x, y } }, { passive: true })
  canvas.addEventListener('wheel', takeOver, { passive: true })
  addEventListener('pointermove', ({ clientX, clientY }) => {
    if (move && pressed && Math.hypot(clientX - pressed.x, clientY - pressed.y) > DRAG_PX) takeOver() // a mere click only selects
  }, { passive: true })
  addEventListener('pointerup', release, { passive: true })
  addEventListener('pointercancel', release, { passive: true })

  const moves: CameraMoves = {
    openView(name) {
      const view = views.find((one) => one.name === name)
      if (!view) return
      if (view.kind === 'close-up') return closeUp()
      store.setUi({ following: false, activeView: name, ...(store.state.ui.selected === undefined ? {} : { panelSmall: true }) })
      if (view.kind === 'look') return look(VIEW_MS, { at: groundPoint(view.target), headingDeg: view.headingDeg, pitchDeg: pitchThere(view), rangeM: view.rangeM })
      const { from: [lon, lat], heightM, headingDeg, pitchDeg } = view
      ease({ lon, lat, heightM, headingDeg, pitchDeg, rollDeg: 0 }, VIEW_MS)
    },
    follow(on) {
      const following = on && store.state.ui.selected !== undefined
      store.setUi({ following: following ? 'normal' : false, ...(following ? { activeView: undefined } : {}) })
    },
    goTo(id) {
      let pose = motion.drawn.get(id)
      if (!pose) return
      store.setUi({ following: false, activeView: undefined })
      const { headingDeg } = shotOf(camera.positionWC, camera.directionWC, camera.upWC)
      const shot = ({ lat, lon, trackingHeightM: heightM, onSurface }: DrawnPose): Shot =>
        ({ at: { lat, lon, heightM }, headingDeg, pitchDeg: GO.pitchDeg, rangeM: onSurface ? GO.surfaceM : GO.airM })
      go(GO_MS, () => shot(pose = motion.drawn.get(id) ?? pose!))
    },
    moveTo(pose, durationMs) {
      store.setUi({ following: false })
      ease(pose, durationMs)
    },
    northUp: () => reframe(NORTH_MS, () => ({ headingDeg: 0 })),
    zoom: (factor) => reframe(ZOOM_MS, ({ rangeM }) => ({ rangeM: Math.min(ZOOM_M.farthest, Math.max(ZOOM_M.nearest, rangeM * factor)) })),
    stop,
    get moving() { return move !== undefined },
    step({ realElapsedMs }) {
      tie()
      if (store.state.film) {
        rest = undefined
        return stop()
      }
      if (move) advance(move, realElapsedMs)
      watchView()
      cesium.syncFollow()
    },
  }
  function closeUp(): void {
    const id = nextCloseUp(store.shown?.flights.values() ?? [], pack, store.state.ui.selected)
    if (id !== undefined) {
      selectAircraft(store, id)
      store.setUi({ panelSmall: false })
      return moves.follow(true)
    }
    store.setUi({ following: false, activeView: undefined })
    look(VIEW_MS, { ...TERMINAL, at: groundPoint(pack.tour.terminal.at) })
  }
  function ease(pose: Omit<CameraPose, 'fovDeg'> & Partial<Pick<CameraPose, 'fovDeg'>>, durationMs: number): void {
    const end = { fovDeg: toDegrees(lensOf(camera).fov!), ...pose }, to = shotOfPose(end)
    go(durationMs, () => to, end)
  }
  return moves
}

// ---------------------------------------------------------------- places and directions

const groundPoint = ([lon, lat]: readonly [number, number]): Shot['at'] => ({ lon, lat, heightM: 0 })
/** A view says how the camera tilts. Where it looks at, tens of km away, level is another direction. */
function pitchThere({ pitchDeg, rangeM }: { pitchDeg: number; rangeM: number }): number {
  const tilt = toRadians(-pitchDeg), earthM = Ellipsoid.WGS84.maximumRadius
  return pitchDeg + toDegrees(Math.atan2(rangeM * Math.cos(tilt), earthM + rangeM * Math.sin(tilt)))
}
const pointOf = ({ lon, lat, heightM }: LatLon & { heightM: number }): Cartesian3 => Cartesian3.fromDegrees(lon, lat, heightM)

function groundAhead(position: Cartesian3, direction: Cartesian3): number | undefined {
  const hit = IntersectionTests.rayEllipsoid(new Ray(position, direction), Ellipsoid.WGS84) as { start: number } | undefined
  return hit && hit.start > 0 ? hit.start : undefined
}
/** What a camera looks at: the ground, or a point about as far away as it is high. */
function shotOf(position: Cartesian3, direction: Cartesian3, up: Cartesian3): Shot {
  const rangeM = groundAhead(position, direction) ?? Math.max(500, Cartographic.fromCartesian(position).height)
  const at = Cartesian3.add(position, Cartesian3.multiplyByScalar(direction, rangeM, new Cartesian3()), new Cartesian3())
  const { longitude, latitude, height } = Cartographic.fromCartesian(at)
  const local = Matrix4.inverseTransformation(Transforms.eastNorthUpToFixedFrame(at), new Matrix4())
  const ahead = Matrix4.multiplyByPointAsVector(local, direction, new Cartesian3()), top = Matrix4.multiplyByPointAsVector(local, up, new Cartesian3())
  const level = Math.hypot(ahead.x, ahead.y) > 0.01 ? ahead : top // straight down, the top of the picture says where it is heading
  return {
    at: { lon: toDegrees(longitude), lat: toDegrees(latitude), heightM: height }, rangeM,
    headingDeg: toDegrees(Math.atan2(level.x, level.y)), pitchDeg: toDegrees(Math.asin(CesiumMath.clamp(ahead.z, -1, 1))),
  }
}
function shotOfPose({ headingDeg, pitchDeg, ...at }: CameraPose): Shot {
  const position = pointOf(at), world = Transforms.eastNorthUpToFixedFrame(position), h = toRadians(headingDeg), p = toRadians(pitchDeg)
  const toWorld = (x: number, y: number, z: number): Cartesian3 => Matrix4.multiplyByPointAsVector(world, new Cartesian3(x, y, z), new Cartesian3())
  return shotOf(position, toWorld(Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), Math.sin(p)), toWorld(-Math.sin(h) * Math.sin(p), -Math.cos(h) * Math.sin(p), Math.cos(p)))
}
