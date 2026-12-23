// Aircraft around the airport from adsb.fi. Ports server/feeds.mjs.
import { defineSource, fetchJson, readReadsb } from '@msp-live/source-kit'

export default defineSource({
  interfaceVersion: 1, id: 'adsb-fi', name: 'adsb.fi', provides: ['positions'], mode: 'poll',
  // They allow one request a second from one address, and requests they refuse count too.
  limits: { minRequestGapMs: 1000, maxConcurrent: 1, timeoutMs: 3000 },
  terms: { attribution: 'adsb.fi', attributionUrl: 'https://adsb.fi/', use: 'personal', mayRecord: true, mayRedistribute: false },
  intervalMs: 2000, idleIntervalMs: 10_000,
  poll: async (ctx) => {
    const { center, range } = ctx.pack
    return readReadsb(await fetchJson(ctx, `https://opendata.adsb.fi/api/v2/lat/${center.lat}/lon/${center.lon}/dist/${range.feedNm}`), { sourceId: 'adsb-fi', list: 'aircraft' })
  },
})
