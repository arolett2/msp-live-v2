// The search window for recorded flights, playing one of them, and the link to it in the address: '#flight=<id>'.
import { describeMovement, directionWords, matchFlight } from '@msp-live/engine/shared'
import type { SearchableFlight } from '@msp-live/engine/shared'
import type { Clock, Direction, Movement, Ms } from '@msp-live/model'
import { clipStart } from '../replay/controller.ts'
import type { Replay } from '../replay/controller.ts'
import type { Api } from '../api.ts'
import { readLink, writeLink } from '../state/links.ts'
import type { Store } from '../state/store.ts'
import { byId, make, setText } from './elements.ts'

/** The recorded flights as last read. The search fills it; the clip bar needs them all to tell whose a message is. */
export interface RecordedFlights { movements: readonly Movement[] }

export interface FlightSearchParts {
  store: Store
  clock: Clock
  api: Pick<Api, 'historyFlights'>
  replay: Pick<Replay, 'open' | 'seek' | 'setPlaying' | 'close'>
  recorded: RecordedFlights
  waits: (() => string | undefined)[]
}

const NO_ANSWER_MS: Ms = 10_000
const SAYS = {
  reading: 'Reading flight history…',
  unavailable: 'Flight history unavailable. Check that the server is running.',
  none: 'No flights in the available recording.',
  noMatch: 'No matching flights. Try a number or clear the filters.',
  gone: 'This flight is outside the available recording. Choose another flight.',
  notPlayable: 'This section of the recording is unavailable.',
}

export function startFlightSearch({ store, clock, api, replay, recorded, waits }: FlightSearchParts): void {
  const dialog = byId<HTMLDialogElement>('flights'), query = byId<HTMLInputElement>('bookQuery'), rows = byId('bookRows'), summary = byId('bookSummary')
  const kinds = [...byId('bookKinds').querySelectorAll<HTMLButtonElement>('button[data-kind]')], { pack: { timeZone } } = store.state
  let flights: SearchableFlight[] | undefined, kind: 'all' | Direction = 'all'
  let reading = 0                      // counts the requests: only the answer to the last one is used
  let opening: Movement | undefined    // the clip on its way; the last one asked for wins

  // ---------------------------------------------------------------- the window

  const show = (says?: string): void => {
    if (!dialog.open) dialog.showModal()
    if (says) setText(summary, says)
  }
  const draw = (): void => {
    if (!flights) return               // still being read, or not to be had: that stays said
    const found = flights.flatMap((flight) => {
      const match = kind === 'all' || flight.movement.direction === kind ? matchFlight(flight, query.value) : undefined
      return match ? [drawRow(flight, match)] : []
    })
    rows.replaceChildren(...found)
    rows.scrollTop = 0
    setText(summary, flights.length === 0 ? SAYS.none : found.length === 0 ? SAYS.noMatch : `${found.length} of ${flights.length} flights · newest first`)
  }
  const choose = (wanted: typeof kind): void => {
    kind = wanted
    for (const button of kinds) button.setAttribute('aria-pressed', String(button.dataset['kind'] === kind))
    draw()
  }
  /** False: there is no list, or a newer request has taken over. */
  async function read(): Promise<boolean> {
    const mine = ++reading
    flights = undefined
    rows.replaceChildren()
    setText(summary, SAYS.reading)
    let cancel = (): void => {}
    try {
      const tooLate = new Promise<never>((_, reject) => { cancel = clock.setTimer(() => reject(new Error('no answer')), NO_ANSWER_MS) })
      const { flights: movements } = await Promise.race([api.historyFlights(), tooLate])
      if (mine !== reading) return false
      recorded.movements = movements
      flights = movements.map((movement) => describeMovement(movement, store.state.catalog, timeZone))
      draw()
      return true
    } catch {
      if (mine === reading) setText(summary, SAYS.unavailable)
      return false
    } finally { cancel() }
  }
  const browse = (): void => {
    if (opening || store.state.film) return
    store.setUi({ popover: undefined })
    show()
    query.focus()
    query.select()
    void read()
  }

  // ---------------------------------------------------------------- playing one

  async function play(flight: Movement): Promise<void> {
    opening = flight
    // Somebody asked for another clip, or went back to live, while this one was read. That is no failure.
    const overtaken = (): boolean => opening !== flight || store.state.replay?.flight?.id !== flight.id
    const isThere = (): boolean => store.shown?.flights.has(flight.aircraftId) === true
    try {
      const opened = await replay.open({ flight, at: clipStart(flight), rate: 1, playing: false })
      if (opening !== flight) return
      if (!opened) return show(SAYS.notPlayable)
      if (overtaken()) return
      if (!isThere()) {
        await replay.seek(flight.t, false)
        if (overtaken()) return
        if (!isThere()) { replay.close(); return show(SAYS.notPlayable) }
      }
      dialog.close()
      store.setUi({ selected: flight.aircraftId, following: 'close', panelSmall: false, activeView: undefined })
      replay.setPlaying(true)
    } catch {
      if (opening === flight) show(SAYS.notPlayable)
    } finally {
      if (opening === flight) opening = undefined
    }
  }

  // ---------------------------------------------------------------- the address

  const address = (id: string | undefined): void => {
    if (readLink(location.hash).flight === id) return
    history.replaceState(null, '', id === undefined ? location.pathname + location.search : writeLink({ flight: id }))
  }
  const playing = (): string | undefined => store.state.replay?.flight?.id
  async function openLink(): Promise<void> {
    const { flight: id } = readLink(location.hash)
    if (id === undefined || id === playing() || store.state.film) return
    store.setUi({ popover: undefined })
    const mine = reading + 1
    if (!await read()) {
      if (mine === reading) show()
      return
    }
    const found = flights?.find(({ movement }) => movement.id === id)
    if (found) return play(found.movement)
    address(undefined)
    show(SAYS.gone)
  }

  // ---------------------------------------------------------------- the page

  for (const button of kinds) button.onclick = () => choose(button.dataset['kind'] as typeof kind)
  byId('bookReset').onclick = () => {
    query.value = ''
    choose('all')
    query.focus()
  }
  byId('btnFlights').onclick = browse
  byId('bookClose').onclick = () => dialog.close()
  // A link that failed is gone from the address; the clip that may still play behind the window is named there again.
  dialog.addEventListener('close', () => { if (!opening) address(playing()) })
  query.addEventListener('input', draw)
  query.addEventListener('keydown', (event) => {
    const first = rows.firstElementChild
    if (event.key === 'Enter') (first as HTMLElement | null)?.click()
    else if (event.key === 'ArrowDown') (first as HTMLElement | null)?.focus()
    else if (event.key === 'Escape') dialog.close() // the browser would only empty the box
    else return
    event.preventDefault()
  })
  rows.addEventListener('keydown', (event) => {
    const row = (event.target as Element).closest('.flight-row')
    if (event.key === 'ArrowDown') (row?.nextElementSibling as HTMLElement | null)?.focus()
    else if (event.key === 'ArrowUp') ((row?.previousElementSibling ?? query) as HTMLElement).focus()
    else return
    event.preventDefault()
  })
  rows.addEventListener('click', (event) => {
    const id = (event.target as Element).closest<HTMLElement>('.flight-row')?.dataset['movement'], flight = flights?.find(({ movement }) => movement.id === id)
    if (flight && !opening) void play(flight.movement)
  })

  let named = playing()
  store.on('replay', () => {
    if (store.state.film || playing() === named) return // a camera puts the address back itself
    named = playing()
    address(named)
  })
  window.addEventListener('hashchange', () => void openLink())
  waits.push(() => (opening ? `the recorded flight ${opening.id}` : undefined))
  void openLink()
}

function drawRow({ movement, title, date, time }: SearchableFlight, match: 'match' | 'possible'): HTMLElement {
  const { id, aircraftId, direction, partial, simulated, gapMs = 0, registration, typeCode, runway, aliases, callsign } = movement
  const leaves = direction === 'departure', colour = leaves ? 'c-dep' : 'c-arr', row = make('button', 'flight-row')
  row.type = 'button'
  Object.assign(row.dataset, { movement: id, direction, match, ...(partial && { partial }), ...(simulated && { simulated }) })
  const hidden = (element: HTMLElement): HTMLElement => { element.setAttribute('aria-hidden', 'true'); return element }
  const who = make('span'), what = make('span', colour), when = make('time')
  const details = [registration ?? aircraftId.replace(/^(icao|local:[^:]*):/, '').toUpperCase(), typeCode, ...aliases.filter((name) => name !== callsign)]
  who.append(make('b', '', title), make('small', '', details.filter(Boolean).join(' · ')))
  if (match === 'possible') who.append(make('small', '', 'Possible number match'))
  const where = partial ? `Gap · ${Math.round(gapMs / 1000)} s` : runway ? `Runway ${runway}` : 'Runway unknown'
  what.append(directionWords(movement), make('small', '', `${simulated ? 'Simulated · ' : ''}${where}`))
  when.append(time, make('small', '', date))
  row.append(hidden(make('i', colour, leaves ? '↗' : '↘')), who, what, when, hidden(make('span', '', '›')))
  return row
}
