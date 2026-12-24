// Aircraft around the airport from adsb.lol, as a standby: it refuses polls at this rate now and then, with a
// Retry-After that ends at the next full minute. Ports server/feeds.mjs.
// It publishes a limit of 500 requests a day without a key: about 17 minutes of standing in at one poll every 2 s.
import { defineSource, fetchJson, readReadsb } from '@msp-live/source-kit'

export default defineSource({
  interfaceVersion: 1, id: 'adsb-lol', name: 'adsb.lol', provides: ['positions'], mode: 'poll',
  limits: { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 3000, perDay: 500 },
  terms: { attribution: 'adsb.lol (ODbL)', attributionUrl: 'https://www.adsb.lol/', use: 'any', mayRecord: true, mayRedistribute: true },
  intervalMs: 2000, idleIntervalMs: 10_000,
  config: { standby: { type: 'boolean', default: true } },
  poll: async (ctx) => {
    const { center, range } = ctx.pack
    return readReadsb(await fetchJson(ctx, `https://api.adsb.lol/v2/point/${center.lat}/${center.lon}/${range.feedNm}`), { sourceId: 'adsb-lol', list: 'ac' })
  },
})
