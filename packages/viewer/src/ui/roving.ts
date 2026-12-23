// One Tab stop for a group of buttons; arrow keys, Home and End move between them. Left and right by one, up and down to
// the nearest button of the next row. The stop is the button focused last, else the pressed one, else the first.
export function roving(box: HTMLElement): void {
  const buttons = (): HTMLButtonElement[] => [...box.querySelectorAll('button')]
  let last: Element | undefined
  const setStop = (): void => {
    const all = buttons(), stop = all.find((button) => button === last) ?? all.find((button) => button.ariaPressed === 'true') ?? all[0]
    for (const button of all) button.tabIndex = button === stop ? 0 : -1
  }
  box.addEventListener('focusin', (event) => { last = (event.target as Element).closest('button') ?? last; setStop() })
  box.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const all = buttons().filter((button) => !button.disabled && button.checkVisibility()), at = all.findIndex((button) => button === document.activeElement)
    if (at < 0) return
    const places = all.map((button) => { const { top, left, width } = button.getBoundingClientRect(); return { top, middle: left + width / 2 } }), me = places[at]!
    const nextRow = (down: 1 | -1): number => {
      const away = places.map(({ top }) => (top - me.top) * down), nearest = Math.min(...away.filter((d) => d > 2))
      const inRow = [...all.keys()].filter((i) => Math.abs(away[i]! - nearest) < 2), aside = (i: number) => Math.abs(places[i]!.middle - me.middle)
      return inRow.sort((a, b) => aside(a) - aside(b))[0] ?? at
    }
    const moves: Record<string, () => number> = { ArrowLeft: () => at - 1, ArrowRight: () => at + 1, Home: () => 0, End: () => all.length - 1, ArrowDown: () => nextRow(1), ArrowUp: () => nextRow(-1) }
    const move = Object.hasOwn(moves, event.key) ? moves[event.key] : undefined
    if (!move) return
    event.preventDefault()
    all[Math.max(0, Math.min(all.length - 1, move()))]!.focus()
  })
  new MutationObserver(setStop).observe(box, { childList: true, subtree: true, attributeFilter: ['aria-pressed'] })
  setStop()
}
