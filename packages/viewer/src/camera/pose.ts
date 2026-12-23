import type { AircraftId } from '@msp-live/model'

/** A camera in the world, in units a person can read. Positions are above the field, not the sea. */
export interface CameraPose {
  lon: number; lat: number; heightM: number
  headingDeg: number; pitchDeg: number; rollDeg: number
  fovDeg: number
}

export type EndReason =
  | 'left'                             // a key, click, wheel, or the same button again
  | 'finished'                         // it reached its own end
  | 'lost' | 'rejected' | 'abandoned' | 'holding' // the takeoff and arrival endings
  | 'nothing-shown'                    // the replay it opened never had the aircraft to film
  | 'replaced'                         // another camera started

export interface CameraSubject { aircraftId: AircraftId; name: string; runway: string }
