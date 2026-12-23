// What survives a restart, besides history.
import { ENGINE_VERSION } from '@msp-live/engine'
import type { AirportPack, EngineCheckpoint, Ms } from '@msp-live/model'
import type { Track } from './merge.ts'
import { writeSafely } from './storage.ts'
import type { Storage } from './storage.ts'

export const SAVED_STATE_MAX_AGE_MS = 10 * 60_000
const FILE = 'engine-state.json'

// The tracks are saved too, so that identity (C-08), and with it the vehicle role, does not flicker after a restart.
// They are not shown until a source reports the aircraft again.
export interface SavedState { version: 1; at: Ms; engine: EngineCheckpoint; tracks: Track[] }

export const saveState = (storage: Storage, state: SavedState): void => writeSafely(storage, FILE, new TextEncoder().encode(JSON.stringify(state)))

// Undefined when missing, unreadable, 10 min old or older, or from another engine version or pack. Also when it is from
// the future: the clock was set back, and every new report would look older than the saved ones.
export const loadState = (storage: Storage, pack: AirportPack, now: Ms): SavedState | undefined => {
  let state: Partial<SavedState> | null
  try {
    const bytes = storage.read(FILE)
    if (!bytes) return undefined
    state = JSON.parse(new TextDecoder().decode(bytes)) as typeof state
  } catch { return undefined }         // the recorded frames are used instead
  if (state?.version !== 1 || typeof state.at !== 'number' || !Array.isArray(state.tracks)) return undefined
  if (state.at > now || now - state.at >= SAVED_STATE_MAX_AGE_MS) return undefined
  if (state.engine?.engineVersion !== ENGINE_VERSION || state.engine.packId !== pack.id) return undefined
  return state as SavedState
}
