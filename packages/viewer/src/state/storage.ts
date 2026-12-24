// What this browser remembers. Blocked or full storage behaves like an empty one.
import type { LightingMode } from './store.ts'

/** Keys: 'viewer.view', 'viewer.lighting', 'viewer.welcomed'. Nothing else is ever stored. */
export interface Remembered { view?: string; lighting?: LightingMode; welcomed?: boolean }
export interface Memory {
  read(): Remembered
  write(change: Remembered): void      // never throws; a view named Close-up is not written
}

const CLOSE_UP = 'Close-up'            // it needs an aircraft that will not be there next time
const isLighting = (text: string | null): text is LightingMode => text === 'auto' || text === 'day' || text === 'night'

/** `storage` is a function because in a browser that blocks it, reading `localStorage` itself throws. */
export function createMemory(storage: () => Storage): Memory {
  const get = (key: string): string | null => { try { return storage().getItem(key) } catch { return null } }
  const put = (key: string, value: string): void => { try { storage().setItem(key, value) } catch { /* not remembered, and nothing else is lost */ } }
  return {
    read() {
      const view = get('viewer.view'), lighting = get('viewer.lighting')
      return { ...(view && view !== CLOSE_UP ? { view } : {}), ...(isLighting(lighting) ? { lighting } : {}), ...(get('viewer.welcomed') === '1' ? { welcomed: true } : {}) }
    },
    write({ view, lighting, welcomed }) {
      if (view && view !== CLOSE_UP) put('viewer.view', view)
      if (lighting) put('viewer.lighting', lighting)
      if (welcomed) put('viewer.welcomed', '1')
    },
  }
}
