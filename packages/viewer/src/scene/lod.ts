// Icon or model, and how big, from the size on screen. Sizes are CSS px.
import { notBuilt } from '@msp-live/model'

export interface Lod {
  trueSizePx: number                   // what the real aircraft would cover
  iconPx: number; iconOpacity: number
  modelShown: boolean
  modelPx: number                      // never under 26
}
export function lod(lengthM: number, distanceM: number, pxPerMetreAt1m: number, onGround: boolean, smallness: number): Lod { return notBuilt('lod') }
