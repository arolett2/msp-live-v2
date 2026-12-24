// Every camera (Arrival, Takeoff, Tour) runs inside one session. The session, not the camera, remembers what the
// viewer was doing and puts it back.
import type { ReplayPlace } from '../replay/controller.ts'
import type { FilmState, UiState } from '../state/store.ts'
import type { CameraPose, EndReason } from './pose.ts'

/** Everything a camera may disturb. Two of these are compared field by field in CAM-7. */
export interface ViewerSnapshot {
  camera: CameraPose
  ui: Omit<UiState, 'hovered'>         // selection, Follow, filters, layers, lighting, search, sort, panel, pop-up, view
  replay?: ReplayPlace                 // absent: live
  address: string                      // the '#...' part
  focus?: string                       // id of the focused control
}

export interface SessionParts {
  capture(): ViewerSnapshot
  /** Replay first, then selection and Follow once the aircraft are back, then the camera. The pop-up opens again,
   * except 'offer'. */
  restore(snapshot: ViewerSnapshot, options: { toFirstView: boolean; durationMs: number }): Promise<void>
  /** Controls away, letterbox, exit hint. */
  setFilm(film: FilmState | undefined, look?: { letterbox: boolean }): void
}

/** What a camera is given. Once `ended` is true it must stop. */
export interface SessionHandle {
  readonly ended: boolean
  setShot(film: FilmState): void
  end(reason: EndReason): Promise<void>
}

export interface CameraSession {
  readonly active: FilmState | undefined
  /** Ends a running camera first ('replaced'), keeping that camera's snapshot: the viewer gets back what they had
   * before the first of them. Call it before opening a replay for the camera: the snapshot must hold what was there
   * before, and the session closes that replay. */
  begin(film: FilmState, options: { letterbox: boolean }): Promise<SessionHandle>
  /** Asked by the key, click and wheel handlers. True: it ended a camera, and the event must do nothing else. */
  handleInput(input: SessionInput): boolean
  /** When nothing is being put back any more. Until then the traffic on screen may be the last film's. */
  settled(): Promise<void>
}
export type SessionInput =
  | { kind: 'key'; key: string; withModifier: boolean }
  | { kind: 'click' | 'wheel'; onMap: boolean }

const BACK_MS = { byHand: 600, byItself: 1200 } // the way back to where the camera was

export function createCameraSession(parts: SessionParts): CameraSession {
  interface Running { film: FilmState; ended: boolean }
  let running: Running | undefined
  let before: ViewerSnapshot | undefined // of the first of several cameras in a row
  let restoring: Promise<void> | undefined

  function end(one: Running, reason: EndReason): Promise<void> {
    if (one.ended) return restoring ?? Promise.resolve()
    one.ended = true
    running = undefined
    const snapshot = before!, byItself = reason !== 'left' && reason !== 'replaced'
    before = undefined
    parts.setFilm(undefined)
    const mine = parts.restore(snapshot, { toFirstView: one.film.camera === 'tour' && reason === 'finished', durationMs: byItself ? BACK_MS.byItself : BACK_MS.byHand })
      .finally(() => { if (restoring === mine) restoring = undefined })
    return restoring = mine
  }
  const settled = async (): Promise<void> => { while (restoring) await restoring.catch(() => {}) }
  return {
    get active() { return running?.film },
    settled,
    async begin(film, look) {
      // Begun while the last one is still being put back, it would remember a place on the way.
      await settled()
      if (running) running.ended = true
      before ??= parts.capture()
      const mine: Running = running = { film, ended: false }
      parts.setFilm(film, look)
      return {
        get ended() { return mine.ended },
        setShot(next) {
          if (mine.ended) return
          mine.film = next
          parts.setFilm(next)
        },
        end: (reason) => end(mine, reason),
      }
    },
    handleInput(input) {
      if (!running || !endsCamera(running.film.camera, input)) return false
      end(running, 'left').catch((error: unknown) => console.error('What was there before the camera could not all be put back.', error))
      return true
    },
  }
}

/** Any key, click or wheel ends the Tour, except U and shortcuts with Ctrl, Alt or Cmd. The other two end by Esc: a drag
 * and the wheel look around in them (by-hand.ts), and their other keys do what they always do. */
export function endsCamera(camera: FilmState['camera'], input: SessionInput): boolean {
  if (camera !== 'tour') return input.kind === 'key' && input.key === 'Escape'
  // Shift comes before a capital U, and alone it says nothing.
  return input.kind !== 'key' || !(input.withModifier || ['u', 'U', 'Shift'].includes(input.key))
}
