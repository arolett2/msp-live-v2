// The details of the selected aircraft, and what is said aloud about it. Follow and Fly to stay in its header.
import type { AircraftId, Clock, Flight, Ms } from '@msp-live/model'
import { emergencyOf, factWords, routeWords } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import { detailLines, emergencyWords, identityWords, spokenWords } from '../state/details.ts'
import type { Detail } from '../state/details.ts'
import { hiddenBy } from '../state/filters.ts'
import { GROUPS, addressOf, nameOf } from '../state/list.ts'
import { selectAircraft } from '../state/selection.ts'
import type { Store } from '../state/store.ts'
import { byId, make, setText, setTitle } from './elements.ts'

export interface PanelParts {
  store: Store
  clock: Clock                         // for the timer: it goes on in a paused replay
  shown: { now(): Ms }                 // the shown clock, for ages
  estimate(id: AircraftId): DrawnPose['estimate']
  follow(on: boolean): void
  goTo(id: AircraftId): void           // "Fly to": also ends Follow
}

const REFRESH_MS = 250

export function startPanel({ store, clock, shown, estimate, follow, goTo }: PanelParts): void {
  const panel = byId('panel'), name = byId('pCallsign'), badge = byId('pBadge'), about = byId('pSub'), route = byId('pRoute'), list = byId('pFields')
  const followButton = byId<HTMLButtonElement>('btnFollow'), flyButton = byId<HTMLButtonElement>('btnFly'), expandButton = byId<HTMLButtonElement>('btnExpand')
  const announce = byId('announce')
  const routeText = document.createTextNode(''), routeDetail = make('small')
  route.replaceChildren(routeText, routeDetail)

  followButton.onclick = () => follow(!store.state.ui.following)
  flyButton.onclick = () => { if (store.state.ui.selected) goTo(store.state.ui.selected) }
  expandButton.onclick = () => store.setUi({ panelSmall: false })
  byId('panelClose').onclick = () => selectAircraft(store, undefined)

  const drawn = new Map<string, { term: HTMLElement; value: HTMLElement }>()
  const drawLines = (lines: Detail[]): void => {
    const wanted = new Set<string>(lines.map(({ id }) => id))
    for (const [id, { term, value }] of drawn) if (!wanted.has(id)) { term.remove(); value.remove(); drawn.delete(id) }
    let next = list.firstElementChild
    for (const { id, label, text, title, wide } of lines) {
      let line = drawn.get(id)
      if (!line) {
        drawn.set(id, line = { term: make('dt'), value: make('dd') })
        line.value.dataset['field'] = id
      }
      const { term, value } = line
      if (term === next) next = value.nextElementSibling
      else list.insertBefore(term, next), list.insertBefore(value, next)
      term.classList.toggle('w', wide === true)
      value.classList.toggle('w', wide === true)
      value.classList.toggle('lead', id === 'status')
      setText(term, label)
      setText(value, text)
      setTitle(value, title ?? '')
    }
  }

  const drawFlight = (flight: Flight): void => {
    const { pack, catalog, ui, live } = store.state, sources = live?.sources ?? [], now = shown.now()
    const { name: group, colour } = GROUPS[flight.role.value], { lat, lon } = flight.position
    setText(name, nameOf(flight))
    setTitle(name, `${nameOf(flight)} · ${group}`)
    name.style.color = `var(--${colour})`
    const why = hiddenBy(flight, ui.filters, catalog), emergency = emergencyOf(flight)
    badge.hidden = !emergency && !flight.goAround && !why
    setText(badge, emergency ? emergencyWords(emergency) : flight.goAround ? 'Go-around' : why ? 'Filtered out' : '')
    badge.classList.toggle('alarm', !!emergency)
    setTitle(badge, why ? `Shown only because it is selected: ${why === 'type' ? 'not one of the aircraft types chosen' : 'its group is switched off'} in Show` : '')
    badge.classList.toggle('filtered', !flight.goAround && !!why)
    setText(about, identityWords(flight))
    setTitle(about, `${flight.aircraftId.startsWith('icao:') ? 'ICAO address' : 'Address'} ${addressOf(flight.aircraftId)} · position ${lat.toFixed(4)}, ${lon.toFixed(4)}`)
    const { text, detail } = routeWords(flight, pack)
    const before = text && `${text} ` // the detail is on its own line, but not for a screen reader
    if (routeText.data !== before) routeText.data = before
    setText(routeDetail, detail)
    setTitle(route, flight.route.state === 'known' ? factWords(flight.route, sources, now) : '')
    const coasting = estimate(flight.aircraftId)
    drawLines(detailLines(flight, { pack, catalog, sources, now, ...(coasting && { estimate: coasting }) }))
  }

  const draw = (): void => {
    const { selected, following, panelSmall } = store.state.ui, flight = selected && store.shown?.flights.get(selected)
    panel.hidden = !flight
    document.body.classList.toggle('has-sel', !!flight)
    followButton.setAttribute('aria-pressed', String(!!flight && following !== false))
    setText(followButton, flight && following ? 'Following' : 'Follow')
    if (!flight) { delete panel.dataset['id']; return }
    panel.dataset['id'] = selected
    panel.classList.toggle('chip-mode', panelSmall)
    expandButton.hidden = !panelSmall
    flyButton.hidden = panelSmall
    drawFlight(flight)
  }

  // Said once for each change. A change of both says the aircraft, not Follow.
  let said = { selected: store.state.ui.selected, following: store.state.ui.following }
  const speak = (): void => {
    const { selected, following } = store.state.ui, before = said
    said = { selected, following }
    const flight = selected && store.shown?.flights.get(selected)
    if (selected !== before.selected) announce.textContent = flight ? `Selected ${spokenWords(flight, store.state.pack)}.` : 'Selection cleared.'
    else if (flight && following && !before.following) announce.textContent = `Following ${nameOf(flight)}.`
  }

  store.on('ui', () => { speak(); draw() })
  store.on('traffic', () => {
    const { selected } = store.state.ui
    if (selected && store.shown && !store.shown.flights.has(selected)) selectAircraft(store, undefined) // it is gone
  })
  const refresh = (): void => {
    draw()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
