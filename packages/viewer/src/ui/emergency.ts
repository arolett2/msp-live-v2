// Says aloud, once, who sends a code that calls for help. The list, the label and the details show it.
import type { Clock } from '@msp-live/model'
import { emergencyOf } from '@msp-live/model'
import { emergencyWords } from '../state/details.ts'
import { nameOf } from '../state/list.ts'
import type { Store } from '../state/store.ts'
import { byId } from './elements.ts'

const REFRESH_MS = 1000

export function startEmergency({ store, clock }: { store: Store; clock: Clock }): void {
  const said = new Set<string>()       // for as long as the page is open: a replay in between makes nothing news again
  const refresh = (): void => {
    const { replay, film } = store.state
    const news = replay && film ? [] : [...store.shown?.flights.values() ?? []].filter((flight) => { // a film's replay is a picture from the past, not news
      const key = `${replay ? 'replay' : 'live'} ${flight.aircraftId} ${flight.squawk?.asOf}`
      return emergencyOf(flight) && !said.has(key) && said.add(key)
    })
    if (news.length) byId('announce').textContent = `${replay ? 'In the replay, ' : ''}${news.map((flight) => `${nameOf(flight)} sends ${emergencyWords(emergencyOf(flight)!)}`).join('. ')}.`
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
