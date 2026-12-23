// The test every plugin must pass (SRC-1), for authors to run on their own plugin with their own saved replies.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, ConfigValues, Source } from '@msp-live/model'

export interface SavedReply {
  status?: number; headers?: Record<string, string>; body: string | Uint8Array
  afterMs?: number                     // on the simulated clock checkSource runs on; default 0
  never?: true                         // no answer until the signal aborts
}
export interface ConformanceCase {
  name: string
  replies: (url: string, nth: number) => SavedReply // nth: 1 for the first request of the case
  expect:
    | { rows: number; rejected: number }            // positions, schedule rows, bulletins, links and weather together
    | { found: boolean }                            // lookup
    | { fails: 'http-error' | 'rate-limited' | 'bad-payload' | 'plugin-error' | 'timeout' | 'network' }
}
export interface ConformanceResult { name: string; ok: boolean; message: string }

// Runs the plugin against each case, then checks the rules that hold for all: a valid declaration; good rows survive
// bad ones; an aborted signal ends the call; the same `config` object gives independent state for each app.
export const checkSource = (source: Source, options: { pack: AirportPack; config?: ConfigValues; now: number; cases: ConformanceCase[] }): Promise<ConformanceResult[]> => notBuilt('checkSource')
