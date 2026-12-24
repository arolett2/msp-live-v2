// The Show block: the group switches and the aircraft type filter, a button that opens a searchable list of families and
// exact types with a count beside each, and one Clear. The search box keeps the focus: Up, Down, Home and End move
// through the options, Enter chooses, Escape closes and goes back to the button. With the mouse they are plain buttons.
import { NO_TYPES, toggleType, typeFilterActive, typeFilterWords, typeOptions } from '@msp-live/engine/shared'
import type { TypeOption } from '@msp-live/engine/shared'
import type { Clock, Flight, Role } from '@msp-live/model'
import { hiddenBy, typedOf } from '../state/filters.ts'
import { GROUPS } from '../state/list.ts'
import type { Store } from '../state/store.ts'
import { byId, make, setText } from './elements.ts'

export interface TypePickerParts { store: Store; clock: Clock }

const REFRESH_MS = 2000
const keyOf = ({ kind, id }: TypeOption): string => `${kind}:${id}`

export function startTypePicker({ store, clock }: TypePickerParts): void {
  const button = byId<HTMLButtonElement>('tfBtn'), clearButton = byId<HTMLButtonElement>('tfClear'), note = byId('tfNote')
  const panel = byId('tfPanel'), search = byId<HTMLInputElement>('tfSearch'), list = byId('tfList')
  const summary = button.querySelector('span')!, chip = byId('typeChip'), chipText = chip.querySelector('span')!
  const switches = (Object.keys(GROUPS) as Role[]).map((role) => ({ role, box: byId<HTMLInputElement>(`f-${GROUPS[role].colour}`) }))
  let options: TypeOption[] = [], active = 0

  // Vehicles have no type to filter by, so they are neither offered nor counted.
  const present = (): Flight[] => [...store.shown?.flights.values() ?? []].filter(({ kind }) => kind !== 'vehicle')
  const offered = (): TypeOption[] => typeOptions(store.state.ui.filters.types, store.state.catalog, present().map(typedOf), search.value)
  const elements = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>('.tf-o')]

  const markActive = (): void => {
    elements().forEach((element, i) => element.classList.toggle('act', i === active))
    if (options.length) search.setAttribute('aria-activedescendant', `tfo-${active}`)
    else search.removeAttribute('aria-activedescendant')
  }
  const makeOption = ({ kind, id, label, detail, count, selected }: TypeOption, i: number): HTMLElement => {
    const option = make('button', 'tf-o'), tick = make('span', 'tf-c', selected ? '✓' : ''), words = make('span', 'tf-l', label), number = make('span', 'tf-n', String(count))
    option.type = 'button'
    option.id = `tfo-${i}`
    option.tabIndex = -1
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', String(selected))
    option.dataset['kind'] = kind
    option.dataset['code'] = id
    tick.ariaHidden = 'true'
    words.append(' ', make('small', '', detail))
    number.title = 'aircraft of this kind in range now'
    option.append(tick, words, number)
    return option
  }
  // The active option stays the same one, wherever it moves to.
  const drawOptions = (): void => {
    const before = options[active]
    options = offered()
    active = before ? Math.max(0, options.findIndex((option) => keyOf(option) === keyOf(before))) : 0
    const children: HTMLElement[] = []
    options.forEach((option, i) => {
      if (option.kind !== 'unknown' && option.kind !== options[i - 1]?.kind) {
        const heading = make('div', 'tf-h', option.kind === 'family' ? 'Families' : 'Exact types')
        heading.setAttribute('role', 'presentation')
        children.push(heading)
      }
      children.push(makeOption(option, i))
    })
    list.replaceChildren(...(children.length ? children : [make('div', 'tf-empty', `No type or family matches “${search.value.trim()}”`)]))
    markActive()
  }
  // Only the numbers when the options are the same, so that a refresh does not take away what the mouse is pressing.
  const refreshOptions = (): void => {
    const fresh = offered()
    if (fresh.length !== options.length || fresh.some((option, i) => keyOf(option) !== keyOf(options[i]!))) return drawOptions()
    options = fresh
    elements().forEach((element, i) => setText(element.querySelector('.tf-n')!, String(fresh[i]!.count)))
  }

  const drawSummary = (): void => {
    const { ui: { filters }, catalog } = store.state, on = typeFilterActive(filters.types), words = typeFilterWords(filters.types, catalog)
    const all = present(), shown = all.filter((flight) => !hiddenBy(flight, filters, catalog)).length
    for (const { role, box } of switches) box.checked = filters.groups[role]
    setText(summary, on ? words : 'Any')
    button.classList.toggle('on', on)
    clearButton.hidden = note.hidden = chip.hidden = !on
    setText(note, on ? `${shown} of ${all.length} aircraft shown` : '')
    setText(chipText, on ? `Type filter: ${words} · ${shown} of ${all.length} shown` : '')
  }

  const setOpen = (open: boolean): void => {
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (!open) return button.focus()
    search.value = ''
    options = []
    drawOptions()
    search.focus()
  }
  const moveTo = (index: number): void => {
    if (!options.length) return
    active = (index + options.length) % options.length
    markActive()
    elements()[active]?.scrollIntoView({ block: 'nearest' })
  }
  const choose = (option: TypeOption): void => {
    const { filters } = store.state.ui
    store.setUi({ filters: { ...filters, types: toggleType(filters.types, option) } })
  }
  const clear = (): void => store.setUi({ filters: { ...store.state.ui.filters, types: NO_TYPES } })

  for (const { role, box } of switches) {
    box.onchange = () => {
      const { filters } = store.state.ui
      store.setUi({ filters: { ...filters, groups: { ...filters.groups, [role]: box.checked } } })
    }
  }
  button.onclick = () => setOpen(panel.hidden)
  clearButton.onclick = () => { clear(); button.focus() }
  chip.querySelector('button')!.onclick = clear
  search.addEventListener('input', () => {
    options = [] // from the top again
    drawOptions()
  })
  search.addEventListener('keydown', (event) => {
    const { key } = event
    if (key === 'ArrowDown') moveTo(active + 1)
    else if (key === 'ArrowUp') moveTo(active - 1)
    else if (key === 'Home' && !search.value) moveTo(0)
    else if (key === 'End' && !search.value) moveTo(options.length - 1)
    else if (key === 'Enter') { if (options[active]) choose(options[active]) }
    else return
    event.preventDefault()
  })
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    setOpen(false)
    event.preventDefault()
    event.stopPropagation() // it closes nothing else
  })
  list.addEventListener('click', (event) => {
    const element = (event.target as Element).closest<HTMLElement>('.tf-o')
    if (!element) return
    active = elements().indexOf(element)
    choose(options[active]!)
    search.focus()
  })

  let filters = store.state.ui.filters
  store.on('ui', () => {
    if (store.state.ui.filters === filters) return
    filters = store.state.ui.filters
    drawSummary()
    if (!panel.hidden) drawOptions()
  })
  const refresh = (): void => {
    drawSummary()
    if (!panel.hidden) refreshOptions()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
