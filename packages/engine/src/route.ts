// When what the aircraft plainly does overrules the route database. Ports js/routelabel.js.
import type { AirportPack, Place, Role, RouteFact, RouteInfo } from '@msp-live/model'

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

type Airport = Pick<AirportPack, 'iata' | 'icao'>
export const isAirport = (place: Place | undefined, airport: Airport): boolean =>
  !!place && (place.icao === airport.icao || (place.iata !== undefined && place.iata === airport.iata))

// The database is overruled only when the aircraft is plainly landing at or leaving this airport and the route does not
// say so: it leaves the airport out, or has it at the wrong end (the outbound leg shown for the aircraft landing here).
// Arriving or departing on its own is an inference and never enough.
export const routeShown = (route: RouteInfo, evidence: RouteEvidence, airport: Airport): RouteFact['shows'] => {
  const { role, onGround, toThresholdNm, heightFt } = evidence
  if (role === 'departing' && !onGround && evidence.liftedOffHere) return isAirport(route.origin, airport) ? 'route' : 'from-here'
  const onFinal = role === 'arriving' && !onGround && evidence.aligned && evidence.verticalRateFpm <= 100 &&
    toThresholdNm !== undefined && toThresholdNm >= -0.5 && toThresholdNm <= 10 && heightFt !== undefined && heightFt < 4000
  if (onFinal || (onGround && evidence.landedRunway !== undefined)) return isAirport(route.destination, airport) ? 'route' : 'to-here'
  return 'route'
}
