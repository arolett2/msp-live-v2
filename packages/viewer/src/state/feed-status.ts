// The words for how fresh the data is. A lost server, failing sources and quiet skies are three different things.
import type { Ms } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'
import type { StoreState } from './store.ts'

/** The source named in the line: every positions source that gave a good answer in the last 20 s, in the server's
 * order, joined with ' + '. */
export interface FeedStatus {
  level: 'connecting' | 'live' | 'delayed' | 'old' | 'replay'
  text: string
  tooltip: string
  banner?: { kind: 'sources-failing' | 'server-lost' | 'bad-rows'; text: string; tooltip: string }
  /** True when positions are held: slower fade, page marked stale. */
  failing: boolean
}
export function feedStatus(state: StoreState, now: Ms): FeedStatus { return notBuilt('feedStatus') }

/** True once, for the first picture with good positions after more than 10 s without: sources failing, or the server
 * lost. That is MotionFrame.easeFast. After a hidden tab the jump comes first, and this is false. */
export interface RecoveryWatch { next(state: StoreState, now: Ms, jump: boolean): boolean }
export function createRecoveryWatch(): RecoveryWatch { return notBuilt('createRecoveryWatch') }
