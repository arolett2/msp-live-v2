// The weather report and the links: asked for at the start, and again while somebody looks.
import type { Clock } from '@msp-live/model'
import type { Api } from '../api.ts'
import type { Store } from './store.ts'

const AGAIN_MS = 5_000, EVERY_MS = 60_000

export function startInfo({ store, clock, api }: { store: Store; clock: Clock; api: Pick<Api, 'info'> }): void {
  async function ask(): Promise<void> {
    const before = store.state.info, isPaused = store.state.connection.state === 'paused' // then nobody is looking; whoever comes back waits no longer than AGAIN_MS
    const info = isPaused ? undefined : await api.info().catch((error: unknown) => {
      // Once there is one, it stays, and the stream says that the server is gone.
      if (!before) console.error('Cannot read weather and links. Trying again.', error)
    })
    // A server that has just started has not read the weather yet. The report from before it stays until then.
    const isEarly = info?.weather.state === 'unknown' && info.weather.reason === 'pending'
    clock.setTimer(() => void ask(), isPaused || isEarly || !(info ?? before) ? AGAIN_MS : EVERY_MS)
    if (info) store.set({ info: isEarly && before ? { ...info, weather: before.weather } : info })
  }
  void ask()
}
