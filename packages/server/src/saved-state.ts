// What survives a restart, besides history.
import { notBuilt } from '@msp-live/model'
import type { AirportPack, EngineCheckpoint, Ms } from '@msp-live/model'
import type { Track } from './merge.ts'
import type { Storage } from './storage.ts'

export const SAVED_STATE_MAX_AGE_MS = 10 * 60_000

// The tracks are saved too, so that identity (C-08), and with it the vehicle role, does not flicker after a restart.
// They are not shown until a source reports the aircraft again.
export interface SavedState { version: 1; at: Ms; engine: EngineCheckpoint; tracks: Track[] }

export const saveState = (storage: Storage, state: SavedState): void => notBuilt('saveState')
// Undefined when missing, unreadable, 10 min old or older, or from another engine version or pack.
export const loadState = (storage: Storage, pack: AirportPack, now: Ms): SavedState | undefined => notBuilt('loadState')
