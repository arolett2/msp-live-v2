// Which labels are drawn. Pure: rectangles in, choices out. Run every 120 ms.
import type { Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface Rect { x: number; y: number; width: number; height: number }
export interface LabelWish { key: string; rect: Rect; priority: number }
export interface LabelChoice { key: string; opacity: number }

export interface Declutter {
  /** `blocked`: panels. A label comes back only after two checks agree. Fades take 150 ms. */
  check(now: Ms, wishes: readonly LabelWish[], blocked: readonly Rect[]): void
  opacity(key: string, now: Ms): number
  readonly changes: number             // labels shown or hidden since the start
}
export function createDeclutter(): Declutter { return notBuilt('createDeclutter') }
