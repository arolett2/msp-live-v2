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
    const reply = await fetchJson(ctx, `https://opendata.adsb.fi/api/v3/lat/${center.lat}/lon/${center.lon}/dist/${range.feedNm}`)
    // v2 of this address named the list 'aircraft', unlike their others. No reply of v3 was at hand when this was written,
    // so both names are read.
    return readReadsb(reply, { sourceId: 'adsb-fi', list: (reply as { ac?: unknown } | null)?.ac ? 'ac' : 'aircraft' })
  },
})
