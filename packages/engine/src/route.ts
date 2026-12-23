// When what the aircraft plainly does overrules the route database. Ports js/routelabel.js.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, Role, RouteFact, RouteInfo } from '@msp-live/model'

export interface RouteEvidence {
  role: Role
  onGround: boolean
  landedRunway?: string
  liftedOffHere: boolean
  aligned: boolean                     // with its assigned runway now, or over the runway in the flare
  toThresholdNm?: number               // negative once past it
  heightFt?: number                    // above the field
  verticalRateFpm: number
}
export const routeShown = (route: RouteInfo, evidence: RouteEvidence, airport: Pick<AirportPack, 'iata' | 'icao'>): RouteFact['shows'] => notBuilt('routeShown')
