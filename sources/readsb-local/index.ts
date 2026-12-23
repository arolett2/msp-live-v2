// The owner's own receiver: the aircraft.json that readsb and tar1090 write. `url` in the settings says where it is.
import { defineSource, fetchJson, readReadsb } from '@msp-live/source-kit'

export default defineSource({
  interfaceVersion: 1, id: 'readsb-local', name: 'Own receiver', provides: ['positions'], mode: 'poll',
  limits: { minRequestGapMs: 500, maxConcurrent: 1, timeoutMs: 3000 },
  terms: { attribution: 'Own receiver', use: 'any', mayRecord: true, mayRedistribute: true },
  intervalMs: 1000, idleIntervalMs: 10_000,
  // Partial: it sees only what flies near it, so it never decides that another source's aircraft has gone.
  config: { url: { type: 'url', required: true }, partial: { type: 'boolean', default: true } },
  poll: async (ctx) => readReadsb(await fetchJson(ctx, String(ctx.config.url)), { sourceId: 'readsb-local', list: 'aircraft' }),
})
