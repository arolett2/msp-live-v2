// The only file that may touch private parts of Cesium 1.148.1. When Cesium is upgraded, check this file and nothing
// else. Each function throws at start-up, by name, if the part it needs is missing.
import { BillboardCollection, Cartesian2, PerspectiveFrustum, PrimitiveCollection } from 'cesium'
import type { Camera, Cartesian3, CesiumWidget, CullingVolume, JulianDate, LabelCollection, PerspectiveOffCenterFrustum, Scene } from 'cesium'

export interface CesiumPrivate {
  /** Move the Follow camera to where the aircraft is in THIS frame. Cesium moves it on the clock tick, before our
   * positions are known, which left the camera one frame behind and shook the picture. (`_entityView`) */
  syncFollow(): void
  /** Put the middle of the picture at this point of the canvas, picking included. (the frustum's `clone`, the camera's
   * pick ray, and the off-centre cull volume used while picking) */
  setPictureCentre(xPx: number, yPx: number): void
  /** Everything Cesium does in a frame before and after `preRender` that moves the camera, without drawing: for tests
   * that hold the clock. (`initializeFrame`, `_postRender`) */
  frameWithoutDrawing(preRender: () => void): void
  /** For tests: a whole frame, with all that loads in one, of which only the picture is left out. In software a picture
   * takes up to half a second. What is drawn into a piece of the map has no pass, and is not left out. Nor is what a pick
   * draws, to find what is under the pointer. (`context.clear`, `context.draw`, `resolveFramebuffers`, `frameState.passes`) */
  frameWithoutPicture(): void
  /** Images in the icon atlas, which must not grow. (`_textureAtlas`) */
  atlasImages(): number
  /** How often the page read pixels back from the graphics card. (`context._gl.readPixels`, wrapped to count) */
  readBacks(): number
  /** For tests: the answer says whether all that was drawn before this call is finished. The graphics card goes on behind
   * the page's back, and in software for many seconds, in which no click arrives. (`context._gl.fenceSync`) */
  drawingEnds(): () => boolean
}

interface EntityView { entity: unknown; update(time: JulianDate): void }
interface PrivateWidget { _entityView: EntityView | undefined; _postRender(): void }
interface PrivateScene {
  initializeFrame(): void
  resolveFramebuffers(pass: unknown): void // the last strokes over the whole picture, and onto the page
  context: { _gl: WebGL2RenderingContext; clear: Draws; draw: Draws }
  frameState: { passes: { pick: boolean } }
}
type Draws = (command: unknown, pass: unknown, ...more: unknown[]) => void
interface PrivateLens { _offCenterFrustum: PerspectiveOffCenterFrustum }

function need(what: unknown, name: string): void {
  if (!what) throw new Error(`Cesium's private part "${name}" is not there. This app works with Cesium 1.148.1; packages/viewer/src/scene/private.ts must be checked against another version.`)
}

export function openPrivate(widget: CesiumWidget): CesiumPrivate {
  const { scene, clock } = widget, hidden = widget as unknown as PrivateWidget, inside = scene as unknown as PrivateScene
  need('_entityView' in hidden, '_entityView')
  need(hidden._postRender, '_postRender')
  need(inside.initializeFrame, 'initializeFrame')
  need(inside.context.clear, 'context.clear')
  need(inside.context.draw, 'context.draw')
  need(inside.resolveFramebuffers, 'resolveFramebuffers')
  need(inside.frameState.passes, 'frameState.passes')
  return {
    syncFollow() {
      const view = hidden._entityView
      if (view && view.entity === widget.trackedEntity) view.update(clock.currentTime)
    },
    setPictureCentre: pictureCentre(scene),
    frameWithoutDrawing(preRender) {
      inside.initializeFrame()
      clock.tick()
      preRender()
      hidden._postRender()
    },
    frameWithoutPicture() {
      const { context, resolveFramebuffers } = inside, { clear, draw } = context
      const picking = (): boolean => inside.frameState.passes.pick
      const notThePicture = (draws: Draws): Draws => (command, pass, ...more) => { if (!pass || picking()) draws.call(context, command, pass, ...more) }
      Object.assign(context, { clear: notThePicture(clear), draw: notThePicture(draw) })
      inside.resolveFramebuffers = (pass) => { if (picking()) resolveFramebuffers.call(scene, pass) }
      try { widget.render() } finally { Object.assign(context, { clear, draw }); inside.resolveFramebuffers = resolveFramebuffers }
    },
    atlasImages: atlasImages(scene),
    readBacks: countReadBacks(inside),
    drawingEnds() {
      const gl = inside.context._gl, fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      gl.flush()
      return () => {
        if (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return false
        gl.deleteSync(fence)
        return true
      }
    },
  }
}

// ---------------------------------------------------------------- the picture's centre

// PerspectiveFrustum has an xOffset and yOffset, but in units of its near plane; the renderer clones the frustum with
// another near plane for each slice of depth, and clone() leaves the offset out. So here it is worked out from the
// lens itself, and a clone gets it too.
function pictureCentre(scene: Scene): CesiumPrivate['setPictureCentre'] {
  const { camera, canvas } = scene, lens = camera.frustum
  if (!(lens instanceof PerspectiveFrustum)) throw new Error('the camera has no perspective lens')
  const off = { x: 0, y: 0 }           // of the centre, from the middle of the canvas; 1 is its edge; y is up
  const tangents = (of: PerspectiveFrustum): { x: number; y: number } => {
    const long = Math.tan(of.fov! / 2), wide = of.aspectRatio! > 1
    return wide ? { x: long, y: long / of.aspectRatio! } : { x: long * of.aspectRatio!, y: long }
  }
  const shift = (one: PerspectiveFrustum): void => {
    for (const [name, axis] of [['xOffset', 'x'], ['yOffset', 'y']] as const) {
      Object.defineProperty(one, name, { configurable: true, get: () => -off[axis] * tangents(one)[axis] * one.near, set() {} })
    }
    const clone = PerspectiveFrustum.prototype.clone
    one.clone = (result) => {
      const copy = clone.call(one, result)
      if (!shifted.has(copy)) { shifted.add(copy); shift(copy) }
      return copy
    }
  }
  const shifted = new WeakSet([lens])
  shift(lens)

  // Cesium's ray and its cull volume for picking are those of a centred picture.
  const ray = camera.getPickRay, moved = new Cartesian2()
  need(ray, 'Camera.getPickRay')
  camera.getPickRay = function (this: Camera, at, result) {
    moved.x = at.x - (off.x * canvas.clientWidth) / 2
    moved.y = at.y + (off.y * canvas.clientHeight) / 2
    return ray.call(this, moved, result)
  }
  let picking = 0
  for (const name of ['pick', 'drillPick'] as const) {
    const real = scene[name] as (...args: unknown[]) => unknown
    ;(scene as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => { picking++; try { return real.apply(scene, args) } finally { picking-- } }
  }
  const full = (lens as unknown as PrivateLens)._offCenterFrustum
  need(full, '_offCenterFrustum')
  const offCentre = Object.getPrototypeOf(full) as PerspectiveOffCenterFrustum, cull = offCentre.computeCullingVolume
  need(cull, 'PerspectiveOffCenterFrustum.computeCullingVolume')
  offCentre.computeCullingVolume = function (this: PerspectiveOffCenterFrustum, position: Cartesian3, direction: Cartesian3, up: Cartesian3): CullingVolume {
    // While picking, only the small one round the cursor needs it; the whole picture's has it already.
    if (picking === 0 || this === full || this.right! - this.left! > lens.near * tangents(lens).x) return cull.call(this, position, direction, up)
    const { left, right, top, bottom } = this, by = { x: lens.xOffset, y: lens.yOffset }
    this.left = left! + by.x; this.right = right! + by.x; this.top = top! + by.y; this.bottom = bottom! + by.y
    try { return cull.call(this, position, direction, up) } finally { Object.assign(this, { left, right, top, bottom }) }
  }

  return (xPx, yPx) => {
    const { clientWidth, clientHeight } = canvas
    if (clientWidth === 0 || clientHeight === 0) return
    off.x = (2 * xPx) / clientWidth - 1
    off.y = 1 - (2 * yPx) / clientHeight
  }
}

// ---------------------------------------------------------------- counts, for tests

const atlasOf = (icons: BillboardCollection) => (icons as unknown as { _textureAtlas?: { numberOfImages?: number } })._textureAtlas

function atlasImages(scene: Scene): () => number {
  const probe = new BillboardCollection()
  need(atlasOf(probe)?.numberOfImages !== undefined, '_textureAtlas.numberOfImages')
  probe.destroy()
  const count = (all: PrimitiveCollection): number => {
    let images = 0
    for (let i = 0; i < all.length; i++) {
      const one: unknown = all.get(i)
      if (one instanceof PrimitiveCollection) images += count(one)
      else if (one instanceof BillboardCollection) images += atlasOf(one)!.numberOfImages!
    }
    return images
  }
  return () => count(scene.primitives)
}

/** Whether every letter of the labels is drawn. A letter's first picture takes two more drawn frames. (`ready`) */
export function lettersReady(labels: LabelCollection): boolean {
  const { ready } = labels as unknown as { ready?: boolean }
  need(ready !== undefined, 'LabelCollection.ready')
  return ready!
}

function countReadBacks({ context }: PrivateScene): () => number {
  const gl = context?._gl
  need(gl?.readPixels, 'context._gl.readPixels')
  let count = 0
  const read = gl.readPixels as (...args: unknown[]) => void
  // Also the slow way round, through a buffer, begins with it.
  gl.readPixels = (...args: unknown[]) => { count++; read.apply(gl, args) }
  return () => count
}
