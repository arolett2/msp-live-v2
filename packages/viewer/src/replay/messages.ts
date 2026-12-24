// Imported messages for a recorded flight. They stay in this tab: never sent, never stored.
import { clipBounds } from '@msp-live/engine/shared'
import type { AircraftId, Movement, Ms } from '@msp-live/model'

export interface Message { t: Ms; aircraftId?: AircraftId; callsign?: string; source: string; kind: 'atc' | 'acars'; text: string; example?: true }

const MOST_ROWS = 2000, MOST_SHOWN = 20

/** Throws when the text is not a list of at most 2,000 good rows. Times without a zone are refused. */
export function readMessages(json: string): Message[] {
  const rows: unknown = JSON.parse(json)
  if (!Array.isArray(rows) || rows.length > MOST_ROWS) throw new Error(`Expected a list of at most ${MOST_ROWS} messages`)
  const messages = new Map(rows.map(readRow).map((message) => [JSON.stringify(message), message])) // an exact repeat counts once
  return [...messages.values()].sort((a, b) => a.t - b.t)
}
// Who it is about has to be said by the row itself: it is never guessed from the text.
function readRow(row: unknown): Message {
  const { time, kind, ...rest } = (row ?? {}) as Record<string, unknown>
  const read = (name: string, most: number): string => { const value = rest[name]; return typeof value === 'string' ? value.trim().slice(0, most) : '' }
  const source = read('source', 70), text = read('text', 500), hex = read('hex', 12).toLowerCase(), callsign = read('callsign', 12).toUpperCase()
  const t = typeof time === 'string' && /(Z|[+-]\d\d:\d\d)$/i.test(time) ? Date.parse(time) : NaN
  if (!Number.isFinite(t) || (kind !== 'atc' && kind !== 'acars') || !source || !text || !(hex || callsign)) throw new Error('A message is not complete')
  return { t, ...(hex ? { aircraftId: `icao:${hex}` as const } : {}), ...(callsign ? { callsign } : {}), source, kind, text }
}

/** Those that belong to this flight and to no other. */
export function messagesFor(messages: readonly Message[], flight: Movement, all: readonly Movement[]): Message[] {
  const fits = ({ t, aircraftId, callsign }: Message, movement: Movement): boolean => {
    const { from, to } = clipBounds(movement)
    return !movement.simulated && t >= from && t <= to && (!aircraftId || aircraftId === movement.aircraftId) && (!callsign || movement.aliases.includes(callsign))
  }
  return messages.filter((message) => fits(message, flight) && !all.some((other) => other.id !== flight.id && fits(message, other)))
}
/** Made up, to show what messages look like without having any. */
export function exampleMessages(flight: Movement): Message[] {
  const { from, to } = clipBounds(flight), leaves = flight.direction === 'departure'
  const lines: Pick<Message, 't' | 'kind' | 'text'>[] = [
    { t: from, kind: 'acars', text: leaves ? 'Departure update received.' : 'Gate assignment pending.' },
    { t: Math.max(from, flight.t - (leaves ? 30_000 : 80_000)), kind: 'atc', text: leaves ? 'Tower · Wind check received.' : 'Approach · Airport in sight.' },
    { t: Math.min(to, flight.t + 10_000), kind: 'acars', text: leaves ? 'Flight progress report sent.' : 'Arrival report received.' },
  ]
  return lines.map((line) => ({ ...line, source: 'Illustrative text', example: true }))
}
/** Up to the playhead, newest first, at most 20. They must be in order of time, as readMessages gives them. */
export function messagesUpTo(messages: readonly Message[], at: Ms): Message[] {
  return messages.filter(({ t }) => t <= at).slice(-MOST_SHOWN).reverse()
}
