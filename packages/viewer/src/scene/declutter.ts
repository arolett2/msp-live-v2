// Which labels are drawn. Pure: rectangles in, choices out. Run every 120 ms.
import type { AircraftKind, Ms, Role } from '@msp-live/model'

export interface Rect { x: number; y: number; width: number; height: number }
export interface LabelWish { key: string; rect: Rect; priority: number }
export interface LabelChoice { key: string; opacity: number }

export interface Declutter {
  /** `blocked`: panels. A label comes back only after two checks agree. Fades take 150 ms. */
  check(now: Ms, wishes: readonly LabelWish[], blocked: readonly Rect[]): void
  opacity(key: string, now: Ms): number
  readonly changes: number             // labels shown or hidden since the start
}

/** From this priority up somebody asked for this very label: it is drawn over panels too, and without waiting. */
export const ASKED_FOR = 900
const STAYS = 40                       // extra priority of a label that is there, so that near-ties do not flicker
const MARGIN_PX = 3
const AGREEING = 2                     // checks
const AWAY_MS = 1200                   // at least, so that crossing traffic does not make labels flicker
const FADE_MS = 150

interface Label { shown: boolean; agreed: number; changedAt: Ms; opacity: number /* when it changed */ }

export function overlap(a: Rect, b: Rect, marginPx = 0): boolean {
  return a.x < b.x + b.width + marginPx && b.x < a.x + a.width + marginPx && a.y < b.y + b.height + marginPx && b.y < a.y + a.height + marginPx
}

export function createDeclutter(): Declutter {
  const labels = new Map<string, Label>()
  let changes = 0

  function opacity(key: string, now: Ms): number {
    const label = labels.get(key)
    if (!label) return 0
    const faded = Math.max(0, now - label.changedAt) / FADE_MS
    return label.shown ? Math.min(1, label.opacity + faded) : Math.max(0, label.opacity - faded)
  }
  function turn(key: string, label: Label, now: Ms): void {
    Object.assign(label, { opacity: opacity(key, now), shown: !label.shown, changedAt: now, agreed: 0 })
    changes++
  }
  return {
    get changes() { return changes },
    opacity,
    check(now, wishes, blocked) {
      const score = ({ key, priority }: LabelWish): number => priority + (labels.get(key)?.shown ? STAYS : 0)
      const placed: Rect[] = [], free = new Map<string, boolean>() // whether it was asked for
      for (const { key, rect, priority } of [...wishes].sort((a, b) => score(b) - score(a))) {
        const asked = priority >= ASKED_FOR
        if (placed.some((other) => overlap(other, rect, MARGIN_PX)) || (!asked && blocked.some((panel) => overlap(panel, rect, MARGIN_PX)))) continue
        placed.push(rect)
        free.set(key, asked)
        if (!labels.has(key)) labels.set(key, { shown: false, agreed: 0, changedAt: -Infinity, opacity: 0 })
      }
      for (const [key, label] of labels) {
        const asked = free.get(key), wanted = asked !== undefined
        if (wanted === label.shown) label.agreed = 0
        // Goes at once, so that two are never drawn over each other.
        else if (!wanted || asked) turn(key, label, now)
        else if (now - label.changedAt >= AWAY_MS && ++label.agreed >= AGREEING) turn(key, label, now)
        if (!wanted && now - label.changedAt >= AWAY_MS) labels.delete(key)
      }
    },
  }
}

// ---------------------------------------------------------------- who has a claim to a label

/** The camera height above which one badge stands in for all aircraft on the ground. */
export const AIRSPACE_M = 25_000
/** Of what is not an aircraft. */
export const PRIORITY = { badge: 850, runway: 800, taxiway: 200, ring: 150, gate: 100 } as const
const SUBJECT_COVERS_PX = 90, PARKED_M = 5500, MOVING_KT = 3

export interface LabelClaim {
  selected: boolean; hovered: boolean; emergency: boolean
  switchedOn: boolean                  // the callsigns layer
  kind: AircraftKind; role: Role
  named: boolean                       // has a callsign or a registration
  onSurface: boolean; groundSpeedKt: number
  distanceM: number; cameraHeightM: number
  drawnPx: number                      // width on the screen of its icon or model, 0 when neither is drawn
  film?: { subject: boolean; close: boolean }
}
/** The priority of an aircraft's label, or undefined for none. Nearer ones go first among equals. */
export function claimOf({ selected, hovered, emergency, switchedOn, kind, role, named, onSurface, groundSpeedKt, distanceM, cameraHeightM, drawnPx, film }: LabelClaim): number | undefined {
  // Close up the caption names a camera's subject; a label would lie across its fin.
  if (film?.subject) return drawnPx > SUBJECT_COVERS_PX ? undefined : 1000
  if (film && (onSurface || (role !== 'arriving' && role !== 'departing'))) return undefined
  if (film?.close && drawnPx === 0) return undefined // others have no icon then, only a model
  if (selected) return 1000
  if (hovered) return ASKED_FOR
  if (emergency) return ASKED_FOR - 1  // before all others, wherever it is, but not over a panel
  if (!switchedOn || kind === 'vehicle' || !named) return undefined
  if (onSurface && (cameraHeightM > AIRSPACE_M || (groundSpeedKt < MOVING_KT && distanceM > PARKED_M))) return undefined
  const priority = onSurface ? (groundSpeedKt >= MOVING_KT ? 500 : 300) : role === 'arriving' || role === 'departing' ? 600 : role === 'ground' ? 300 : 450
  return priority - nearness(distanceM)
}
/** Up to 39, so that it never outweighs a label that is there already. */
export const nearness = (distanceM: number): number => Math.min(STAYS - 1, distanceM / 1000)
