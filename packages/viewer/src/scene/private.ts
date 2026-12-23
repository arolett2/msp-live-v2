// The only file that may touch private parts of Cesium 1.148.1. When Cesium is upgraded, check this file and nothing
// else. Each function throws at start-up, by name, if the part it needs is missing.
import type { CesiumWidget } from 'cesium'
import { notBuilt } from '@msp-live/model'

export interface CesiumPrivate {
  /** Move the Follow camera to where the aircraft is in THIS frame. Cesium moves it on the clock tick, before our
   * positions are known, which left the camera one frame behind and shook the picture. (`_entityView`) */
  syncFollow(): void
  /** Put the middle of the picture at this point of the canvas, picking included. (the frustum's `clone`, the camera's
   * pick ray, and the off-centre cull volume used while picking) */
  setPictureCentre(xPx: number, yPx: number): void
  /** Images in the icon atlas, which must not grow. (`_textureAtlas`) */
  atlasImages(): number
  /** How often the page read pixels back from the graphics card. (`context._gl.readPixels`, wrapped to count) */
  readBacks(): number
}
export function openPrivate(widget: CesiumWidget): CesiumPrivate { return notBuilt('openPrivate') }
