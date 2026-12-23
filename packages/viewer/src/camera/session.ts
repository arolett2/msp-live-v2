// Every camera (Arrival, Takeoff, Tour) runs inside one session. The session, not the camera, remembers what the
// viewer was doing and puts it back.
import { notBuilt } from '@msp-live/model'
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
}
export type SessionInput =
  | { kind: 'key'; key: string; withModifier: boolean }
  | { kind: 'click' | 'wheel'; onMap: boolean }

export function createCameraSession(parts: SessionParts): CameraSession { return notBuilt('createCameraSession') }

/** Any key, click or wheel ends the Tour, except U and shortcuts with Ctrl, Alt or Cmd. The other two end by Esc, and
 * by a click or wheel on the map; their other keys do what they always do. */
export function endsCamera(camera: FilmState['camera'], input: SessionInput): boolean { return notBuilt('endsCamera') }
