// What this browser remembers. Blocked or full storage behaves like an empty one.
import type { LightingMode } from './store.ts'
import { notBuilt } from '@msp-live/model'

/** Keys: 'viewer.view', 'viewer.lighting', 'viewer.welcomed'. Nothing else is ever stored. */
export interface Remembered { view?: string; lighting?: LightingMode; welcomed?: boolean }
export interface Memory {
  read(): Remembered
  write(change: Remembered): void      // never throws; a view named Close-up is not written
}
export function createMemory(storage: () => Storage): Memory { return notBuilt('createMemory') }
