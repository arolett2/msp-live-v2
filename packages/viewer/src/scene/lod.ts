// Icon or model, and how big, from the size on screen. Sizes are CSS px.

export interface Lod {
  trueSizePx: number                   // what the real aircraft would cover
  iconPx: number; iconOpacity: number
  modelShown: boolean
  modelPx: number                      // never under 26
}

export const MODEL_MIN_PX = 26
const MODEL_FROM_PX = 22, MODEL_TO_M = 12_000, ICON_GONE_PX = 40

// The smallest icon by distance. On the ground they are smaller, so that the parked ramp does not swamp the view.
interface Smallest { nearM: number; nearPx: number; farM: number; farPx: number }
const GROUND: Smallest = { nearM: 3000, nearPx: 22, farM: 22_000, farPx: 11 }
const AIR: Smallest = { nearM: 3000, nearPx: 28, farM: 220_000, farPx: 20 }

const part = (from: number, to: number, x: number): number => Math.min(1, Math.max(0, (x - from) / (to - from)))
const smooth = (u: number): number => u * u * (3 - 2 * u)

/** `lengthM` is the larger of length and span; `smallness` makes the smallest icon smaller for light aircraft and vans.
 * The model comes before the icon goes, and an icon goes only for a model, so something is always drawn. */
export function lod(lengthM: number, distanceM: number, pxPerMetreAt1m: number, onGround: boolean, smallness: number): Lod {
  const away = Math.max(1, distanceM), trueSizePx = (lengthM * pxPerMetreAt1m) / away, { nearM, nearPx, farM, farPx } = onGround ? GROUND : AIR
  const modelShown = trueSizePx >= MODEL_FROM_PX && away <= MODEL_TO_M
  return {
    trueSizePx, modelShown,
    iconPx: Math.max(trueSizePx, (nearPx + (farPx - nearPx) * part(nearM, farM, away)) * smallness),
    iconOpacity: modelShown ? 1 - smooth(part(MODEL_MIN_PX, ICON_GONE_PX, trueSizePx)) : 1,
    modelPx: Math.max(MODEL_MIN_PX, trueSizePx),
  }
}

const SMALLNESS: Record<string, number> = { A1: 0.7, A2: 0.85, A3: 1, A4: 1.1, A5: 1.25, A7: 0.8, C1: 0.55, C2: 0.55 }
export const smallnessOf = (category: string | undefined): number => SMALLNESS[category ?? ''] ?? 0.95
