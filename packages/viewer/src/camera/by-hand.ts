// Looking around while Arrival or Takeoff Cam runs: a drag goes round the aircraft; the wheel, or two fingers, closer or
// away. What begins here stays here: the map under it must not turn, zoom or select, also when the film ends meanwhile.

/** What is needed of a DOM event. `timeStamp` is the browser's own time. */
export interface HandEvent {
  type: string; timeStamp: number
  onMap: boolean
  pointerId?: number; x?: number; y?: number
  turnedPx?: number                    // of the wheel, above 0: away
  pinched?: boolean                    // two fingers on a trackpad come as a wheel with Ctrl
  detail?: number                      // of a click: 0 when it was made with a key or by the page
}
export interface Looker {
  /** A film that can be looked around in. */
  readonly active: boolean
  turn(rightPx: number, downPx: number): void
  /** The distance is changed by this factor. */
  zoom(factor: number): void
}

export const HAND_EVENTS = ['pointermove', 'pointercancel'] as const // besides those that may end a film
const DRAG_PX = 3                      // a click with a trembling hand is no drag
const WHEEL_PAUSE_MS = 200             // see ending.ts
const PER_PX = { wheel: 0.0015, pinch: 0.01 }

/** Says of each event whether the rest of the page must not see it. */
export function createHand(looker: Looker): (event: HandEvent) => boolean {
  const down = new Map<number, { x: number; y: number }>()
  let mine = false, dragging = false, wheelAt = -Infinity

  function move(id: number, x: number, y: number): void {
    const was = down.get(id)!, other = [...down].find(([one]) => one !== id)?.[1]
    if (!dragging && !other && Math.hypot(x - was.x, y - was.y) <= DRAG_PX) return
    dragging = true
    down.set(id, { x, y })
    if (!looker.active) return
    if (!other) return looker.turn(x - was.x, y - was.y)
    const apart = Math.hypot(x - other.x, y - other.y)
    if (apart > 0) looker.zoom(Math.hypot(was.x - other.x, was.y - other.y) / apart)
  }

  return ({ type, timeStamp, onMap, pointerId = 0, x = 0, y = 0, turnedPx = 0, pinched = false, detail }) => {
    switch (type) {
      case 'pointerdown':
        if (down.size === 0) mine = dragging = false
        if (!looker.active || !onMap) return mine
        down.set(pointerId, { x, y })
        return mine = true
      case 'pointermove':
        if (!down.has(pointerId)) return false
        move(pointerId, x, y)
        return true
      case 'pointerup': case 'pointercancel':
        down.delete(pointerId)
        return mine
      case 'wheel': {
        const goesOn = timeStamp - wheelAt < WHEEL_PAUSE_MS
        if (!(looker.active && onMap) && !goesOn) return false
        wheelAt = timeStamp
        if (looker.active && onMap) looker.zoom(Math.exp(turnedPx * (pinched ? PER_PX.pinch : PER_PX.wheel)))
        return true
      }
      case 'click': return mine && detail !== 0
      case 'mousedown': case 'mouseup': case 'dblclick': return mine
      default: return false
    }
  }
}
