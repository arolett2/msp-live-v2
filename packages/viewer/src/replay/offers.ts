// When a replay is offered, and what happens when there is nothing to play. No page here: ui/offer.ts draws it.
import type { Clock, Ms } from '@msp-live/model'
import { localTimeWords } from '@msp-live/model'
import type { Api } from '../api.ts'
import type { Offer } from '../camera/arrival.ts'
import type { Store, StoreState } from '../state/store.ts'
import { busiestHour, quietOffer } from './controller.ts'
import type { OpenReplay, QuietOffer, Replay } from './controller.ts'

const REFRESH_MS = 60_000
export const RUSH_OFFER: Offer = { id: 'simulated-rush', label: 'Simulated rush (synthetic)', note: 'An hour of made-up busy traffic, badged SIMULATED' }

/** Keeps `state.history`, from which the offers are made, at most a minute old. */
export function startHistoryIndex({ store, clock, api }: { store: Store; clock: Clock; api: Pick<Api, 'historyIndex'> }): void {
  const ask = async (): Promise<void> => {
    clock.setTimer(() => void ask(), REFRESH_MS)
    if (store.state.connection.state === 'paused') return // nobody is looking
    try { store.set({ history: await api.historyIndex() }) } catch { /* The last one stays. That the server is gone is said by the stream. */ }
  }
  void ask()
}

/** What is on offer now: nothing during a replay, or before there is live data. */
export function offerNow({ pack, live, history, replay }: StoreState, now: Ms): QuietOffer | undefined {
  if (replay || live?.positions.lastOkAt === undefined) return undefined
  const [hours = 0, minutes = 0] = localTimeWords(now, pack.timeZone, 'clock').split(':').map(Number)
  return quietOffer(history, live.counts.arriving + live.counts.departing, hours * 60 + minutes, pack.quietHours)
}
/** The button of the chip: 'Replay 10:00–11:00 (5 movements)'. */
export function chipButtonWords({ kind, button }: QuietOffer, { pack: { timeZone }, history }: Pick<StoreState, 'pack' | 'history'>): string {
  const busy = kind === 'busy-hour' && history ? busiestHour(history) : undefined
  if (!history || !busy) return button
  const [from, to] = [busy.from, busy.to].map((t) => localTimeWords(t, timeZone, 'clock'))
  return `Replay ${from}–${to} (${busy.movements} movements)${history.simulatedFrames > 0 ? ' · simulated' : ''}`
}

/** What the buttons and keys for a replay do. */
export interface ReplayActions {
  open(options?: OpenReplay): Promise<void>
  toggle(): Promise<void>              // opens, or goes back to live
  readonly opening: boolean            // asked for and not there yet: the server needs seconds to make a rush
}
export function createReplayActions({ store, replay, api, say }: {
  store: Pick<Store, 'state'>; replay: Pick<Replay, 'open' | 'close'>; api: Pick<Api, 'historyIndex'>
  say(message: string, offers: Offer[]): void
}): ReplayActions {
  let opening = false
  async function open(options?: OpenReplay): Promise<void> {
    if (opening) return                // pressed twice
    opening = true
    try {
      if (await replay.open(options)) return
      // Nothing is recorded, or something else was opened meanwhile: only the first is worth a word.
      const { frames, enabled } = await api.historyIndex()
      if (frames === 0) say(`No traffic has been recorded yet. ${enabled ? 'The server records while it runs.' : 'Recording is switched off on this server.'}`, [RUSH_OFFER])
    } catch {
      say('Flight history unavailable. Check that the server is running.', [])
    } finally { opening = false }
  }
  return {
    open,
    get opening() { return opening },
    async toggle() {
      if (store.state.replay) replay.close()
      else await open()
    },
  }
}
