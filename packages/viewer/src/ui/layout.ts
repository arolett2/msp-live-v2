// The names on the page, the breakpoints, hiding the controls, and the part of the window that is free for the map.
// The controls are a CSS grid, so they cannot overlap; this file only reads where it has put them.
import type { Rect } from '../scene/declutter.ts'
import type { Store } from '../state/store.ts'
import { byId, setText } from './elements.ts'

// style.css has the same two numbers.
const WIDE = '(min-width: 1100px)', TALL = '(min-height: 760px)'

export function startLayout({ store }: { store: Store }): void {
  const { appName, shortName } = store.state.pack, { classList } = document.body
  document.title = appName
  const [first = '', ...rest] = appName.split(/(?= )/), accent = document.createElement('span')
  accent.textContent = rest.join('')
  document.querySelector('.brand')!.replaceChildren(first, accent)
  for (const place of document.querySelectorAll('[data-short-name]')) place.textContent = shortName

  for (const [query, name] of [[WIDE, 'narrow'], [TALL, 'short']] as const) {
    const media = matchMedia(query), apply = () => classList.toggle(name, !media.matches)
    media.addEventListener('change', apply)
    apply()
  }

  byId('skipLink').addEventListener('click', (event) => {
    event.preventDefault()
    const row = document.querySelector<HTMLElement>('#acList .row[tabindex="0"]')
    ;(row?.checkVisibility() ? row : byId('search')).focus() // a low window has no rows beside open details
  })

  const hide = byId('hideHud'), toggle = byId('hudToggle')
  hide.onclick = () => store.setUi({ hudHidden: true })
  toggle.onclick = () => store.setUi({ hudHidden: !store.state.ui.hudHidden })
  let { hudHidden } = store.state.ui
  store.on('ui', () => {
    const { ui, film } = store.state
    if (ui.hudHidden === hudHidden) return
    ({ hudHidden } = ui)
    classList.toggle('hud-hidden', hudHidden)
    setText(toggle, hudHidden ? 'Show HUD' : 'Hide HUD')
    // The focus was in what is now away. A camera has no controls to give it back to.
    if (!film) (hudHidden ? toggle : hide).focus({ preventScroll: true })
  })
  store.on('replay', () => classList.toggle('replaying', store.state.replay !== undefined))
  store.on('film', () => classList.toggle('film', store.state.film !== undefined))
}

const controlsAway = (): boolean => document.body.classList.contains('hud-hidden') || document.body.classList.contains('film')
const isShown = (element: HTMLElement): boolean => !element.closest('[hidden]')

/** Where the map can be seen: between the rail and the right column, below the chips and the banner, above the bars at
 * the bottom. The compass and the zoom buttons stand in its corner: counted as a bar, they would push the picture up under
 * the chips. The whole window while the controls are away. The view is aimed at its middle. */
export function freeArea(): Rect {
  if (controlsAway()) return { x: 0, y: 0, width: innerWidth, height: innerHeight }
  const box = (id: string): DOMRect => byId(id).getBoundingClientRect(), stage = box('stage')
  const above = ['chips', 'banner'].map(box).filter(({ height }) => height > 0).map(({ bottom }) => bottom)
  const top = Math.max(stage.top, ...above), foot = ['clip', 'timeline'].find((id) => !byId(id).hidden) ?? 'credits'
  return { x: stage.left, y: top, width: stage.width, height: Math.max(40, box(foot).top - top) }
}

/** Boxes of all visible controls: labels stay clear of them. */
export function panelRects(): Rect[] {
  if (controlsAway()) return []
  return [...document.querySelectorAll<HTMLElement>('[data-chrome], #chips > *')].filter(isShown).map((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return { x: left, y: top, width, height }
  }).filter(({ width, height }) => width >= 1 && height >= 1)
}
