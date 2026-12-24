// The keys, in one table that Help also shows. What a key does is what the button for it does.
import type { AircraftId } from '@msp-live/model'
import { selectAircraft } from '../state/selection.ts'
import type { LightingMode, Store } from '../state/store.ts'
import { byId } from './elements.ts'

/** What buttons and keys can do. A missing one does nothing yet. */
export interface PageActions {
  openView(name: string): void
  follow(on: boolean): void            // the selected aircraft
  goTo(id: AircraftId): void           // "Fly to": also ends Follow
  tour?(): void                        // each starts, or ends when it runs or waits
  arrival?(): void
  takeoff?(): void
  replay?(): void                      // opens, or goes back to live
  flightSearch?(): void
}

export const SHORTCUTS: { group: string; keys: { label: string; does: string }[] }[] = [
  { group: 'General', keys: [
    { label: '?', does: 'Show or hide this help' }, { label: '/', does: 'Find an aircraft' }, { label: 'U', does: 'Hide or restore the controls and map labels' },
    { label: 'Esc', does: 'Close what is open, then stop following, then clear the selection' },
  ] },
  { group: 'Aircraft', keys: [{ label: 'F', does: 'Follow the selected aircraft (again to stop)' }, { label: '[ ]', does: 'Previous / next aircraft in the list' }] },
  { group: 'Views', keys: [{ label: '1 … 9', does: 'Camera views, in the order of the Views buttons' }] },
  { group: 'Demos', keys: [
    { label: 'T', does: 'Two-minute tour (any key or click ends it)' }, { label: 'C', does: 'Arrival cam: ride an arrival down final' },
    { label: 'D', does: 'Takeoff cam: watch a departure line up, roll and lift off' }, { label: 'R', does: 'Replay recent traffic (again, or Esc, for live)' },
    { label: 'H', does: 'Find a recorded flight' }, { label: 'N', does: 'Night lighting: Auto (the real sun at the airport), Day, Night' },
  ] },
]

const NEXT_LIGHTING: Record<LightingMode, LightingMode> = { auto: 'day', day: 'night', night: 'auto' }
export const cycleLighting = (store: Store): void => store.setUi({ lighting: NEXT_LIGHTING[store.state.ui.lighting] })

const NOT_TEXT = ['checkbox', 'radio', 'button', 'submit', 'range', 'file']
const isTyping = (element: Element | null): boolean => element instanceof HTMLTextAreaElement || (element instanceof HTMLElement && element.isContentEditable)
  || (element instanceof HTMLInputElement && !NOT_TEXT.includes(element.type))
// A dialog has keys of its own. Shortcuts with these three belong to the browser.
const isOurs = (event: KeyboardEvent): boolean => !event.metaKey && !event.ctrlKey && !event.altKey && !document.querySelector('dialog[open]')
const OPENS_CONTROLS = ['Escape', '?', '/', 'h', 'c', 'd', 'r'] // so they bring hidden controls back first

export function startKeyboard({ store, viewNames, actions }: { store: Store; viewNames: readonly string[]; actions: PageActions }): void {
  const search = byId<HTMLInputElement>('search'), help = byId('help')

  // Through what the list shows, in its order, and round the ends. Follow goes along.
  const step = (by: 1 | -1): void => {
    const rows = [...document.querySelectorAll<HTMLElement>('#acList .row')], { selected, following } = store.state.ui
    const at = rows.findIndex((row) => row.dataset['id'] === selected), row = rows.at(at < 0 ? (by > 0 ? 0 : -1) : (at + by) % rows.length)
    if (!row) return
    const id = row.dataset['id'] as AircraftId
    selectAircraft(store, id)
    if (following) actions.follow(true)
    else actions.goTo(id)
    document.querySelector(`#acList .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  // One thing for each press: the first that applies.
  const escape = (): void => {
    const { ui, replay } = store.state, focused = document.activeElement
    if (!help.hidden) byId('helpOk').click()
    else if (ui.popover) store.setUi({ popover: undefined })
    else if (focused === search && search.value) store.setUi({ search: '' })
    else if (replay) actions.replay?.()
    else if (ui.following) actions.follow(false)
    else if (ui.selected) selectAircraft(store, undefined)
    else if (focused instanceof HTMLElement) focused.blur()
  }
  const keys: Record<string, (event: KeyboardEvent) => void> = {
    '?': () => byId('btnHelp').click(),
    '/': () => { search.focus(); search.select() },
    f: () => { if (store.state.ui.selected) actions.follow(!store.state.ui.following) },
    ']': () => step(1),
    '[': () => step(-1),
    n: () => cycleLighting(store),
    u: ({ repeat }) => { if (!repeat) store.setUi({ hudHidden: !store.state.ui.hudHidden }) }, // held down it would flicker
    t: () => actions.tour?.(),
    c: () => actions.arrival?.(),
    d: () => actions.takeoff?.(),
    r: () => actions.replay?.(),
    h: () => actions.flightSearch?.(),
  }
  viewNames.slice(0, 9).forEach((name, i) => { keys[i + 1] = () => actions.openView(name) })

  // Before any other listener, so that the key then finds the controls it opens.
  window.addEventListener('keydown', (event) => {
    if (!store.state.ui.hudHidden || !isOurs(event) || !OPENS_CONTROLS.includes(event.key.length === 1 ? event.key.toLowerCase() : event.key)) return
    store.setUi({ hudHidden: false })
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || !isOurs(event)) return
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    const run = key === 'Escape' ? escape : !isTyping(document.activeElement) && Object.hasOwn(keys, key) ? keys[key] : undefined
    if (!run) return
    event.preventDefault()
    run(event)
  })
}
