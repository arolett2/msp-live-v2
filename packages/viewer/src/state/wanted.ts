// Tells the server which aircraft somebody looks at: that makes it look up the route, and gives the details. The aircraft
// is the camera's subject, or else the selected one. A recorded aircraft must cause no lookup.
import type { AircraftId, Clock } from '@msp-live/model'
import type { Api } from '../api.ts'
import type { Store } from './store.ts'

const AGAIN_MS = 30_000                // the server forgets it after 60 s

export function startWanted({ store, clock, api }: { store: Store; clock: Clock; api: Pick<Api, 'flight'> }): void {
  let wanted: AircraftId | undefined, cancel = (): void => {}

  async function ask(id: AircraftId): Promise<void> {
    cancel = clock.setTimer(() => void ask(id), AGAIN_MS)
    if (store.state.connection.state === 'paused') return // nobody is looking
    try {
      const detail = await api.flight(id)
      if (id === wanted) store.set({ detail })
    } catch { /* The last details stay. That the server is gone is said by the stream, and this asks again. */ }
  }
  const look = (): void => {
    const { replay, film, ui } = store.state, id = replay ? undefined : film?.subject ?? ui.selected
    if (id === wanted) return
    wanted = id
    cancel()
    store.set({ detail: undefined })
    if (id !== undefined) void ask(id)
  }
  for (const topic of ['ui', 'film', 'replay'] as const) store.on(topic, look)
  look()
}
