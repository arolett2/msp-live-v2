// The newest good schedule, weather, bulletins and links from each source, and which of them to use now.
import { notBuilt } from '@msp-live/model'
import type { AirportInfoReply, AirportPack, Clock, Resolved, WeatherReport } from '@msp-live/model'
import type { ScheduleClaim, WeatherClaim } from '@msp-live/engine'
import type { ConfiguredSource } from './plugins.ts'
import type { ReceivedBatch, SourceStanding } from './scheduler.ts'

// Of several usable sources of a kind, the first in `priority`, then by id. Content is as old as `readAt`, else
// receivedAt. A stream's batch adds to what it sent before; a poll's replaces it.
export interface Claims {
  batch(received: ReceivedBatch): void
  setStandings(standings: SourceStanding[]): void
  schedule(): ScheduleClaim            // 'ok' while the last good copy is young enough, even if the source now fails
  weather(): WeatherClaim | undefined  // undefined when missing or over 90 min old
  weatherReply(): Resolved<WeatherReport>
  bulletins(): Pick<AirportInfoReply, 'bulletins' | 'bulletinsState'> // issued and updated under 90 min ago (js/ground-data.mjs:66-76)
  links(): AirportInfoReply['links']   // the pack's, then the sources'; unsafe addresses left out
  dataAt(sourceId: string): number | undefined
}
export const createClaims = (options: { pack: AirportPack; sources: ConfiguredSource[]; priority: Partial<Record<string, string[]>>; clock: Clock }): Claims => notBuilt('createClaims')
