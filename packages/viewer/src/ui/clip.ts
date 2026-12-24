// The bar of the recorded flight that plays, and the messages somebody has imported for it. A message never leaves this
// file: it is not sent, not stored and not in the address.
import { describeMovement, directionWords } from '@msp-live/engine/shared'
import type { Clock, Movement, Ms } from '@msp-live/model'
import { localTimeWords } from '@msp-live/model'
import { exampleMessages, messagesFor, messagesUpTo, readMessages } from '../replay/messages.ts'
import type { Message } from '../replay/messages.ts'
import { writeLink } from '../state/links.ts'
import type { Store } from '../state/store.ts'
import { byId, make, setText } from './elements.ts'

export interface ClipParts {
  store: Store
  clock: Clock                         // for the timer
  shown: { now(): Ms }                 // the playhead
  recorded: { readonly movements: readonly Movement[] } // every recorded flight, as the search last read them
  film(): Promise<boolean>             // the open clip with its camera; false: there is not enough of it
}

const REFRESH_MS = 200
const MOST_BYTES = 2_000_000
const BAD_FILE = 'Use a JSON array up to 2 MB with time, kind, source, text and hex or callsign.'
const COPIED = 'Flight link copied. It works while the recording is retained.'
const TOO_LITTLE = 'Insufficient footage for this camera. Continuing the recorded track.'
const HOW_TO = 'Import a permitted transcript or ACARS log. Files stay in this tab. No live connection.'
const BASIS = { example: 'fictional', aircraft: 'aircraft + time match', callsign: 'possible callsign match' }

export function startClip({ store, clock, shown, recorded, film }: ClipParts): void {
  const bar = byId('clip'), says = byId('clipNote'), link = byId<HTMLInputElement>('clipLinkText'), camera = byId('clipCam'), toggle = byId('clipRadio')
  const box = byId('radioBox'), feed = byId('radioFeed'), clear = byId('radioClear'), load = byId('radioLoad'), file = byId<HTMLInputElement>('radioFile')
  const { pack: { timeZone } } = store.state
  let flight: Movement | undefined
  let imported: Message[] = [], example = false
  let own: Message[] = []              // those of this flight, oldest first
  let drawn: Message | 'nothing' | undefined // the newest in the feed; undefined: draw it again

  const note = (text = ''): void => {
    const gap = flight?.partial ? `Recording gap of ${Math.round((flight.gapMs ?? 0) / 1000)} s. Movement unconfirmed.` : ''
    setText(says, [gap, text].filter(Boolean).join(' '))
    says.hidden = !says.textContent
  }
  const drawLine = (message: Message): HTMLElement => {
    const { t, kind, source, text } = message, basis = message.example ? 'example' : message.aircraftId ? 'aircraft' : 'callsign', line = make('div')
    Object.assign(line.dataset, { message: '', at: t, kind, basis })
    line.append(make('b', '', `${kind === 'atc' ? 'ATC transcript' : 'ACARS'} · ${localTimeWords(t, timeZone, 'clock-seconds')}`), ` ${text} `, make('small', '', `· ${source} · ${BASIS[basis]}`))
    return line
  }
  const drawFeed = (): void => {
    if (!flight || box.hidden) return
    const due = messagesUpTo(own, shown.now()), newest = due[0] ?? 'nothing'
    if (newest === drawn) return
    drawn = newest
    if (due.length > 0) feed.replaceChildren(...due.map(drawLine))
    else setText(feed, own.length > 0 ? 'Waiting for the first message…' : imported.length > 0 ? 'No unambiguous matches for this flight.' : HOW_TO)
  }
  const sort = (): void => {
    if (!flight) return
    own = example ? exampleMessages(flight) : messagesFor(imported, flight, recorded.movements)
    setText(byId('radioMode'), example ? 'Example · simulated text' : 'Local import · offline')
    const nothing = !example && imported.length === 0
    if (nothing && document.activeElement === clear) load.focus() // the button that was pressed goes away
    clear.hidden = nothing
    drawn = undefined
    drawFeed()
  }
  const open = (on: boolean): void => {
    box.hidden = !on
    toggle.setAttribute('aria-expanded', String(on))
    sort()
  }

  const change = (): void => {
    const next = store.state.replay?.flight
    if (next?.id === flight?.id) return
    flight = next
    bar.hidden = !flight
    link.hidden = true
    example = false
    open(false)
    note()
    if (!flight) { delete bar.dataset['movement']; return }
    const { title, date, time } = describeMovement(flight, store.state.catalog, timeZone)
    bar.dataset['movement'] = flight.id
    setText(byId('clipName'), [title, directionWords(flight), flight.runway && `${flight.runway} est.`].filter(Boolean).join(' · '))
    setText(byId('clipDetail'), `${date} · ${time}`)
    setText(camera, flight.direction === 'departure' ? 'Takeoff cam' : 'Arrival cam')
    camera.hidden = flight.partial
  }
  change()
  store.on('replay', change)

  byId('clipBack').onclick = () => byId('btnFlights').click()
  camera.onclick = async () => {
    const id = flight?.id
    let filmed = false
    try { filmed = await film() } catch (error) { console.error('The clip could not be filmed.', error) }
    if (flight?.id === id) note(filmed ? '' : TOO_LITTLE)
  }
  byId('clipLink').onclick = async () => {
    if (!flight) return
    const { id } = flight, url = new URL(location.href)
    url.hash = writeLink({ flight: id })
    let copied = true
    try { await navigator.clipboard.writeText(url.href) } catch { copied = false } // not allowed, or not there without https
    if (flight?.id !== id) return
    note(copied ? COPIED : '')
    link.hidden = copied
    if (copied) return
    link.value = url.href
    link.focus()
    link.select()
  }
  toggle.onclick = () => open(box.hidden)
  byId('radioExample').onclick = () => { example = true; sort() }
  clear.onclick = () => { example = false; imported = []; sort() }
  load.onclick = () => file.click()
  file.onchange = async () => {
    const chosen = file.files?.[0]
    file.value = ''                    // so that the same file can be chosen again
    if (!chosen) return
    try {
      if (chosen.size > MOST_BYTES) throw new Error('too big')
      imported = readMessages(await chosen.text())
      example = false
      note()
      sort()
    } catch { note(BAD_FILE) }
  }
  const refresh = (): void => {
    drawFeed()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
