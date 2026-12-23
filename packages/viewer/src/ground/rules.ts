// The ground map's rules. Pure. It shows nothing rather than something old or invented.
import type { AircraftId, AirportPack, Flight, LivePicture, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface GroundAircraft {
  aircraftId: AircraftId; flight: Flight; label: string
  xM: number; yM: number               // from the airport's centre: east, and south (down the page)
  stale: boolean                       // over 20 s old
}
export type GroundFeed =
  | { ok: true; aircraft: GroundAircraft[] }
  | { ok: false; reason: 'simulated' | 'delayed' | 'future' | 'failing' | 'server-lost' }

/** Reported on the ground, inside the airport, no vehicles, at most 60 s old. */
export function groundFeed(picture: LivePicture, pack: AirportPack, now: Ms, lastMessageAt: Ms): GroundFeed { return notBuilt('groundFeed') }

/** 'Last known position' when stale; 'Speed unknown'; 'Stopped' at 0; 'Moving slowly' under 3 kt; 'Taxiing' under 30 kt;
 * else 'Moving on the ground'. */
export function groundStateWords(aircraft: GroundAircraft): string { return notBuilt('groundStateWords') }

export type GroundTrails = Map<AircraftId, { callsign?: string; points: { t: Ms; xM: number; yM: number }[] }>
/** At most 100 points; starts again after a 20 s gap or a new callsign. */
export function addToTrails(trails: GroundTrails, aircraft: readonly GroundAircraft[]): void { notBuilt('addToTrails') }

/** 'Gate C5', 'Gate C5 or C7', 'Runway 12R/30L', 'Taxiway A' or 'Airfield'. */
export function nearestFeature(pack: AirportPack, xM: number, yM: number): string { return notBuilt('nearestFeature') }
/** The sentence on metering, pushback or taxi in a broadcast, if there is one. */
export function groundNotice(text: string): string | undefined { return notBuilt('groundNotice') }
