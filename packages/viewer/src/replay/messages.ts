// Imported messages for a recorded flight. They stay in this tab: never sent, never stored.
import type { AircraftId, Movement, Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface Message { t: Ms; aircraftId?: AircraftId; callsign?: string; source: string; kind: 'atc' | 'acars'; text: string; example?: true }

/** Throws when the text is not a list of at most 2,000 good rows. Times without a zone are refused. */
export function readMessages(json: string): Message[] { return notBuilt('readMessages') }
/** Those that belong to this flight and to no other. */
export function messagesFor(messages: readonly Message[], flight: Movement, all: readonly Movement[]): Message[] { return notBuilt('messagesFor') }
export function exampleMessages(flight: Movement): Message[] { return notBuilt('exampleMessages') }
/** Up to the playhead, newest first, at most 20. */
export function messagesUpTo(messages: readonly Message[], at: Ms): Message[] { return notBuilt('messagesUpTo') }
