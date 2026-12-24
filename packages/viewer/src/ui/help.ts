// The card at the first visit, and Help: the same card with the feeds and every key.
import { readLink } from '../state/links.ts'
import type { Memory } from '../state/storage.ts'
import type { Store } from '../state/store.ts'
import { byId, make } from './elements.ts'
import { SHORTCUTS } from './keyboard.ts'

export function startHelp({ store, memory }: { store: Store; memory: Memory }): void {
  const card = byId('help'), title = byId('helpTitle'), ok = byId<HTMLButtonElement>('helpOk'), opener = byId('btnHelp')
  const { pack, map } = store.state
  byId('helpPhoto').hidden = map.tiles.length === 0 // without a photo there are no old planes in it
  byId('helpKeys').replaceChildren(...SHORTCUTS.flatMap(({ group, keys }) => {
    const rows = make('div', 'keys')
    for (const { label, does } of keys) {
      const cell = make('span')
      cell.append(...label.split(' ').flatMap((key, i) => [i ? ' ' : '', make('kbd', '', key)]))
      rows.append(cell, make('span', '', does))
    }
    return [make('h3', '', group), rows]
  }))

  let returnTo: Element | null = null
  const show = (mode: 'welcome' | 'help'): void => {
    store.setUi({ popover: undefined }) // which gives the focus back to its button, and that is where Help returns to
    returnTo = document.activeElement
    card.dataset['mode'] = mode
    title.textContent = mode === 'welcome' ? `Live aircraft at ${pack.shortName}` : 'Help'
    ok.textContent = mode === 'welcome' ? 'Got it' : 'Close'
    for (const part of card.querySelectorAll<HTMLElement>('[data-help]')) part.hidden = part.dataset['help'] !== mode
    card.hidden = false
    card.scrollTop = 0
    opener.setAttribute('aria-expanded', 'true')
    if (mode === 'help') ok.focus({ preventScroll: true }) // the first-run card does not take the focus from whoever is already typing
  }
  const close = (giveFocusBack: boolean): void => {
    if (card.hidden) return
    const hadFocus = card.contains(document.activeElement)
    if (card.dataset['mode'] === 'welcome') memory.write({ welcomed: true })
    card.hidden = true
    opener.setAttribute('aria-expanded', 'false')
    if (!hadFocus || !giveFocusBack) return
    if (returnTo instanceof HTMLElement && returnTo !== document.body) returnTo.focus()
    if (document.activeElement !== returnTo || returnTo === document.body) opener.focus() // it was nowhere, or that is gone
  }
  opener.onclick = () => { if (card.hidden) show('help'); else close(true) }
  ok.onclick = () => close(true)
  store.on('ui', () => { if (store.state.ui.popover || store.state.ui.hudHidden) close(false) })

  if (!memory.read().welcomed && !readLink(location.hash).flight) show('welcome')
}
