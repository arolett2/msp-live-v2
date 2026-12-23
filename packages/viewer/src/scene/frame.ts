// The one place where a frame happens. Cesium calls it once per frame from the only `preRender` listener in the app.
// The order is the point: the old app moved the camera before it knew where the aircraft were.
import type { Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export const FRAME_STEPS = ['clock', 'replay', 'traffic', 'motion', 'camera', 'picture-centre', 'layers', 'overlay', 'sample'] as const
export type FrameStep = (typeof FRAME_STEPS)[number]

export interface FrameInfo {
  now: Ms                              // the shown clock
  serverNow: Ms                        // the live clock, also during a replay
  elapsedMs: number                    // since the last frame on the shown clock, 0 to 2,000
  realElapsedMs: number                // the same on the live clock: for cameras, shots, fades, blinking and turning parts
}
export type FrameSteps = Record<Exclude<FrameStep, 'clock'>, (frame: FrameInfo) => void>

export interface FrameLoop {
  /** Runs the steps in order. A step that throws is logged once, and the later steps still run. */
  run(): void
  readonly count: number
}
export function createFrameLoop(clock: { shown(): Ms; server(): Ms }, steps: FrameSteps): FrameLoop { return notBuilt('createFrameLoop') }
