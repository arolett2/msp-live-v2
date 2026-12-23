// Every sentence that depends on what is known and how. The panel, list, captions and flight search use these, so they
// cannot disagree. Plain text: the caller inserts it as text. Ported from the old js/flight.js; 'MSP' becomes shortName.
import { notBuilt } from './not-built.ts'
import type { AcceptedPosition, AirportPack, Conflict, Direction, Fact, Flight, Ms, Movement, Resolved, RunwayFact, SourceHealth, TakeoffState, UnknownReason, WeatherReport } from '../../../spec/contracts.ts'

export type AirportNames = Pick<AirportPack, 'shortName' | 'iata' | 'icao'>
export interface Words { text: string; detail: string } // detail is '' when there is nothing to add

export const roleWords = (role: Flight['role'], names: AirportNames): Words => notBuilt('roleWords')
// 'Airborne · climbing', 'Take-off roll · Rwy 17 · 119 kt', 'On runway 30L · rolling out', 'On the ground · taxiing'
export const phaseWords = (flight: Flight): string => notBuilt('phaseWords')
export const runwayWords = (runway: Resolved<RunwayFact>): string => notBuilt('runwayWords') // 'Rwy 30L', 'likely Rwy 30L' or ''
export const routeWords = (flight: Flight, names: AirportNames): Words => notBuilt('routeWords')
// 'Boarding · gate T1A14 · read 2 min ago · not yet updated', or why there is no listing line; '' for vehicles.
export const scheduleWords = (flight: Flight, now: Ms): string => notBuilt('scheduleWords')
export const gateWords = (gate: Flight['gate']): string => notBuilt('gateWords')
export const conflictWords = (conflict: Conflict, flight: Flight, names: AirportNames): string => notBuilt('conflictWords')

// 'altitude' is corrected for the day's pressure or at or above 18,000 ft; 'pressure altitude' is not corrected (C-01).
export const altitudeWords = (position: AcceptedPosition): { text: string; label: 'altitude' | 'pressure altitude' | 'geometric altitude' | 'on the ground' | 'unknown' } => notBuilt('altitudeWords')

// The end of a landing or take-off: 'landed 30L', 'touchdown not observed · likely Rwy 30L', 'took off from 17'.
export const movementWords = (direction: Direction, event: { observed: boolean; runway?: RunwayFact }): string => notBuilt('movementWords')
export const liftoffWords = (takeoff: TakeoffState, timeZone: string): string => notBuilt('liftoffWords') // 'between 08:51:04 and 08:51:09'
export const recordedMovementWords = (movement: Movement): Words => notBuilt('recordedMovementWords') // 'Arrival'; 'Approach only', 'movement unconfirmed · 45 s gap'
export const estimateWords = (estimate: { forMs: Ms; touchdownNotObserved: boolean }): string => notBuilt('estimateWords')
export const runwaysInUseWords = (names: string[]): string => notBuilt('runwaysInUseWords') // 'Landing 30L/30R', or ''

export const unknownWords = (reason: UnknownReason): string => notBuilt('unknownWords')
export const sourceErrorWords = (error: NonNullable<SourceHealth['lastError']>): string => notBuilt('sourceErrorWords')
export const factWords = (fact: Fact<unknown>, sources: Pick<SourceHealth, 'id' | 'name'>[], now: Ms): string => notBuilt('factWords') // 'observed · adsb.fi · 12 s ago'
export const weatherWords = (weather: Resolved<WeatherReport>, now: Ms): string => notBuilt('weatherWords')
export const agoWords = (ageMs: Ms): string => notBuilt('agoWords') // '42 s ago', '12 min ago', '2.5 h ago'
export const localTimeWords = (t: Ms, timeZone: string, style: 'clock' | 'clock-seconds' | 'date'): string => notBuilt('localTimeWords')
