// The bar under the map while a replay is open, and the badge that says it is one. The badge stays when the controls are
// hidden, so that a replay is never taken for live traffic.
import type { Clock, Ms } from '@msp-live/model'
import { localTimeWords } from '@msp-live/model'
import { isMadeUp } from '../replay/controller.ts'
import type { Replay } from '../replay/controller.ts'
import type { ReplayState, Store } from '../state/store.ts'
import { byId, setText, setTitle } from './elements.ts'

export interface TimelineParts { store: Store; clock: Clock; replay: Replay }

const REFRESH_MS = 200
const MIN = 60_000, BAR_MS = 10 * MIN  // a bucket of the history index
const KEYS: Record<string, Ms> = { ArrowLeft: -MIN, ArrowRight: MIN, PageUp: -10 * MIN, PageDown: 10 * MIN }
const MARKS_MIN = [1, 2, 5, 10, 20, 30, 60, 120, 180, 240, 360]
const MARK_PX = 52                     // room for '12:00'
const COLOURS = { aircraft: 'rgba(159,196,232,0.18)', arrival: '#5fe08a', departure: '#ff7ad9', partial: '#9aa7b7', playhead: '#ffd24a', mark: 'rgba(235,240,246,0.85)' }

export function startTimeline({ store, clock, replay }: TimelineParts): void {
  const box = byId('timeline'), badge = byId('replayBadge'), play = byId('tlPlay'), time = byId('tlTime'), range = byId('tlRange'), canvas = byId<HTMLCanvasElement>('tlHist')
  const button = byId('btnReplay'), key = box.querySelector<HTMLElement>('.tl-key')!, rates = [...document.querySelectorAll<HTMLButtonElement>('#tlRates button[data-rate]')]
  const { timeZone } = store.state.pack, zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
  const zoneName = (t: Ms): string => zone.formatToParts(t).find(({ type }) => type === 'timeZoneName')?.value ?? ''
  let dragged: Ms | undefined          // where the pointer holds the playhead

  // ---------------------------------------------------------------- drawing

  function drawBars({ from, to, at, index, flight }: ReplayState): void {
    const { clientWidth: width, clientHeight: height } = canvas, scale = devicePixelRatio || 1, pen = canvas.getContext('2d')
    if (!pen || width === 0) return
    const wide = Math.round(width * scale), high = Math.round(height * scale)
    if (canvas.width !== wide || canvas.height !== high) Object.assign(canvas, { width: wide, height: high })
    pen.setTransform(scale, 0, 0, scale, 0, 0)
    pen.clearRect(0, 0, width, height)
    const span = Math.max(1, to - from), x = (t: Ms): number => ((t - from) / span) * width

    // A clip shows its one movement instead of the bars.
    const buckets = flight ? [] : index.buckets.filter(({ t }) => t + BAR_MS > from && t <= to), barWidth = Math.max(1, x(from + BAR_MS) - 1)
    const most = Math.max(4, ...buckets.map(({ arrivals, departures }) => arrivals + departures)), mostAircraft = Math.max(10, ...buckets.map(({ aircraft = 0 }) => aircraft))
    for (const { t, arrivals, departures, aircraft = 0 } of buckets) {
      const bar = (colour: string, from: number, tall: number): void => { pen.fillStyle = colour; pen.fillRect(x(t), height - from - tall, barWidth, tall) }
      const arriving = (arrivals / most) * (height - 6)
      bar(COLOURS.aircraft, 0, (aircraft / mostAircraft) * (height - 4))
      bar(COLOURS.arrival, 0, arriving)
      bar(COLOURS.departure, arriving, (departures / most) * (height - 6))
    }
    const every = (MARKS_MIN.find((minutes) => x(from + minutes * MIN) >= MARK_PX) ?? MARKS_MIN.at(-1)!) * MIN, marks: Ms[] = []
    for (let t = Math.ceil(from / every) * every; t <= to; t += every) marks.push(t)
    pen.fillStyle = COLOURS.mark
    pen.font = '9px system-ui, sans-serif'
    Object.assign(pen, { shadowColor: '#000', shadowBlur: 3 * scale }) // to be read over the bars
    for (const t of marks) {
      const words = localTimeWords(t, timeZone, 'clock'), room = x(t) + 3 + pen.measureText(words).width <= width
      pen.fillRect(Math.round(x(t)), 0, 1, height)
      if (room) pen.fillText(words, Math.round(x(t)) + 3, 9)
    }
    pen.shadowBlur = 0
    if (flight) {
      pen.fillStyle = flight.partial ? COLOURS.partial : COLOURS[flight.direction]
      pen.fillRect(x(flight.t) - 1, 1, 3, height - 2)
    }
    const head = x(dragged ?? at)
    pen.fillStyle = COLOURS.playhead
    pen.fillRect(Math.round(head) - 1, 0, 2, height)
    pen.beginPath()
    pen.moveTo(head - 5, 0); pen.lineTo(head + 5, 0); pen.lineTo(head, 6)
    pen.fill()
    const sum = (of: 'arrivals' | 'departures'): string => String(buckets.reduce((total, bucket) => total + bucket[of], 0))
    Object.assign(canvas.dataset, {
      buckets: JSON.stringify(buckets.map(({ t, arrivals, departures, aircraft = 0 }) => [t, arrivals, departures, aircraft])),
      marks: JSON.stringify(marks), arrivals: sum('arrivals'), departures: sum('departures'),
    })
  }

  let drawn: ReplayState | undefined
  function draw(): void {
    const { replay: state, replayed } = store.state
    box.hidden = badge.hidden = !state
    button.ariaPressed = String(state !== undefined)
    drawn = state
    if (!state) { dragged = undefined; return }
    const { from, to, at, rate, playing, loading, atEnd, flight } = state, t = dragged ?? at, made = isMadeUp(state, replayed)
    Object.assign(box.dataset, { from, to, at, rate, playing, loading })
    setText(play, playing ? '❚❚' : '▶')
    play.ariaLabel = playing ? 'Pause' : 'Play'
    for (const one of rates) one.ariaPressed = String(Number(one.dataset['rate']) === rate)
    key.hidden = flight !== undefined

    const words = `${localTimeWords(t, timeZone, 'clock')} ${zoneName(t)}`, exact = flight ? `${localTimeWords(t, timeZone, 'clock-seconds')} ${zoneName(t)}` : words
    const missing = !replayed && !loading // the controller leaves no picture, not even an empty one, when a piece cannot be had
    setText(time, missing ? `${exact} · This section of the recording is unavailable.` : exact)
    setText(range, `${localTimeWords(from, timeZone, 'clock')}–${localTimeWords(to, timeZone, 'clock')}`)
    setText(badge, `${made ? 'SIMULATED REPLAY' : 'REPLAY'} · ${words} · ${playing ? `${rate}x` : 'paused'}${atEnd ? ' · end of recording' : ''}`)
    setTitle(badge, made ? 'A replay of made-up traffic. None of these aircraft are real.' : 'A replay of recorded traffic, not live.')
    badge.dataset['simulated'] = String(made)
    Object.assign(canvas, { ariaValueMin: String(from), ariaValueMax: String(to), ariaValueNow: String(t), ariaValueText: exact })
    drawBars(state)
  }

  // ---------------------------------------------------------------- the user's hand

  play.onclick = () => { if (store.state.replay) replay.setPlaying(!store.state.replay.playing) }
  byId('tlLive').onclick = () => replay.close()
  for (const one of rates) one.onclick = () => replay.setRate(Number(one.dataset['rate']))

  const under = ({ clientX }: PointerEvent, { from, to }: ReplayState): Ms => {
    const { left, width } = canvas.getBoundingClientRect()
    return from + Math.max(0, Math.min(1, (clientX - left) / width)) * (to - from)
  }
  const drag = (event: PointerEvent): void => {
    if (!store.state.replay) return
    dragged = under(event, store.state.replay)
    draw()
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    canvas.setPointerCapture(event.pointerId)
    drag(event)
  })
  canvas.addEventListener('pointermove', (event) => { if (dragged !== undefined) drag(event) })
  canvas.addEventListener('pointerup', (event) => {
    const { replay: state } = store.state
    if (dragged === undefined || !state) return
    dragged = undefined
    void replay.seek(under(event, state))
  })
  canvas.addEventListener('pointercancel', () => { dragged = undefined; draw() })
  canvas.addEventListener('keydown', (event) => {
    const { replay: state } = store.state, by = KEYS[event.key]
    if (!state || event.metaKey || event.ctrlKey || event.altKey) return
    if (by !== undefined) void replay.seek(state.at + by)
    else if (event.key === ' ') replay.setPlaying(!state.playing)
    else return
    event.preventDefault()
  })

  // The playhead moves in every frame, and is drawn five times a second. Everything else is drawn at once.
  store.on('replay', () => {
    const { replay: now } = store.state
    if (now && drawn && (['playing', 'rate', 'loading', 'index', 'flight'] as const).every((name) => now[name] === drawn![name])) return
    draw()
  })
  const refresh = (): void => {
    if (store.state.replay) draw()
    clock.setTimer(refresh, REFRESH_MS)
  }
  refresh()
}
