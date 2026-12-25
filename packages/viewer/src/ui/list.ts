// The aircraft list with its search, its order and what it says when empty. A row belongs to one aircraft and is changed
// in place, so focus and scroll position survive a refresh. Arrow keys move between rows; Enter or Space chooses.
import { NO_TYPES, feetWords } from '@msp-live/engine/shared'
import type { AircraftId, Clock, Ms } from '@msp-live/model'
import { altitudeWords, emergencyOf } from '@msp-live/model'
import { emergencyWords } from '../state/details.ts'
import { isWaiting } from '../state/feed-status.ts'
import { minutesWords } from '../state/landing.ts'
import { GROUPS, isBySize, listMessage, listRows, nameOf, sizeOf } from '../state/list.ts'
import type { ListAction, ListMessage, ListRow } from '../state/list.ts'
import { selectAircraft } from '../state/selection.ts'
import type { Store, UiState } from '../state/store.ts'
import { byId, make, setText, setTitle } from './elements.ts'

export interface ListParts {
  store: Store
  clock: Clock                         // for the timer: it goes on in a paused replay
  shown: { now(): Ms }                 // the shown clock, for ages
  goTo(id: AircraftId): void           // "Fly to": also ends Follow
  /** What the quiet chip offers. The list offers the same when nothing is in range. */
  quietOffer?(): { label: string; run(): void } | undefined
}

const REFRESH_MS = 2000
const PAGE = 8                         // rows that Page Up and Page Down move by

interface DrawnRow { button: HTMLButtonElement; name: HTMLElement; mark: HTMLElement; type: HTMLElement; height: HTMLElement }

export function startList({ store, clock, shown, goTo, quietOffer }: ListParts): void {
  const box = byId('acList'), search = byId<HTMLInputElement>('search'), message = byId('listMsg'), sizeOptions = byId('sizeOptions'), groundOnly = byId<HTMLInputElement>('groundOnly')
  const sortButtons = [...document.querySelectorAll<HTMLButtonElement>('.list-sort button[data-sort]')]
  const rows = new Map<AircraftId, DrawnRow>()
  let order: AircraftId[] = []

  const makeRow = (id: AircraftId): DrawnRow => {
    const button = make('button', 'row'), first = make('span', 'n'), name = make('span'), mark = make('span', 'hid', '(filtered out)'), type = make('span', 't'), height = make('span', 'h')
    button.type = 'button'
    button.id = `row-${id}`
    button.dataset['id'] = id
    button.setAttribute('role', 'option')
    first.append(name)
    button.append(first, type, height)
    const row = { button, name, mark, type, height }
    rows.set(id, row)
    return row
  }

  const drawRow = ({ aircraftId, flight, hiddenBy, stale, landing }: ListRow, { sort, selected }: UiState): HTMLButtonElement => {
    const { button, name, mark, type, height } = rows.get(aircraftId) ?? makeRow(aircraftId)
    const called = nameOf(flight), { symbol, colour, name: group } = GROUPS[flight.role.value], code = flight.typeCode?.value ?? '', altitude = altitudeWords(flight.position).text
    const emergency = emergencyOf(flight)
    setText(name, `${emergency ? '⚠' : symbol} ${called}${flight.goAround ? ' ↺' : ''}`)
    name.className = `c-${emergency ? 'sos' : colour}`
    if (!hiddenBy) name.nextSibling?.remove(), mark.remove()
    else if (!mark.isConnected) name.after(' ', mark)
    if (hiddenBy) setTitle(mark, `${hiddenBy === 'type' ? 'Not one of the aircraft types selected in Show' : 'Its group is switched off in Show'}; listed only because it is selected`)
    setText(type, landing?.runway ?? emergency?.code ?? code)
    type.classList.toggle('c-sos', !!emergency && !landing)

    const sized = isBySize(sort), size = sized ? sizeOf(flight, store.state.catalog) : undefined, old = sized && stale
    const length = size && feetWords(size.lengthM)
    const minutes = landing && minutesWords(landing.inMs), lands = minutes ? `, runway ${landing.runway}, ${minutes.spoken}` : ''
    setText(height, minutes ? minutes.text : !sized ? altitude : old ? 'Stale' : length ?? '—')
    const description = !sized ? lands : old ? ', stale position' : length ? `, length ${length}` : ', length unavailable'
    const calls = emergency ? `, ${emergencyWords(emergency)}` : ''
    setTitle(button, sized || landing || emergency ? `${called}${calls}${description}, ${altitude}${landing ? '. The time is an estimate from its distance and speed' : ''}` : '')
    button.setAttribute('aria-label', `${called}${code && `, ${code}`}${calls}, ${altitude}${description}${hiddenBy ? `, filtered out by the ${hiddenBy === 'type' ? 'aircraft-type' : 'group'} filter` : ''}`)
    button.setAttribute('aria-description', group) // the page says it by a symbol and a colour
    button.setAttribute('aria-selected', String(aircraftId === selected))
    button.classList.toggle('old', old)
    button.classList.toggle('filtered', !!hiddenBy)
    button.dataset['role'] = flight.role.value
    if (hiddenBy) button.dataset['hiddenBy'] = hiddenBy
    else delete button.dataset['hiddenBy']
    if (stale) button.dataset['stale'] = 'true'
    else delete button.dataset['stale']
    return button
  }

  const rowWithFocus = (): AircraftId | undefined => {
    const id = document.activeElement?.closest<HTMLElement>('#acList .row')?.dataset['id'] as AircraftId | undefined
    return id && rows.has(id) ? id : undefined
  }
  const setStop = (stop: AircraftId | undefined): void => { // the one row that Tab reaches
    for (const [id, { button }] of rows) button.tabIndex = id === stop ? 0 : -1
    if (stop) box.setAttribute('aria-activedescendant', `row-${stop}`)
    else box.removeAttribute('aria-activedescendant')
  }

  const drawRows = (listed: readonly ListRow[], ui: UiState): void => {
    const focused = rowWithFocus(), focusedAt = focused ? order.indexOf(focused) : -1
    order = listed.map(({ aircraftId }) => aircraftId)
    const kept = new Set(order)
    for (const [id, { button }] of rows) if (!kept.has(id)) { button.remove(); rows.delete(id) }
    let next = box.firstElementChild
    for (const row of listed) {
      const button = drawRow(row, ui)
      if (button === next) next = next.nextElementSibling
      else box.insertBefore(button, next)
    }
    // Moving a row in the page takes its focus away. When the row itself is gone, the one now in its place gets it.
    const focus = focused && (kept.has(focused) ? focused : order[Math.min(focusedAt, order.length - 1)])
    setStop(ui.selected && kept.has(ui.selected) ? ui.selected : focus ?? order[0])
    const button = focus && rows.get(focus)?.button
    if (button && document.activeElement !== button) button.focus({ preventScroll: true })
  }

  const showAll = (): void => {
    const { filters } = store.state.ui
    store.setUi({ filters: { ...filters, groups: { ...filters.groups, arriving: true, departing: true, ground: true, passing: true } } })
  }
  const actions: Record<ListAction, () => void> = {
    'clear-search': () => { store.setUi({ search: '' }); search.focus() },
    'show-all': showAll,
    'clear-types': () => store.setUi({ filters: { ...store.state.ui.filters, types: NO_TYPES } }),
    'include-all': () => store.setUi({ groundOnly: false }),
    'quiet-offer': () => quietOffer?.()?.run(),
  }
  let messageShown = ''
  const drawMessage = (says: ListMessage | undefined): void => {
    message.hidden = !says
    const { text = '', action } = says ?? {}, key = JSON.stringify([text, action])
    if (key === messageShown) return // so that a press of its button is not lost to a refresh
    messageShown = key
    message.replaceChildren(make('span', '', text))
    if (!action) return
    const button = make('button', '', action.label)
    button.type = 'button'
    button.dataset['action'] = action.id
    button.onclick = actions[action.id]
    message.append(' – ', button)
  }

  const draw = (): void => {
    const { state } = store, { ui, pack, catalog } = state, traffic = store.shown
    if (search.value !== ui.search) search.value = ui.search
    for (const button of sortButtons) button.setAttribute('aria-pressed', String(button.dataset['sort'] === ui.sort))
    sizeOptions.hidden = !isBySize(ui.sort)
    groundOnly.checked = ui.groundOnly
    box.setAttribute('aria-label', ui.sort === 'group' ? 'Aircraft, nearest first within each group' : ui.sort === 'landing' ? 'Next to land, soonest first' : `Aircraft by length, ${ui.sort} first${ui.groundOnly ? `, ${pack.shortName} ground only` : ''}`)

    const listed = traffic ? listRows(traffic, ui, pack, catalog, shown.now()) : []
    const offer = quietOffer?.()
    drawMessage(listMessage(listed, traffic, ui, { pack, catalog, waiting: isWaiting(state, clock.now()), ...(offer && { quietOffer: offer.label }) }))
    drawRows(listed, ui)
  }

  const focusRow = (index: number): void => {
    const id = order[Math.max(0, Math.min(order.length - 1, index))], button = id && rows.get(id)?.button
    if (!button) return
    setStop(id)
    button.focus()
    button.scrollIntoView({ block: 'nearest' })
  }
  box.addEventListener('keydown', (event) => {
    const focused = rowWithFocus()
    if (!focused || event.metaKey || event.ctrlKey || event.altKey) return
    const at = order.indexOf(focused)
    const to = ({ ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + PAGE, PageUp: at - PAGE, Home: 0, End: order.length - 1 } as Record<string, number>)[event.key]
    if (to === undefined) return
    focusRow(to)
    event.preventDefault()
  })
  box.addEventListener('click', (event) => {
    const id = (event.target as Element).closest<HTMLElement>('.row')?.dataset['id'] as AircraftId | undefined
    if (!id) return
    selectAircraft(store, id)
    goTo(id)
  })
  search.addEventListener('input', () => store.setUi({ search: search.value }))
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown') return
    focusRow(0)
    event.preventDefault()
  })
  for (const button of sortButtons) button.onclick = () => store.setUi({ sort: button.dataset['sort'] as UiState['sort'] })
  groundOnly.onchange = () => store.setUi({ groundOnly: groundOnly.checked })

  // Drawn at once after a change that the list depends on; pointing at the map is not one.
  const relevant = ({ selected, filters, search, sort, groundOnly }: UiState): unknown[] => [selected, filters, search, sort, groundOnly]
  let last = store.state.ui, kind = store.shown?.kind
  store.on('ui', () => {
    const { ui } = store.state, before = last
    last = ui
    if (relevant(ui).every((value, i) => value === relevant(before)[i])) return
    draw()
    if (ui.sort !== before.sort || ui.groundOnly !== before.groundOnly) box.scrollTop = 0
  })
  // The first traffic, and a replay that opens or closes, do not wait for the refresh.
  store.on('traffic', () => {
    if (store.shown?.kind === kind) return
    kind = store.shown?.kind
    draw()
  })
  const refresh = (): void => {
    draw()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
