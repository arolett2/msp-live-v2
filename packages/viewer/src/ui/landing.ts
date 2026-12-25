// "Next to land" in the rail: who is lined up with which runway, and about how long each still needs. A press selects it.
// Its heading says how soon the first one lands, also while the list is closed.
import type { AircraftId, Clock, Ms } from '@msp-live/model'
import { isWaiting } from '../state/feed-status.ts'
import { isShown } from '../state/filters.ts'
import { minutesWords, nextToLand } from '../state/landing.ts'
import { selectAircraft } from '../state/selection.ts'
import type { Store } from '../state/store.ts'
import { byId, make, setText, setTitle } from './elements.ts'
import { roving } from './roving.ts'

const REFRESH_MS = 1000

export function startLanding({ store, clock, shown, goTo }: { store: Store; clock: Clock; shown: { now(): Ms }; goTo(id: AircraftId): void }): void {
  const box = byId('landingRows'), note = byId('landingNote'), soonest = byId('landingSoonest'), heading = soonest.closest('button')!, rows = new Map<AircraftId, HTMLButtonElement>()
  const makeRow = (id: AircraftId): HTMLButtonElement => {
    const row = make('button')
    row.type = 'button'
    row.dataset['id'] = id
    row.append(make('span'), make('span'), make('span'))
    row.onclick = () => { selectAircraft(store, id); goTo(id) }
    rows.set(id, row)
    return row
  }

  const draw = (): void => {
    const { state, shown: traffic } = store, { pack, catalog, ui } = state, all = [...traffic?.flights.values() ?? []]
    const queues = nextToLand(all.filter((flight) => isShown(flight, ui.filters, catalog, ui.selected)), pack, shown.now())
    const wanted = queues.flatMap(({ runway, next }) => next.map(({ aircraftId, name, inMs, distanceNm }, i) => {
      const row = rows.get(aircraftId) ?? makeRow(aircraftId), [end, who, when] = row.children, { text, spoken } = minutesWords(inMs)
      row.dataset['runway'] = runway
      row.classList.toggle('first', i === 0)
      setText(end!, runway)
      setText(who!, name)
      setText(when!, text)
      row.ariaLabel = `${name}, runway ${runway}, ${spoken}`
      row.ariaPressed = String(aircraftId === ui.selected)
      setTitle(row, `Lined up with runway ${runway}, ${distanceNm.toFixed(1)} nm out. The time is an estimate from its distance and speed`)
      return row
    }))
    const focused = document.activeElement as HTMLButtonElement, focusedAt = [...box.children].indexOf(focused)
    for (const [id, row] of rows) if (!wanted.includes(row)) { row.remove(); rows.delete(id) }
    // In place, so that a press on a row is not lost.
    for (const [i, row] of wanted.entries()) if (box.children[i] !== row) box.insertBefore(row, box.children[i] ?? null)
    // A row that moves loses the focus. When it is gone, the one now in its place gets it.
    if (focusedAt >= 0) (wanted.includes(focused) ? focused : wanted[Math.min(focusedAt, wanted.length - 1)] ?? heading).focus({ preventScroll: true })

    const first = queues.length ? minutesWords(Math.min(...queues.map(({ next }) => next[0]!.inMs))) : undefined
    setText(soonest, first?.text ?? '')
    heading.ariaLabel = `Next to land${first ? `, the first in ${first.spoken}` : ''}`
    note.hidden = wanted.length > 0
    if (!wanted.length) setText(note, !traffic || isWaiting(state, clock.now()) ? 'Waiting for data…'
      : nextToLand(all, pack, shown.now()).length ? 'Filtered out in Show.' : 'No recent report from anyone lined up with a runway.')
  }

  const refresh = (): void => {
    draw()
    clock.setTimer(refresh, REFRESH_MS)
  }
  roving(box)
  store.on('ui', draw)
  store.on('replay', draw)
  refresh()
}
