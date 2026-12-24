// The part of the address after '#'. It comes from anyone, so it is only ever compared, never inserted as HTML.
import type { AircraftId, Clock, Flight, Ms } from '@msp-live/model'
import type { Memory } from './storage.ts'
import type { Store } from './store.ts'

export interface PageLink { view?: string; select?: string; follow?: boolean; flight?: string }

const normal = (text: string): string => text.toLowerCase().replace(/[\s_-]+/g, '')

export function readLink(hash: string): PageLink {
  const parts = new URLSearchParams(hash.replace(/^#/, '')), view = parts.get('view'), select = parts.get('sel'), flight = parts.get('flight')
  return { ...(view ? { view } : {}), ...(select ? { select } : {}), ...(parts.get('follow') === '1' ? { follow: true } : {}), ...(flight ? { flight } : {}) }
}
/** With the leading '#', or '' for nothing to say. */
export function writeLink({ view, select, follow, flight }: PageLink): string {
  const parts = new URLSearchParams()
  if (view) parts.set('view', view)
  if (select) parts.set('sel', select)
  if (follow) parts.set('follow', '1')
  if (flight) parts.set('flight', flight)
  return parts.size ? `#${parts}` : ''
}
/** By callsign, registration or id. Ignores case, spaces and dashes. */
export function findLinked(flights: Iterable<Flight>, select: string): AircraftId | undefined {
  const wanted = normal(select)
  let found: AircraftId | undefined
  if (wanted) for (const { aircraftId, callsign, registration } of flights) {
    const id = normal(aircraftId)
    if (id === wanted) return aircraftId // what the page itself writes for an aircraft without a callsign
    if (!found && [callsign?.value, registration?.value, id.slice(id.indexOf(':') + 1)].some((name) => name !== undefined && normal(name) === wanted)) found = aircraftId
  }
  return found
}

const WAIT_MS = 60_000, NOTICE_MS = 8000
const TICK_MS = 250, WRITE_MS = 1000
const NOTICE_LENGTH = 40               // the address may hold a whole novel

export interface AddressParts {
  store: Pick<Store, 'state' | 'shown' | 'setUi' | 'on'>
  clock: Clock
  memory: Memory
  viewNames: readonly string[]
  address: { read(): string; write(hash: string): void } // the '#...' part; write makes no entry in the browser's history
  openView(name: string): void         // sets ui.activeView
  goTo(id: AircraftId, follow: boolean): void // select it, then follow it or fly there
  say(notice: string | undefined): void // #linkNotice; undefined takes it away
}
/** Opens what the address or the memory says, waits up to 60 s for the linked aircraft, then keeps address and memory
 * equal to what is chosen on the page. */
export function startAddress({ store, clock, memory, viewNames, address, openView, goTo, say }: AddressParts): void {
  const start = address.read(), link = readLink(start), remembered = memory.read()
  let waiting = link.select === undefined ? undefined : { select: link.select, follow: link.follow === true, leftMs: WAIT_MS }
  let countedAt: Ms | undefined        // while traffic came in

  if (remembered.lighting) store.setUi({ lighting: remembered.lighting })
  const asked = link.view ?? (start.replace('#', '') ? undefined : remembered.view)
  const view = asked && viewNames.find((name) => normal(name) === normal(asked))
  if (view && view !== 'Close-up') openView(view)

  let { activeView, lighting } = store.state.ui
  store.on('ui', () => {
    const { ui } = store.state
    if (ui.activeView !== activeView && ui.activeView) memory.write({ view: ui.activeView })
    if (ui.lighting !== lighting) memory.write({ lighting: ui.lighting })
    ;({ activeView, lighting } = ui)
  })

  const find = (): void => {
    if (!waiting) return
    if (store.state.ui.selected) { waiting = undefined; return } // chosen meanwhile, and not to be taken away
    // A hidden tab hears of no traffic, so its time does not count. (A held server sets the page's clock back once.)
    const now = store.state.connection.state === 'open' && store.shown ? clock.now() : undefined
    if (now !== undefined && countedAt !== undefined) waiting.leftMs -= Math.max(0, now - countedAt)
    countedAt = now
    const { select, follow, leftMs } = waiting, id = findLinked(store.shown?.flights.values() ?? [], select)
    if (id) {
      waiting = undefined
      goTo(id, follow)
    } else if (leftMs <= 0) {
      waiting = undefined
      say(`${select.length > NOTICE_LENGTH ? `${select.slice(0, NOTICE_LENGTH)}…` : select} is not in range.`)
      clock.setTimer(() => say(undefined), NOTICE_MS)
    }
  }
  const write = (): void => {
    const { film, ui } = store.state, now = address.read()
    if (film || readLink(now).flight) return // a camera's own choices; the address of a recorded flight
    const selected = ui.selected && store.shown?.flights.get(ui.selected)
    const next = writeLink({
      ...(ui.activeView ? { view: normal(ui.activeView) } : {}),
      ...(waiting ? { select: waiting.select, follow: waiting.follow } : selected ? { select: selected.callsign?.value ?? selected.aircraftId, follow: ui.following !== false } : {}),
    })
    if (next !== writeLink(readLink(now)) || (!next && now.length > 1)) address.write(next)
  }
  let sinceWrite: Ms = 0
  const tick = (): void => {
    find()
    if ((sinceWrite += TICK_MS) >= WRITE_MS) { sinceWrite = 0; write() }
    clock.setTimer(tick, TICK_MS)
  }
  tick()
}
