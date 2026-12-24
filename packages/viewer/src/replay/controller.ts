// A replay is a second source for the same store. This is the only writer of `state.replay` and `state.replayed`.
// Frames become flights through decodeHistoryFrame in packages/model.
import { clipBounds } from '@msp-live/engine/shared'
import type { AircraftId, Counts, HistoryIndex, HistoryRange, Movement, Ms } from '@msp-live/model'
import { decodeHistoryFrame, frameIndexAt } from '@msp-live/model'
import type { Api, Simulation } from '../api.ts'
import type { ReplayClock } from '../state/clock.ts'
import type { ReplayState, Store, Traffic } from '../state/store.ts'

export const RATES = [1, 10, 30, 60] as const
const MIN = 60_000
const PIECE_MS = 30 * MIN              // asked for at a time, on the half hours
const BEFORE_MS = 2 * MIN              // what a seek rebuilds
const GAP_MS = MIN                     // a picture older than this says nothing about now: the sky is empty
const HOUR = 60 * MIN
const WORTH_IT = 5                     // movements in three hours, or their busiest hour is not offered
const FROM_END_MS = 30 * MIN           // where a replay opens, and where play begins again at the end

export interface OpenReplay {
  at?: Ms                              // default: startOf(index)
  rate?: number                        // default 30, or 1 with `flight`
  playing?: boolean                    // default true
  simulation?: Simulation
  flight?: Movement                    // limits it to that flight's clip
}

/** The simulated rush, as every offer opens it. */
export const RUSH: OpenReplay = { simulation: 'rush', rate: 10 }

/** Enough to put a replay back exactly as it was. */
export interface ReplayPlace { simulation?: Simulation; flight?: Movement; at: Ms; rate: number; playing: boolean }

export interface Replay {
  /** False: nothing is recorded there. Undefined: something newer was asked for meanwhile, which is no failure. Rejects
   * when the server cannot be asked. In all three cases what is on screen stays. */
  open(options?: OpenReplay): Promise<boolean | undefined>
  seek(at: Ms, playing?: boolean): Promise<void>
  setRate(rate: number): void
  setPlaying(playing: boolean): void   // playing again at the end starts 30 min back
  close(): void                        // back to live at once
  place(): ReplayPlace | undefined
  /** Called by the frame, first thing: moves the playhead and puts the frame that is due into the store. */
  step(): void
}

interface Piece { range?: HistoryRange; loaded: Promise<void> }
interface Recording { simulation?: Simulation; index: HistoryIndex; from: Ms; to: Ms; pieces: Map<Ms, Piece> } // from, to: of the whole recording, not of a clip

const pieceOf = (t: Ms): Ms => Math.floor(t / PIECE_MS) * PIECE_MS
const clamped = (t: Ms, from: Ms, to: Ms): Ms => Math.max(from, Math.min(to, t))

export function createReplay({ store, clock, api, restarted = () => {} }: {
  store: Store; clock: ReplayClock; api: Pick<Api, 'historyIndex' | 'history'>
  /** The picture begins anew: at opening, at a seek, and back at live. `before` are the frames of the two minutes before
   * it, oldest first, for the trails. They do not go through the store, where an aircraft that is not in one of them yet
   * would lose its selection. */
  restarted?(before: readonly Traffic[]): void
}): Replay {
  let recording: Recording | undefined
  let opens = 0, moves = 0             // numbers: only the newest may go on. An open that comes to nothing must not stop a seek
  let onScreen: { frame: HistoryRange['frames'][number] | undefined } | undefined

  // ---------------------------------------------------------------- pieces

  function load({ simulation, pieces }: Recording, start: Ms): Promise<void> {
    const known = pieces.get(start)
    if (known) return known.loaded
    const piece: Piece = {
      loaded: api.history(start, start + PIECE_MS - 1, simulation).then(
        (range) => { piece.range = range }, (error: unknown) => { pieces.delete(start); throw error }),
    }
    pieces.set(start, piece)
    return piece.loaded
  }
  const loadAll = async (from: Recording, times: readonly Ms[]): Promise<void> => {
    await Promise.all([...new Set(times.map((t) => pieceOf(clamped(t, from.from, from.to))))].map((start) => load(from, start)))
  }
  // Failing is no harm yet. It is tried again a minute later on the playhead's clock, and at the latest when it gets there.
  function loadAhead(from: Recording, at: Ms): void {
    const times = [at + PIECE_MS]
    // The server forgets made-up traffic after half an hour, and would then make other traffic.
    if (from.simulation) for (let t = from.from; t < from.to + PIECE_MS; t += PIECE_MS) times.push(t)
    loadAll(from, times).catch(() => {})
  }
  const has = ({ pieces, from, to }: Recording, at: Ms): boolean => pieces.get(pieceOf(clamped(at, from, to)))?.range !== undefined

  // ---------------------------------------------------------------- pictures

  type Found = { range: HistoryRange; index: number }
  const isOf = (found: Found | undefined): HistoryRange['frames'][number] | undefined => found?.range.frames[found.index]
  /** The newest frame at `at`, unless it is too old. */
  function find({ pieces }: Recording, at: Ms): Found | undefined {
    for (const start of [pieceOf(at), pieceOf(at) - PIECE_MS]) {
      const range = pieces.get(start)?.range, index = range ? frameIndexAt(range, at) : -1
      if (range && index >= 0) return at - range.frames[index]!.t < GAP_MS ? { range, index } : undefined
    }
    return undefined
  }
  /** From `at` on, the first moment at which the recording has this aircraft. It is not at the first report itself: that is
   * between two frames, or is written down with a delay. */
  async function firstWith(id: AircraftId, from: Recording, at: Ms, until: Ms): Promise<Ms | undefined> {
    const isIn = (found: Found | undefined): boolean => found !== undefined && decodeHistoryFrame(found.range, found.index).flights.some(({ aircraftId }) => aircraftId === id)
    await loadAll(from, [at - BEFORE_MS, at])
    if (isIn(find(from, at))) return at
    for (let start = pieceOf(at); start <= until; start += PIECE_MS) {
      await load(from, start)
      const range = from.pieces.get(start)?.range, index = range?.frames.findIndex(({ t }, index) => t > at && t <= until && isIn({ range, index })) ?? -1
      if (range && index >= 0) return range.frames[index]!.t
    }
    return undefined
  }
  function trafficOf(found: Found | undefined, at: Ms, from: Recording): Traffic {
    const counts: Counts = { arriving: 0, departing: 0, ground: 0, passing: 0, vehicle: 0 }, frame = isOf(found)
    if (!found || !frame) return { kind: 'replay', simulated: isMadeUp(from), at, flights: new Map(), counts, runwaysInUse: [] }
    const { flights, runwaysInUse } = decodeHistoryFrame(found.range, found.index)
    for (const { role } of flights) counts[role.value]++
    return { kind: 'replay', simulated: frame.simulated, at: frame.t, flights: new Map(flights.map((flight) => [flight.aircraftId, flight])), counts, runwaysInUse }
  }
  function framesBefore(from: Recording, at: Ms, shown: Found | undefined): Traffic[] {
    const before: Traffic[] = []
    for (const start of new Set([pieceOf(at - BEFORE_MS), pieceOf(at)])) {
      const range = from.pieces.get(start)?.range
      range?.frames.forEach((frame, index) => { if (frame.t >= at - BEFORE_MS && frame.t <= at && frame !== isOf(shown)) before.push(trafficOf({ range, index }, at, from)) })
    }
    return before
  }

  // ---------------------------------------------------------------- the playhead

  /** The picture at `at`, with nothing left of the one before. */
  function show(from: Recording, replay: ReplayState): void {
    const { at, rate, playing } = replay, found = find(from, at)
    recording = from
    onScreen = { frame: isOf(found) }
    clock.set(at, rate, playing)
    restarted(framesBefore(from, at, found))
    store.set({ replay: { ...replay, loading: false }, replayed: trafficOf(found, at, from) })
    loadAhead(from, at)
  }
  async function go(at: Ms, playing: boolean): Promise<void> {
    const mine = ++moves, from = recording, { replay } = store.state
    if (!from || !replay) return
    at = clamped(at, replay.from, replay.to)
    clock.set(at, replay.rate, false)
    onScreen = undefined
    restarted([])
    store.set({ replay: { ...replay, at, playing, atEnd: false, loading: true }, replayed: undefined })
    let failed = false
    try { await loadAll(from, [at - BEFORE_MS, at]) } catch { failed = true }
    const now = store.state.replay     // its speed may have been changed meanwhile, and whether it plays
    if (mine !== moves || recording !== from || !now) return
    // Without traffic, and not even an empty sky: that is how the timeline knows. Play tries again.
    if (failed) store.set({ replay: { ...now, playing: false, loading: false } })
    else show(from, now)
  }

  return {
    async open({ simulation, flight, rate = flight ? 1 : 30, playing = true, at } = {}) {
      const mine = ++opens, index = await api.historyIndex(simulation), { from, to } = index
      if (mine !== opens) return undefined
      if (index.frames === 0 || from === undefined || to === undefined) return false
      if (flight && (flight.t < from || flight.t > to)) return false
      const next: Recording = { index, from, to, pieces: new Map(), ...(simulation ? { simulation } : {}) }
      const clip = flight ? clipBounds(flight) : { from, to }, last = Math.min(to, clip.to)
      let first = Math.max(from, clip.from)
      if (flight) {
        const wanted = Math.max(from, clipStart(flight)), found = await firstWith(flight.aircraftId, next, wanted, last)
        if (mine !== opens) return undefined
        if (found === undefined) return false
        if (found > wanted) first = found // nothing to see before it, for a seek either
      }
      const { live } = store.state, quietNow = !live || live.counts.arriving + live.counts.departing === 0
      const start = clamped(at ?? (flight ? clipStart(flight) : simulation ? from : startOf(index, quietNow)), first, last)
      await loadAll(next, [start - BEFORE_MS, start])
      if (mine !== opens) return undefined
      show(next, { index, from: first, to: last, at: start, rate, playing, atEnd: false, loading: false, ...(simulation ? { simulation } : {}), ...(flight ? { flight } : {}) })
      return true
    },
    seek(at, playing = store.state.replay?.playing ?? false) {
      opens++
      return go(at, playing)
    },
    setRate(rate) {
      const { replay } = store.state
      if (!replay) return
      clock.set(clock.now(), rate, clock.playing)
      store.set({ replay: { ...replay, rate } })
    },
    setPlaying(playing) {
      const { replay } = store.state
      if (!replay) return
      if (playing && replay.atEnd) return void go(replay.to - FROM_END_MS, true)
      clock.set(clock.now(), replay.rate, playing && !replay.loading)
      store.set({ replay: { ...replay, playing } })
    },
    close() {
      opens++
      if (!store.state.replay) return
      recording = onScreen = undefined
      restarted([])
      store.set({ replay: undefined, replayed: undefined })
    },
    place() {
      const { replay } = store.state
      if (!replay) return undefined
      const { simulation, flight, at, rate, playing } = replay
      return { at, rate, playing, ...(simulation ? { simulation } : {}), ...(flight ? { flight } : {}) }
    },
    step() {
      const { replay } = store.state
      if (!recording || !replay?.playing || replay.loading) return
      const at = Math.min(replay.to, clock.now()), atEnd = clock.now() >= replay.to
      // The next piece has not come in time, or the tab was hidden while the clock went on.
      if (!has(recording, at)) return void go(at, true)
      if (atEnd) clock.set(at, replay.rate, false)
      const found = find(recording, at), isNew = !onScreen || onScreen.frame !== isOf(found)
      if (isNew) onScreen = { frame: isOf(found) }
      store.set({ replay: { ...replay, at, atEnd, playing: !atEnd }, ...(isNew ? { replayed: trafficOf(found, at, recording) } : {}) })
      if (Math.floor(at / MIN) !== Math.floor(replay.at / MIN)) loadAhead(recording, at)
    },
  }
}

// ---- rules, tested alone

/** Whether the traffic of a replay is made up. While there is no frame, the recording says it: made-up traffic must not be
 * called real for that moment either. */
export const isMadeUp = ({ simulation, index }: Pick<ReplayState, 'simulation' | 'index'>, frame?: { simulated: boolean }): boolean =>
  simulation !== undefined || (frame ? frame.simulated : index.simulatedFrames > 0)

export interface BusyHour { from: Ms; to: Ms; movements: number }
/** The busiest hour in the last three, or undefined when nothing moved. */
export function busiestHour(index: HistoryIndex): BusyHour | undefined {
  const { to = 0 } = index, buckets = index.buckets.filter(({ t }) => t >= to - 3 * HOUR)
  let best: BusyHour | undefined
  for (const { t: from } of buckets) {
    const movements = buckets.filter(({ t }) => t >= from && t < from + HOUR).reduce((sum, { arrivals, departures }) => sum + arrivals + departures, 0)
    if (movements > (best?.movements ?? 0)) best = { from, to: Math.min(from + HOUR, to), movements }
  }
  return best
}
/** Where a replay opens: 30 min back, or the busiest hour when nothing is arriving or departing now. */
export function startOf(index: HistoryIndex, quietNow: boolean): Ms {
  const { to = index.serverNow, from = to } = index, busy = quietNow ? busiestHour(index) : undefined
  return Math.max(from, busy?.from ?? to - FROM_END_MS)
}
/** Where a clip opens: 90 s before a landing, 33 s before a take-off, the start of a partial departure. Never before
 * clipBounds(flight).from. */
export function clipStart(flight: Movement): Ms {
  const { from } = clipBounds(flight), { t, direction, partial } = flight
  if (direction === 'departure') return partial ? from : Math.max(from, t - 33_000)
  return Math.max(from, t - 90_000)
}

export interface QuietOffer { kind: 'busy-hour' | 'simulated-rush'; open: OpenReplay; text: string; button: string }
/** What to offer when no one is arriving or departing. The rush only in the pack's quiet hours. `button` is without
 * times, which need the time zone: the chip adds those of the busiest hour. */
export function quietOffer(index: HistoryIndex | undefined, movingNow: number, localMinutes: number, quiet: { from: string; to: string }): QuietOffer | undefined {
  if (movingNow > 0) return undefined
  const busy = index && index.movements3h >= WORTH_IT ? busiestHour(index) : undefined
  if (busy) return { kind: 'busy-hour', open: { at: busy.from, rate: 30 }, text: 'Quiet right now.', button: 'Replay the busiest recent hour' }
  const [from, to] = [quiet.from, quiet.to].map((time) => { const [hours = 0, minutes = 0] = time.split(':').map(Number); return hours * 60 + minutes }) as [number, number]
  const isQuiet = from <= to ? localMinutes >= from && localMinutes < to : localMinutes >= from || localMinutes < to
  return isQuiet ? { kind: 'simulated-rush', open: RUSH, text: 'Quiet hours – few movements overnight', button: 'Simulated rush (synthetic)' } : undefined
}
