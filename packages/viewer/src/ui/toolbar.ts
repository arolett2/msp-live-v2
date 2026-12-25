// The rail: views, cameras, layers, links; and the one pop-up. Each block of controls exists once. When it
// opens as a pop-up it is moved there, and back when that closes. The store says what is open, so a camera can put it back.
import type { ExternalLink } from '@msp-live/model'
import { isSafeLink } from '@msp-live/model'
import type { LayerSwitches, LightingMode, Store } from '../state/store.ts'
import { byId, make, setText } from './elements.ts'
import { cycleLighting } from './keyboard.ts'
import type { PageActions } from './keyboard.ts'
import { listenAdvice } from './radio.ts'
import { roving } from './roving.ts'

const LAYERS: [string, keyof LayerSwitches][] = [['lyLabels', 'labels'], ['lyTrails', 'trails'], ['lyStems', 'stems'], ['lyTaxi', 'surface']]
const LIGHTING: Record<LightingMode, string> = { auto: 'Auto sky', day: 'Day', night: 'Night' }
const IN_PLACE = ['filters', 'layers', 'landing'], ALWAYS_OPEN = ['views', 'demos'] // in the wide layout
const FOCUSABLE = 'button:not([disabled]), input, a[href], [tabindex="0"]'

export function startToolbar({ store, viewNames, actions }: { store: Store; viewNames: readonly string[]; actions: PageActions }): void {
  startViews(store, viewNames, actions)
  startLayers(store)
  startLinks(store)
  startCredits(store)
  startPopup(store)
  byId('btnTour').onclick = () => actions.tour?.()
  byId('btnChase').onclick = () => actions.arrival?.()
  byId('btnTakeoff').onclick = () => actions.takeoff?.()
  byId('btnReplay').onclick = () => actions.replay?.()
  roving(byId('demoButtons'))
}

function startViews(store: Store, viewNames: readonly string[], actions: PageActions): void {
  const buttons = viewNames.map((name, i) => {
    const button = make('button'), text = make('span'), end = /^Rwy (.+)$/.exec(name)?.[1]
    button.type = 'button'
    button.dataset['view'] = name
    button.title = `${name} view${i < 9 ? ` (key ${i + 1})` : ''}`
    if (end === undefined) text.textContent = name
    else { button.className = 'rwy'; text.append(make('span', 'sr-only', 'Rwy '), end) } // four in a row, for the eye the number only
    button.append(text)
    button.onclick = () => actions.openView(name)
    return button
  })
  const box = byId('viewButtons')
  box.replaceChildren(...buttons)
  const draw = (): void => { for (const button of buttons) button.ariaPressed = String(button.dataset['view'] === store.state.ui.activeView) }
  draw()
  store.on('ui', draw)
  roving(box)
}

function startLayers(store: Store): void {
  const lighting = byId('btnNight'), lightingText = lighting.querySelector('span')!
  lighting.onclick = () => cycleLighting(store)
  const layers = LAYERS.map(([id, layer]) => [byId<HTMLInputElement>(id), layer] as const)
  for (const [box, layer] of layers) box.onchange = () => store.setUi({ layers: { ...store.state.ui.layers, [layer]: box.checked } })
  const draw = (): void => {
    const { ui } = store.state
    for (const [box, layer] of layers) box.checked = ui.layers[layer]
    lighting.dataset['mode'] = ui.lighting
    setText(lightingText, LIGHTING[ui.lighting])
  }
  draw()
  store.on('ui', draw)
}

/** It opens a tab. The ground map has the same ones. */
export function externalLink({ id, label, detail, url, opensIn }: ExternalLink): HTMLAnchorElement {
  const link = make('a')
  Object.assign(link, { href: url, target: '_blank', rel: 'noopener noreferrer' })
  Object.assign(link.dataset, { link: id, opens: opensIn })
  link.append(`${label} `)
  if (detail) link.append(make('small', '', detail))
  return link
}

function startLinks(store: Store): void {
  const box = byId('linkRows'), group = document.querySelector<HTMLElement>('#rail .grp[data-grp="links"]')!, note = byId('linkPopupNote')
  let drawn = ''
  const draw = (): void => {
    const links = (store.state.info?.links ?? []).filter(({ url }) => isSafeLink(url)), key = JSON.stringify(links)
    if (key === drawn) return // so that the focus and the mark stay
    drawn = key
    group.hidden = links.length === 0
    note.hidden = !links.some(({ opensIn }) => opensIn === 'popup')
    setText(note, `Audio opens its provider's own player in a small window. ${listenAdvice(store.state.pack.icao, links)}`)
    box.replaceChildren(...links.map((to) => {
      const link = externalLink(to)
      // One small window for all of them, which goes on beside the map.
      if (to.opensIn === 'popup') link.onclick = (event) => {
        if (!window.open(to.url, 'viewer-player', 'popup,width=460,height=640')) return // the browser allows no window: then it opens a tab, as any link
        event.preventDefault()
        for (const other of box.children) other.classList.toggle('on', other === link)
      }
      return link
    }))
  }
  draw()
  store.on('info', draw)
}

// Every source that is switched on, the map and the airport's own drawing. Their words are theirs, so they stay as they are.
function startCredits(store: Store): void {
  const rows = byId('creditRows'), line = document.querySelector('.credit-full')!, { pack, map } = store.state
  const geometry = pack.licences.find(({ file }) => file === 'geometry.json')
  let drawn = ''
  const draw = (): void => {
    const credits = [
      ...(store.state.live?.sources ?? []).filter(({ state }) => state !== 'off').map(({ id, attribution, attributionUrl }) => ({ id, what: 'Data', text: attribution, url: attributionUrl })),
      { id: 'map', what: 'Map', text: map.credit, url: map.creditUrl },
      ...(geometry ? [{ id: 'geometry', what: 'Airport', text: `${geometry.origin.split(/[:.]/)[0]} (${geometry.licence})`, url: geometry.url }] : []),
    ].filter(({ text }) => text)
    const key = JSON.stringify(credits)
    if (key === drawn) return
    drawn = key
    line.textContent = credits.map(({ text }) => ` · ${text}`).join('')
    rows.replaceChildren(...credits.map(({ id, what, text, url }) => {
      const row = make('div', '', `${what}: `), safe = url !== undefined && isSafeLink(url), words = make(safe ? 'a' : 'span', '', text)
      row.dataset['credit'] = id
      if (safe && words instanceof HTMLAnchorElement) Object.assign(words, { href: url, target: '_blank', rel: 'noopener noreferrer' })
      row.append(words)
      return row
    }))
  }
  draw()
  store.on('traffic', draw)
}

function startPopup(store: Store): void {
  const popup = byId('pop'), openers = Object.entries({ credits: byId('btnCredits'), weather: byId('btnWeather') }), headings = [...document.querySelectorAll<HTMLButtonElement>('#rail .grp-h[data-open]')]
  const wide = matchMedia('(min-width: 1100px)') // as in style.css
  let shown: { name: string; block: HTMLElement; home: HTMLElement; opener: HTMLElement | undefined } | undefined

  const close = (givesFocusBack: boolean): void => {
    if (!shown) return
    const { block, home, opener } = shown, focused = document.activeElement
    shown = undefined
    const wasHere = popup.contains(focused) || focused === document.body
    home.append(block)
    popup.hidden = true
    delete popup.dataset['for']
    if (givesFocusBack && wasHere) opener?.focus()
  }
  const open = (name: string): void => {
    const block = document.getElementById(`blk-${name}`), focused = document.activeElement
    if (!block?.parentElement) return
    // Offers have no button of their own: they belong to the camera button that was pressed.
    const opener = openers.find(([opens]) => opens === name)?.[1] ?? headings.find((heading) => heading.dataset['open'] === name) ?? (focused instanceof HTMLButtonElement ? focused : undefined)
    shown = { name, block, home: block.parentElement, opener }
    popup.replaceChildren(block)
    popup.dataset['for'] = name
    // The wind is the name of its button, and may change while this is open. The title of the block does not.
    popup.ariaLabel = block.querySelector('.pop-title')?.textContent ?? opener?.ariaLabel ?? opener?.textContent?.trim() ?? name
    popup.hidden = false
    if (opener) popup.style.setProperty('--below', `${opener.getBoundingClientRect().left - popup.parentElement!.getBoundingClientRect().left}px`)
    popup.scrollTop = 0
    if (opener && focused === opener) [...popup.querySelectorAll<HTMLElement>(FOCUSABLE)].find((control) => control.tabIndex >= 0 && control.checkVisibility())?.focus()
  }
  const draw = (): void => {
    const { popover, openGroups } = store.state.ui
    if (popover !== shown?.name) {
      close(true)
      if (popover) open(popover)
    }
    for (const heading of headings) {
      const name = heading.dataset['open']!, isLabel = wide.matches && ALWAYS_OPEN.includes(name)
      heading.disabled = isLabel       // nothing to open: its block is always there
      if (isLabel) heading.removeAttribute('aria-expanded')
      else heading.ariaExpanded = String(shown?.name === name || (wide.matches && openGroups.includes(name)))
    }
    for (const [name, button] of openers) button.ariaExpanded = String(shown?.name === name)
  }
  const closeAndLeaveFocus = (): void => {
    close(false)
    store.setUi({ popover: undefined })
  }
  const toggle = (name: string): void => store.setUi({ popover: store.state.ui.popover === name ? undefined : name })

  for (const heading of headings) heading.onclick = () => {
    const name = heading.dataset['open']!, { openGroups } = store.state.ui
    if (wide.matches && IN_PLACE.includes(name)) store.setUi({ openGroups: openGroups.includes(name) ? openGroups.filter((group) => group !== name) : [...openGroups, name] })
    else toggle(name)
  }
  for (const [name, button] of openers) button.onclick = () => toggle(name)
  document.addEventListener('pointerdown', ({ target }) => {
    if (shown && target instanceof Node && !popup.contains(target) && !shown.opener?.contains(target)) closeAndLeaveFocus()
  })
  wide.addEventListener('change', () => { closeAndLeaveFocus(); draw() })
  store.on('ui', () => {
    if (store.state.ui.hudHidden && store.state.ui.popover) closeAndLeaveFocus()
    draw()
  })
  draw()
}
