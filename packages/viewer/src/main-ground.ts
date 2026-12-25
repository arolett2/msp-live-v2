// The ground map: a drawing of the airport from above with the aircraft that report themselves on it now. It accepts live
// traffic only, and shows nothing rather than something old. Ports js/ground.js. The rules are in ground/rules.ts.
import { createCatalog, feetWords, sortBySize } from '@msp-live/engine/shared'
import type { AircraftId, AirportReply, Bulletin, CatalogType, ExternalLink, LonLat, Ms } from '@msp-live/model'
import { agoWords, gateWords, isSafeLink, latLon, localTimeWords, scheduleWords } from '@msp-live/model'
import { createApi, createDevClock } from './api.ts'
import { addToTrails, chartPlace, groundFeed, groundNotice, groundStateWords, nearestFeature } from './ground/rules.ts'
import type { GroundAircraft, GroundFeed, GroundTrails } from './ground/rules.ts'
import { createServerClock } from './state/clock.ts'
import type { BrowserTime } from './state/clock.ts'
import { writeLink } from './state/links.ts'
import { sizeOf } from './state/list.ts'
import { createStore } from './state/store.ts'
import { createStreamClient } from './state/stream.ts'
import type { Page } from './state/stream.ts'
import { byId, make, setText } from './ui/elements.ts'
import { listenAdvice } from './ui/radio.ts'
import { externalLink } from './ui/toolbar.ts'

type Sort = 'speed' | 'largest' | 'smallest'
type Refusal = Extract<GroundFeed, { ok: false }>['reason']
interface Line { field?: string; label: string; text: string }

const AGAIN_MS = 5000, TICK_MS = 1000, INFO_MS = 60_000
const ANSWERED_MS = 20_000             // a source that gave a good answer since then is named
const BULLETIN_MS = 90 * 60_000        // the server's own limit, for a page that has not reached it since
const REFUSED: Record<Refusal, string> = {
  simulated: 'Live feed required · Simulation excluded', delayed: 'Position feed delayed', failing: 'Position feed unavailable',
  'server-lost': 'Position feed unavailable', future: 'Position time is in the future',
}
const CHANNELS: Record<Bulletin['channel'], string> = { arrival: 'Arrivals', departure: 'Departures', combined: 'Combined' }
const CHOSEN = '#6fe4c1', OTHER = '#b4d5ff'
const PLANE = 'M0 -76L17 -17 66 17 66 30 14 19 10 51 26 67 26 74 0 65 -26 74 -26 67 -10 51 -14 19 -66 30 -66 17 -17 -17Z'

const time: BrowserTime = {
  monotonic: () => performance.now(),
  date: () => Date.now(),
  setTimer(fn, delayMs) { const timer = setTimeout(fn, delayMs); return () => clearTimeout(timer) },
}
const askFor: typeof fetch = (input, init) => fetch(input, init)
const api = createApi(askFor)

function set(element: Element, attributes: Record<string, string | number>): void {
  for (const [name, value] of Object.entries(attributes)) if (element.getAttribute(name) !== String(value)) element.setAttribute(name, String(value))
}
function svg(tag: string, attributes: Record<string, string | number> = {}, ...inside: (Element | string)[]): SVGElement {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
  set(element, attributes)
  element.append(...inside)
  return element
}
/** Makes these the children, in this order. One that is in its place is not touched, so a click on it is not lost. */
function arrange(box: Element, wanted: readonly Element[]): void {
  const focused = document.activeElement
  for (const child of [...box.children]) if (!wanted.includes(child)) child.remove()
  for (const [i, child] of wanted.entries()) if (box.children[i] !== child) box.insertBefore(child, box.children[i] ?? null)
  if (focused instanceof HTMLElement && focused !== document.activeElement && box.contains(focused)) focused.focus({ preventScroll: true })
}

function start({ pack, map, serverNow }: AirportReply): void {
  const clock = createServerClock(time), store = createStore(pack, map, createCatalog())
  clock.observe(serverNow)
  const [left, top, width, height] = pack.groundChart.frameM
  const scale = width / 4450           // markers and names were sized for a drawing 4,450 m wide

  const trails: GroundTrails = new Map()
  let aircraft: GroundAircraft[] = [], selected: AircraftId | undefined, sort: Sort = 'speed'
  const lengthOf = ({ flight }: GroundAircraft): number | undefined => sizeOf(flight, store.state.catalog)?.lengthM
  const ordered = (): GroundAircraft[] => sort === 'speed' ? aircraft : sortBySize(aircraft, sort, ({ aircraftId, flight, stale }) => {
    const size = sizeOf(flight, store.state.catalog)
    return { id: aircraftId, filteredOut: false, old: stale, ...(size && { size }) }
  })
  function select(id: string | undefined): void {
    const chosen = aircraft.find(({ aircraftId }) => aircraftId === id)
    if (!chosen) return
    selected = chosen.aircraftId
    draw()
  }

  // ---------------------------------------------------------------- the airport
  function drawAirport(): void {
    const placeOf = chartPlace(pack), { runways, taxiways, terminals, gates } = pack.geometry
    const points = (coords: LonLat[]): string => coords.map((at) => { const { xM, yM } = placeOf(latLon(at)); return `${xM},${yM}` }).join(' ')
    const line = (coords: LonLat[], stroke: string, width: number, more = {}): SVGElement =>
      svg('polyline', { points: points(coords), stroke, 'stroke-width': width, fill: 'none', 'stroke-linejoin': 'round', ...more })
    const feature = (kind: string, ref: string) => ({ 'data-feature': kind, 'data-ref': ref })
    set(byId('chart'), { viewBox: pack.groundChart.frameM.join(' '), 'aria-label': `${pack.shortName} surface, north up` })
    byId('base').replaceChildren(
      ...taxiways.map(({ ref = '', coords }) => line(coords, '#345269', 28, feature('taxiway', ref))),
      ...taxiways.map(({ coords }) => line(coords, '#648095', 3)),
      ...terminals.map(({ name, coords }) => svg('polygon', { points: points(coords), fill: '#46647a', stroke: '#90acbe', 'stroke-width': 5, ...feature('terminal', name) })),
      ...gates.map(({ at }) => { const { xM, yM } = placeOf(latLon(at)); return svg('circle', { cx: xM, cy: yM, r: 9, fill: '#9cbace' }) }),
      ...runways.flatMap(({ ref, coords }) => [line(coords, '#8d9fb0', 59, feature('runway', ref)), line(coords, 'white', 5, { 'stroke-dasharray': '33 28' })]),
      ...pack.groundChart.runwayLabels.map(({ name, xM, yM }) => svg('text', { x: xM, y: yM, 'text-anchor': 'middle', 'font-size': 110 * scale, 'font-weight': 600, fill: '#a5bed2' }, name)),
    )
  }

  // ---------------------------------------------------------------- the markers
  // Kept from one report to the next. Everything in one is in the units of a drawing 4,450 m wide.
  function makeMarker(id: AircraftId) {
    const title = svg('title'), text = svg('text', { 'text-anchor': 'middle', y: 43, 'font-family': 'monospace', 'font-size': 132, 'font-weight': 'bold' })
    const lead = svg('line', { 'stroke-width': 7 }), box = svg('rect', { x: -400, y: -90, width: 800, height: 180, rx: 35, fill: '#09141e', 'stroke-width': 8 }), name = svg('g', {}, box, text)
    const ring = svg('circle', { r: 96, fill: '#0a1620', 'stroke-width': 12 }), dot = svg('circle', { r: 42 }), plane = svg('path', { d: PLANE })
    return { group: svg('g', { 'data-id': id }, title, lead, name, ring, dot, plane), title, text, lead, box, name, ring, dot, plane }
  }
  const markers = new Map<AircraftId, ReturnType<typeof makeMarker>>()

  function drawMarkers(): void {
    const chosenFirst = [...aircraft].sort((a, b) => Number(b.aircraftId === selected) - Number(a.aircraftId === selected))
    const names: { x: number; y: number }[] = [], isNear = (a: { x: number; y: number }, x: number, y: number, across: number, down: number): boolean => Math.abs(a.x - x) < across * scale && Math.abs(a.y - y) < down * scale
    // The first free place for a name, all of it inside the drawing. The chosen one looks first; one without a place is
    // still in the list.
    const placeFor = (it: GroundAircraft): { x: number; y: number } | undefined => {
      for (const [dx, dy] of [[0, -210], [0, 210], [525, 0], [-525, 0], [0, -390], [0, 390]] as const) {
        const x = Math.max(left + 410 * scale, Math.min(left + width - 410 * scale, it.xM + dx * scale)), y = it.yM + dy * scale
        if (y < top + 100 * scale || y > top + height - 110 * scale || names.some((name) => isNear(name, x, y, 835, 210))) continue
        if (it.aircraftId !== selected && aircraft.some(({ xM, yM }) => isNear({ x: xM, y: yM }, x, y, 490, 175))) continue
        names.push({ x, y })
        return { x: (x - it.xM) / scale, y: (y - it.yM) / scale }
      }
      return undefined
    }
    for (const id of markers.keys()) if (!aircraft.some(({ aircraftId }) => aircraftId === id)) markers.delete(id)
    const groups = chosenFirst.map((it) => {
      const { aircraftId: id, label, xM, yM, stale, flight: { position } } = it, on = id === selected, colour = on ? CHOSEN : OTHER
      const marker = markers.get(id) ?? makeMarker(id), { group, title, text, lead, box, name, ring, dot, plane } = marker
      markers.set(id, marker)
      const at = placeFor(it), heading = position.trueHeadingDeg ?? position.trackDeg, points = heading !== undefined && (position.groundSpeedKt ?? 0) >= 3 // a parked one is a dot
      set(group, { transform: `translate(${xM} ${yM}) scale(${scale})`, opacity: stale ? 0.45 : 1, 'data-x': xM, 'data-y': yM, 'data-stale': String(stale), 'data-heading': points ? heading : '', 'aria-pressed': String(on) })
      setText(title, label)
      setText(text, label)
      for (const part of [lead, name]) set(part, { display: at ? 'inline' : 'none' })
      if (at) { set(lead, { x2: at.x, y2: at.y }); set(name, { transform: `translate(${at.x} ${at.y})` }) }
      for (const part of [lead, box, ring]) set(part, { stroke: colour })
      for (const part of [text, dot, plane]) set(part, { fill: colour })
      set(dot, { display: points ? 'none' : 'inline' })
      set(plane, { display: points ? 'inline' : 'none', ...(points && { transform: `rotate(${heading})` }) })
      return group
    })
    const trail = selected === undefined ? [] : trails.get(selected)?.points ?? []
    const line = trail.length < 2 ? [] : [svg('polyline', {
      points: trail.map(({ xM, yM }) => `${xM},${yM}`).join(' '), fill: 'none', stroke: CHOSEN, 'stroke-width': 16 * scale, 'stroke-linejoin': 'round', 'data-trail': selected!, 'data-points': trail.length,
    })]
    arrange(byId('markers'), [...line, ...groups.reverse()]) // the chosen one on top
  }

  // ---------------------------------------------------------------- the list
  const buttons = new Map<AircraftId, HTMLButtonElement>()
  function drawList(): void {
    const rows = ordered(), [first] = rows
    byId('sizeNote').hidden = sort === 'speed' || !first || (!first.stale && lengthOf(first) !== undefined)
    for (const id of buttons.keys()) if (!rows.some(({ aircraftId }) => aircraftId === id)) buttons.delete(id)
    arrange(byId('planes'), rows.map((it) => {
      const { aircraftId: id, label, stale } = it, button = buttons.get(id) ?? make('button'), length = lengthOf(it)
      buttons.set(id, button)
      button.type = 'button'
      button.dataset['id'] = id
      button.ariaPressed = String(id === selected)
      if (stale) button.dataset['stale'] = 'true'
      else delete button.dataset['stale']
      setText(button, sort === 'speed' ? label : `${label} · ${stale ? 'stale' : length === undefined ? '—' : feetWords(length)}`)
      return button
    }))
  }

  // ---------------------------------------------------------------- the details
  const title = make('h2'), speed = make('strong'), heading = make('div', 'title'), type = make('p'), report = make('div'), source = make('small'), listing = make('div'), follow = make('a', 'follow', 'Follow in 3D ↗')
  const card = [heading, type, report, source, listing, follow], nobody = make('p')
  heading.append(title, speed)
  speed.dataset['field'] = 'speed'
  type.dataset['field'] = 'type'
  source.textContent = `${pack.shortName} flight schedule`

  function fill(box: HTMLElement, lines: Line[]): void {
    while (box.children.length > lines.length) box.lastElementChild!.remove()
    for (const [i, { field, label, text }] of lines.entries()) {
      let pair = box.children[i]
      if (!pair) { pair = make('div', 'pair'); pair.append(make('span'), make('b')); box.append(pair) }
      const [name, value] = pair.children as unknown as [HTMLElement, HTMLElement]
      setText(name, label)
      setText(value, text)
      if (field) value.dataset['field'] = field
      else delete value.dataset['field']
    }
  }
  function drawDetail(): void {
    const box = byId('detail'), now = clock.now(), it = aircraft.find(({ aircraftId }) => aircraftId === selected)
    if (!it) {
      setText(nobody, aircraft.length > 0 ? 'Selected track ended. Select another aircraft.' : `Waiting for current ${pack.shortName} surface reports.`)
      return arrange(box, [nobody])
    }
    const { flight } = it, { position: { groundSpeedKt, observedAt }, typeCode, category, registration, schedule, gate } = flight, { catalog } = store.state, size = sizeOf(flight, catalog)
    setText(title, it.label)
    setText(speed, groundSpeedKt === undefined ? '—' : `${Number(groundSpeedKt.toFixed(1))} kt`)
    setText(type, [catalog.info(typeCode?.value, category?.value).name, registration?.value].filter(Boolean).join(' · '))
    fill(report, [
      ...(size ? [{ field: 'size', label: 'Length / wingspan', text: `${feetWords(size.lengthM)} / ${feetWords(size.spanM)}` }] : []),
      { field: 'state', label: `Reported · ${agoWords(now - observedAt)}`, text: groundStateWords(it) },
      { field: 'place', label: 'Map estimate', text: nearestFeature(pack, it.xM, it.yM) },
    ])
    const row = schedule.state === 'known' ? schedule.value.row : undefined, said = scheduleWords(flight, now)
    fill(listing, [
      ...(row ? [{ label: `${row.airlineCode} ${row.flightNumber}`, text: `${row.direction === 'arrival' ? 'From' : 'To'} ${[row.place.city ?? row.place.name, row.place.iata ?? row.place.icao].filter(Boolean).join(' · ') || 'unknown'}` }] : []),
      ...(said ? [{ field: 'schedule', label: 'Status', text: said }] : []),
      // Without a listing its reason says it all, except that a gate is kept back.
      ...(row || gate.state === 'known' || gate.reason === 'ambiguous' ? [{ field: 'gate', label: 'Listed gate', text: gateWords(gate) }] : []),
    ])
    source.hidden = listing.children.length === 0
    follow.href = `/${writeLink({ select: it.aircraftId, follow: true })}`
    arrange(box, card)
  }
  function draw(): void {
    drawMarkers()
    drawList()
    drawDetail()
  }

  // ---------------------------------------------------------------- what may be shown now
  const status = byId('status'), clockText = byId('clock')
  function update(): void {
    const { live, connection: { lastMessageAt } } = store.state
    if (!live || lastMessageAt === undefined) return
    const { simulated, at, runwaysInUse, ...rest } = live, now = clock.now()
    const feed = groundFeed({ ...rest, runwaysInUse: [...runwaysInUse], apiVersion: 1, airport: pack.id, mode: simulated ? 'simulated' : 'live', serverNow: at }, pack, now, lastMessageAt)
    status.dataset['state'] = feed.ok ? 'live' : 'refused'
    if (feed.ok) {
      delete status.dataset['reason']
      aircraft = feed.aircraft
      for (const id of trails.keys()) if (!aircraft.some(({ aircraftId }) => aircraftId === id)) trails.delete(id)
      addToTrails(trails, aircraft)
      const fresh = aircraft.filter(({ stale }) => !stale).length, stale = aircraft.length - fresh
      setText(status, `● Live · ${fresh} on ground${stale > 0 ? ` · ${stale} stale` : ''}`)
      const names = live.sources.filter(({ provides, lastOkAt }) => provides.includes('positions') && lastOkAt !== undefined && now - lastOkAt <= ANSWERED_MS).map(({ name }) => name)
      setText(clockText, `${names.join(' + ')} · ${localTimeWords(live.positions.lastOkAt ?? at, pack.timeZone, 'clock')}`)
    } else {
      status.dataset['reason'] = feed.reason
      aircraft = []
      trails.clear()
      setText(status, REFUSED[feed.reason])
      setText(clockText, 'Retrying automatically')
    }
    selected ??= ordered()[0]?.aircraftId // once; then the choice is the person's
    draw()
  }

  // ---------------------------------------------------------------- broadcasts, links, credits
  let bulletins: Bulletin[] | undefined, nextInfoAt: Ms = 0, drawnMessages = ''
  function drawMessages(): void {
    if (!bulletins) return             // not asked yet
    const current = bulletins.filter(({ issuedAt }) => clock.now() - issuedAt < BULLETIN_MS), key = JSON.stringify(current), box = byId('messages')
    if (key === drawnMessages) return
    drawnMessages = key
    const open = new Set([...box.querySelectorAll<HTMLDetailsElement>('details[open]')].map(({ dataset }) => dataset['channel']))
    box.replaceChildren(...current.flatMap(({ channel, code, issuedAt, text }) => {
      const details = make('details'), notice = groundNotice(text)
      Object.assign(details.dataset, { channel, code })
      details.open = open.has(channel)
      details.append(make('summary', '', `${CHANNELS[channel]} · Information ${code} · ${localTimeWords(issuedAt, pack.timeZone, 'clock')}`), make('p', '', text))
      if (!notice) return [details]
      const line = make('p', '', notice)
      line.dataset['notice'] = ''
      return [details, line]
    }), ...(current.length > 0 ? [] : ['No recent broadcast available.']))
  }
  let drawnLinks = ''
  function drawLinks(all: ExternalLink[]): void {
    const links = all.filter(({ url }) => isSafeLink(url)), key = JSON.stringify(links), hasAudio = links.some(({ kind }) => kind === 'audio')
    if (key === drawnLinks) return
    drawnLinks = key
    byId('links').hidden = links.length === 0
    byId('radioNote').hidden = byId('audioNote').hidden = !hasAudio
    setText(byId('radioNote'), `Listen on the provider's page. ${listenAdvice(pack.icao, links)}`)
    byId('links').replaceChildren(...links.map(externalLink))
  }
  let drawnCredits = ''
  function drawCredits(): void {
    const geometry = pack.licences.find(({ file }) => file === 'geometry.json')
    const credits = [
      ...(store.state.live?.sources ?? []).filter(({ state }) => state !== 'off').map(({ id, attribution, attributionUrl }) => ({ id, text: attribution, url: attributionUrl })),
      ...(geometry ? [{ id: 'geometry', text: `Airport drawing: ${geometry.origin.split(/[:.]/)[0]} (${geometry.licence})`, url: geometry.url }] : []),
    ].filter(({ text }) => text), key = JSON.stringify(credits)
    if (key === drawnCredits) return
    drawnCredits = key
    byId('credits').replaceChildren(...credits.flatMap(({ id, text, url }) => {
      const credit = make(url !== undefined && isSafeLink(url) ? 'a' : 'span', '', text)
      credit.dataset['credit'] = id
      if (credit instanceof HTMLAnchorElement) Object.assign(credit, { href: url, target: '_blank', rel: 'noopener noreferrer' })
      return [' · ', credit]
    }))
  }
  async function askInfo(): Promise<void> {
    nextInfoAt = clock.now() + INFO_MS
    try {
      const info = await api.info()
      bulletins = info.bulletins.map(({ value }) => value)
      drawLinks(info.links)
    } catch (error) {
      console.error('Cannot read broadcasts and links. Trying again.', error)
      bulletins = []                   // the links stay: they do not grow old
      nextInfoAt = clock.now() + AGAIN_MS
    }
    drawMessages()
  }

  // ---------------------------------------------------------------- the parts of the page
  const { appName, shortName } = pack, [first = '', ...words] = appName.split(/(?= )/)
  document.title = `${appName} · Ground`
  byId('brand').append(first, make('span', '', words.join('')))
  setText(status, `Connecting to ${shortName}…`)
  drawAirport()
  drawCredits()
  for (const id of ['chart', 'planes']) byId(id).addEventListener('click', ({ target }) => select((target as Element).closest<HTMLElement | SVGElement>('[data-id]')?.dataset['id']))
  const sorts = [...document.querySelectorAll<HTMLButtonElement>('.ground-sort button')]
  for (const button of sorts) button.onclick = () => {
    sort = button.dataset['sort'] as Sort
    for (const other of sorts) other.ariaPressed = String(other === button)
    // It goes to the first one once, when asked. After that the choice stays through every report.
    const [longest] = ordered()
    if (sort !== 'speed' && longest && !longest.stale && lengthOf(longest) !== undefined) selected = longest.aircraftId
    draw()
    byId('planes').scrollTop = 0
  }

  // ---------------------------------------------------------------- the server
  let pretended: boolean | undefined
  const onHidden = new Set<() => void>(), tellHidden = (): void => { for (const fn of onHidden) fn() }
  document.addEventListener('visibilitychange', tellHidden)
  const page: Page = {
    get hidden() { return pretended ?? document.hidden },
    onChange(fn) { onHidden.add(fn); return () => { onHidden.delete(fn) } },
  }
  function look(): void {
    if (page.hidden) return
    update()
    drawMessages()
    nextInfoAt = Math.min(nextInfoAt, clock.now() + INFO_MS) // a held server sets the page's clock back once
    if (clock.now() >= nextInfoAt) void askInfo()
  }
  function tick(): void { look(); clock.setTimer(tick, TICK_MS) }

  // A model can bring its own type, with its size, so both pages know the same ones.
  let hasCatalog = false
  async function loadCatalog(): Promise<void> {
    try {
      const { aircraft } = await api.visuals()
      store.set({ catalog: createCatalog(aircraft.flatMap(({ catalog }): CatalogType[] => (catalog ? [catalog] : []))) })
      hasCatalog = true
      draw()
    } catch (error) {
      console.error('Cannot read the list of models. Trying again.', error)
      clock.setTimer(() => void loadCatalog(), AGAIN_MS)
    }
  }

  let isTested = false
  const stream = createStreamClient({
    store, clock, page,
    open(url, on) {
      const source = new EventSource(url)
      source.onmessage = ({ data }: MessageEvent<string>) => {
        on.message(data)
        // Only a server in development mode says which version its visuals have.
        if (!isTested && data.includes('"visualsVersion":')) { isTested = true; void showTests() }
      }
      source.onerror = on.failed
      return source
    },
    observe(serverNow, held) {
      if (!held) clock.observe(serverNow)
      else if (!clock.held) clock.hold(serverNow)
    },
  })
  // Told after every message, when the time of the last one is known; 'traffic' comes before that.
  store.on('connection', () => { if (!page.hidden) { update(); drawCredits() } })
  page.onChange(look)
  void loadCatalog()
  tick()
  stream.start()

  async function showTests(): Promise<void> {
    const { createPageClock, until } = await import('./testing/time.ts')
    window.viewerTest = {
      page: 'ground',
      ready: until(time, 30_000, () => (!store.state.live ? 'the first traffic' : !hasCatalog ? 'the list of models' : !bulletins ? 'broadcasts and links' : undefined)),
      clock: createPageClock({ clock, time, devClock: createDevClock(askFor), stream: () => store.state, holdLoop() {}, frame() {} }), // it draws when something changes, not in frames
      setHidden(hidden) { pretended = hidden; tellHidden() },
    }
  }
}

// A server that is just starting, or gone for a moment, is asked again.
async function begin(): Promise<void> {
  let airport: AirportReply
  try { airport = await api.airport() } catch (error) {
    console.error('The airport cannot be read. Trying again.', error)
    setTimeout(() => void begin(), AGAIN_MS)
    return
  }
  start(airport)
}
void begin()
