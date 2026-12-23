// The words for how fresh the data is. A lost server, failing sources and quiet skies are three different things.
import type { Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'
import type { StoreState } from './store.ts'

export interface FeedStatus {
  level: 'connecting' | 'live' | 'delayed' | 'old' | 'replay'
  text: string
  tooltip: string
  banner?: { kind: 'sources-failing' | 'server-lost' | 'bad-rows'; text: string; tooltip: string }
  /** True when positions are held: slower fade, page marked stale. */
  failing: boolean
}
export function feedStatus(state: StoreState, now: Ms): FeedStatus { return notBuilt('feedStatus') }
