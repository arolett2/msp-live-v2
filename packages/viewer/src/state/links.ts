// The part of the address after '#'. It comes from anyone, so it is only ever compared, never inserted as HTML.
import type { AircraftId, Flight } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface PageLink { view?: string; select?: string; follow?: boolean; flight?: string }

export function readLink(hash: string): PageLink { return notBuilt('readLink') }
/** With the leading '#', or '' for nothing to say. */
export function writeLink(link: PageLink): string { return notBuilt('writeLink') }
/** By callsign, registration or id. Ignores case, spaces and dashes. */
export function findLinked(flights: Iterable<Flight>, select: string): AircraftId | undefined { return notBuilt('findLinked') }
