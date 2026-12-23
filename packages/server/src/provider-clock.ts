// The age of a report when the provider's clock may be wrong (SPEC section 7, Clocks). One for each source.
import { notBuilt } from '@msp-live/model'
import type { Ms } from '@msp-live/model'

export interface ProviderClock {
  reply(receivedAt: Ms, providerNow?: Ms): void // once for each batch, before its reports
  observedAt(reportTime: Ms): Ms       // on our clock, never in the future; belongs to the last reply()
  suspect(): boolean
}
export const createProviderClock = (): ProviderClock => notBuilt('createProviderClock')
