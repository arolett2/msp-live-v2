// Arriving, departing, on the ground, passing. Ports js/classify.js; its numbers for one airport are in the pack.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Ms, Role } from '@msp-live/model'

export interface ClassifierSample {
  t: Ms
  onGround: boolean
  lat: number; lon: number
  altFt?: number                       // altBaroFt, else altGeomHaeFt; absent on the ground
  trackDeg?: number
  groundSpeedKt: number                // 0 when not reported
  verticalRateFpm: number              // 0 when not reported
  category?: string
}
// Plain JSON, saved with the engine. The old Infinity is an absent field here.
export interface ClassifierState {
  role?: Role                          // absent before the first report
  t?: Ms
  samples: number
  groundRun: number; airRun: number
  pending?: { role: Role; since: Ms }
  smoothedRateFpm?: number
  lowestNearFt?: number; lowestOnFinalFt?: number
  goAround: boolean
  otherField?: string                  // 'elsewhere', or a nearby field's id
  underArrivals: boolean; underDepartures: boolean
  outboundSince?: Ms
}
export interface Classifier {
  start(): ClassifierState
  // Changes `state` and gives it back. A report no newer than the last one changes nothing.
  step(state: ClassifierState, sample: ClassifierSample): ClassifierState
}
export const createClassifier = (pack: Pick<AirportPack, 'center' | 'elevationMslFt' | 'runwayEnds' | 'nearbyFields' | 'classifier'>): Classifier => notBuilt('createClassifier')
