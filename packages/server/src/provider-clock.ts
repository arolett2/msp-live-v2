// The age of a report when the provider's clock may be wrong (SPEC section 7, Clocks). One for each source.
import type { Ms } from '@msp-live/model'

export interface ProviderClock {
  reply(receivedAt: Ms, providerNow?: Ms): void // once for each batch, before its reports
  observedAt(reportTime: Ms): Ms       // on our clock, never in the future; belongs to the last reply()
  suspect(): boolean
}

// The offset is receivedAt - providerNow. One reply from ahead of us proves a fast clock. A late one may only be a slow
// network, so a slow clock needs most of the last 20.
const FASTEST_MS = -2_000, SLOWEST_MS = 5_000, REPLIES = 20

export const createProviderClock = (): ProviderClock => {
  let receivedAt = 0, providerNow: Ms | undefined
  const offsets: Ms[] = []             // of the last 20 replies that gave a time
  let normalInARow = 0, suspect = false

  const isSlow = (): boolean => {
    if (offsets.length < REPLIES) return false
    const sorted = offsets.toSorted((a, b) => a - b)
    return (sorted[REPLIES / 2 - 1]! + sorted[REPLIES / 2]!) / 2 > SLOWEST_MS
  }

  return {
    reply(at, now) {
      receivedAt = at; providerNow = now
      const offset = now === undefined ? 0 : at - now
      if (now !== undefined) {
        offsets.push(offset)
        if (offsets.length > REPLIES) offsets.shift()
      }
      normalInARow = offset >= FASTEST_MS && offset <= SLOWEST_MS ? normalInARow + 1 : 0
      if (offset < FASTEST_MS || isSlow()) suspect = true
      else if (normalInARow >= REPLIES) suspect = false
    },
    observedAt(reportTime) {
      // Without the provider's time, a report from the future is the only sign of a wrong clock.
      if (providerNow === undefined && reportTime > receivedAt) { suspect = true; normalInARow = 0 }
      const byOurs = receivedAt - reportTime, byTheirs = providerNow === undefined ? byOurs : providerNow - reportTime
      return receivedAt - Math.max(0, byOurs, byTheirs)
    },
    suspect: () => suspect,
  }
}
