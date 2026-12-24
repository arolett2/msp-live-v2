// The one press, click or turn of the wheel that ends a camera. It does nothing else, and neither does the rest of the
// same gesture: that would select an aircraft, take the focus, or stop the way back to where the viewer was.
import type { SessionInput } from './session.ts'

/** What is needed of a DOM event. `timeStamp` is the browser's own time: a gesture is made by a real hand. */
export interface HeardEvent {
  type: string; timeStamp: number
  onMap: boolean
  onHudToggle: boolean                 // 'Hide HUD' works during cameras
  key?: string; repeat?: boolean; withModifier?: boolean
  detail?: number                      // of a click: 0 when it was made with a key or by the page
}
export interface Watched {
  readonly filming: boolean
  readonly restoring: boolean
  /** True: it ended a camera. */
  handleInput(input: SessionInput): boolean
}

export const HEARD = ['keydown', 'pointerdown', 'wheel', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const
/** A trackpad sends an event every 10 to 50 ms while it coasts. After a pause this long it is another turn. */
const WHEEL_PAUSE_MS = 200

/** Says of each event whether the rest of the page must not see it. */
export function createEnding(watched: Watched): (event: HeardEvent) => boolean {
  let click = false, key: string | undefined, wheelAt = -Infinity // what ended the last camera, while it goes on
  const ends = ({ onHudToggle }: HeardEvent, input: SessionInput): boolean => watched.filming && !onHudToggle && watched.handleInput(input)

  return (event) => {
    const { type, onMap, timeStamp } = event
    switch (type) {
      case 'keydown': {
        const { key: pressed = '', withModifier = false } = event
        if (event.repeat) return watched.filming || pressed === key // held down, a key would start and end it by turns
        const ended = ends(event, { kind: 'key', key: pressed, withModifier })
        key = ended ? pressed : undefined
        return ended
      }
      case 'pointerdown': return click = ends(event, { kind: 'click', onMap })
      case 'wheel': {
        const goesOn = timeStamp - wheelAt < WHEEL_PAUSE_MS
        if (!goesOn && !ends(event, { kind: 'wheel', onMap })) return onMap && watched.restoring // a slow wheel, notch by notch
        wheelAt = timeStamp
        return true
      }
      // A button pressed with a key gives a click too, and has nothing to do with the last one of the mouse.
      case 'click': return click && event.detail !== 0
      default: return click
    }
  }
}
