// Helpers for reading provider replies. Ports server/normalize.mjs.
import { notBuilt } from '@msp-live/model'
import type { AircraftId, Batch, Ms, SourceContext } from '@msp-live/model'

export const readNumber = (value: unknown): number | undefined => notBuilt('readNumber') // numbers sent as text are accepted
export const readText = (value: unknown): string | undefined => notBuilt('readText')     // trimmed; '' is missing

// Fetches and parses JSON. A status other than 2xx throws, and so does a body that is not JSON (BadPayload).
export const fetchJson = (ctx: SourceContext, url: string): Promise<unknown> => notBuilt('fetchJson')

// 'A38237' gives 'icao:a38237'. An id that is not ICAO's ('~' in front) gives 'local:<sourceId>:<id>'.
export const aircraftIdFrom = (hex: unknown, sourceId: string): AircraftId | undefined => notBuilt('aircraftIdFrom')

// The reply format shared by readsb, tar1090, adsb.fi and adsb.lol. `now` may be in seconds or milliseconds. A row's
// time is now - seen_pos. alt_baro 'ground' is on the ground, a number is in the air, neither is 'unknown'.
// Type words: adsb_icao -> 'adsb', adsr_icao -> 'adsr', mode_s -> 'mode-s', mlat -> 'mlat', tisb_* -> 'tisb', else 'other'.
// A row with neither lat nor lon is an aircraft heard but not placed: left out, not counted as rejected.
// Throws BadPayload when the list is missing.
export const readReadsb = (reply: unknown, options: { sourceId: string; list: 'ac' | 'aircraft' }): Batch => notBuilt('readReadsb')

// Local date and time in an IANA zone to a UTC time; the nearest to `near` when the year is missing.
export const zonedTime = (parts: { year?: number; month: number; day: number; hour: number; minute: number }, timeZone: string, near: Ms): Ms | undefined => notBuilt('zonedTime')
