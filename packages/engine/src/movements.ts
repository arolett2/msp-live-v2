// Landings and lift-offs as they are confirmed, and the partial clips either side of a gap. Ports movementStep in
// js/legs.js and movementDetector in server/history.mjs.
import { notBuilt } from '@msp-live/model'
import type { AircraftId, AirportPack, Movement, Ms } from '@msp-live/model'

// Heights are above the field. The old rule had pressure altitudes that suit only MSP (2,900, 1,500 and 4,500 ft); these
// are the same heights there and also work at a high airport.
export const MOVEMENT = {
  shortGapMs: 5 * 60_000, longGapMs: 40 * 60_000, turnaroundMs: 4 * 60_000,
  airborneKt: 70, airborneFt: 659, surfaceNm: 2.5, samePlaceNm: 1, nearNm: 3, lowFt: 2059, gapClimbFt: 3659, stoppedKt: 2,
  clipAfterMs: 120_000,
} as const

export interface MovementSample {
  t: Ms; lat: number; lon: number
  onGround: boolean
  altFt?: number                       // absent on the ground
  groundSpeedKt: number
  verticalRateFpm?: number
  trackDeg?: number
  callsign?: string; registration?: string; typeCode?: string; category?: string
}
export interface MovementDetector {
  // The movement this report confirms, or an open clip it extends (same id, later `end`). Reports in time order.
  step(aircraftId: AircraftId, sample: MovementSample): Movement | undefined
  forget(aircraftId: AircraftId): void
  save(): unknown                      // plain JSON
}
export const createMovementDetector = (pack: AirportPack, options?: { simulated?: boolean; from?: unknown }): MovementDetector => notBuilt('createMovementDetector')
