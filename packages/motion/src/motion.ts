// Moves every drawn aircraft one frame at a time. Holds what has to persist between frames (corrections, drawn
// touchdown, attitude); never changes a Flight. The viewer calls it from its one frame function; Node tests call it
// with made-up flights and times.
import type { AircraftId, AirportPack, Flight, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

/** What motion needs to know about the aircraft's type. The model that is drawn does not matter here. */
export interface Traits {
  generic: string                      // the catalog's shape name, 'narrowbody', 'heli', ...
}

export interface DrawnPose {
  readonly aircraftId: AircraftId
  readonly lat: number; readonly lon: number
  readonly wheelHeightM: number        // lowest wheel above the field, never negative
  readonly trackingHeightM: number     // the point that icons, labels and cameras use
  readonly headingDeg: number
  readonly pathPitch: number           // flight path angle, radians, eased
  readonly attitude: number            // body pitch, radians, nose up positive
  readonly groundSpeedKt: number       // the estimate's while coasting, else the report's
  readonly onSurface: boolean          // drawn on the ground, which can be before a report says so
  readonly gearDown: boolean
  readonly ageS: number                // since the last report
  readonly fade: number                // 0.2 to 1
  readonly touchdownDrawnAt?: Ms       // a drawn event, never proof of a landing
  readonly rotationDrawnAt?: Ms
  readonly estimate?: {                // present only while the filmed aircraft coasts
    readonly sinceMs: number; readonly runway: string; readonly onSurface: boolean; readonly altMslFt: number
  }
  readonly coastEnded: boolean         // it coasted the full 45 s and now holds
}

export interface MotionFrame {
  now: Ms                              // the shown clock: live time, or the replay's
  jump: boolean                        // after a long hidden tab, a seek, or a switch between live and replay: no gliding
  easeFast: boolean                    // the first data after an outage, found by the viewer's recovery watch: ease in about 1 s, not over the 2 s fade
  feedFailing: boolean
  filmed?: { aircraftId: AircraftId; mayCoast: boolean; runway?: string } // mayCoast is false for a departure
}

export interface Motion {
  /** The whole shown state after it changed. New reports are told by `position.observedAt`. An aircraft no longer in
   * `flights` is dropped, except the filmed one, which stays for up to 45 s after its last report. */
  setFlights(flights: ReadonlyMap<AircraftId, Flight>, traits: (flight: Flight) => Traits): void
  step(frame: MotionFrame): void
  readonly drawn: ReadonlyMap<AircraftId, DrawnPose>
  /** Forget everything: a replay opened, closed or was moved. */
  reset(): void
}

export function createMotion(pack: Pick<AirportPack, 'center' | 'elevationMslFt' | 'ellipsoidHeightM' | 'runwayEnds'>): Motion {
  return notBuilt('createMotion')
}
