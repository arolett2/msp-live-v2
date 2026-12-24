// What Arrival Cam and Takeoff Cam have in common: the button, choosing whom to film, the offers when there is nobody,
// waiting for the next one, and a film in a replay of its own. Each of the two only says how it differs.
import type { AircraftId, AirportPack, Direction, Flight, Movement, Ms } from '@msp-live/model'
import type { Parts } from '../parts.ts'
import { RUSH } from '../replay/controller.ts'
import type { OpenReplay, Replay } from '../replay/controller.ts'
import { isShown } from '../state/filters.ts'
import type { Store } from '../state/store.ts'
import { byId, setText } from '../ui/elements.ts'
import { showOffers } from '../ui/offer.ts'
import type { Offer, OfferId } from './arrival.ts'
import type { Film, Runner, Studio } from './studio.ts'

export interface Choice { aircraftId: AircraftId; runway: string }
type Choose = (flights: Iterable<Flight>, pack: AirportPack, now: Ms, options: { allowed(flight: Flight): boolean; only?: AircraftId }) => Choice | undefined

export interface SubjectCameraRules {
  camera: 'arrival' | 'takeoff'
  direction: Direction                 // of the recorded movements it films, and of the simulation
  button: string                       // its id
  waitsFor: string                     // the button's title meanwhile: 'Waiting for the next arrival within 25 nm'
  choose: Choose
  prefersSelected: boolean             // the selected aircraft first, if it can be filmed
  offers(last: Movement | undefined, now: Ms, pack: AirportPack): Offer[]
  /** Said above the offers. */
  nobody(store: Pick<Store, 'state' | 'shown'>, now: Ms): string
  /** Where its replay of a recorded movement opens, and until when the aircraft may still come into the picture. */
  replayFrom(last: Movement): Ms
  replayUntil(last: Movement): Ms
  /** Where a clip of the flight search is moved to before it is filmed. */
  clipFrom(flight: Movement): Ms
  nothingShown: string                 // 'That replay did not show an arrival'
  /** Films it: `aim` at once, and the first `cut` in the first `step`, when the aircraft has its place. */
  run(film: Film, choice: Choice, parts: CameraParts): Runner
}

export interface SubjectCamera {
  /** The button and the key: starts, ends, or stops waiting. */
  toggle(): Promise<void>
  stopWaiting(): void
  /** Films the clip that is open. False: its recording does not show enough. The clip plays on. */
  filmClip(): Promise<boolean>
}

export type CameraParts = Pick<Parts, 'store' | 'clock' | 'shown'> & { replay: Replay; studio: Studio }

const GIVES_UP_MS = 15_000, LOOK_MS = 250, WATCH_MS = 1000, SAID_MS = 2500

/** `starting` is called when this camera is asked for or begins: no other one goes on waiting. */
export function createSubjectCamera(parts: CameraParts, rules: SubjectCameraRules, starting: () => void): SubjectCamera {
  const { store, clock, shown, replay, studio } = parts
  const { pack } = store.state, button = byId(rules.button), label = button.querySelector('span')!, usual = { label: label.textContent, title: button.title }
  let waiting = false, stopTimer = (): void => {}

  // ---------------------------------------------------------------- the button

  const draw = (): void => {
    button.dataset['state'] = store.state.film?.camera === rules.camera ? 'running' : waiting ? 'watching' : 'idle'
    setText(label, waiting ? 'Watching…' : usual.label)
    button.title = waiting ? `${rules.waitsFor}; it starts by itself (the button or its key again to cancel)` : usual.title
  }
  store.on('film', draw)
  draw()

  // ---------------------------------------------------------------- whom

  /** `freely`: made-up traffic, or one asked for by name. The filters are for a choice among many. */
  const choose = (options: { only?: AircraftId; freely?: boolean } = {}): Choice | undefined => {
    const { ui: { filters, selected }, catalog } = store.state, { only, freely } = options
    return rules.choose(store.shown?.flights.values() ?? [], pack, shown.now(), { allowed: (flight) => freely === true || isShown(flight, filters, catalog, selected), ...(only === undefined ? {} : { only }) })
  }
  const best = (): Choice | undefined => {
    const { selected } = store.state.ui
    return (rules.prefersSelected && selected !== undefined ? choose({ only: selected }) : undefined) ?? choose()
  }

  // ---------------------------------------------------------------- filming

  const begin = (options: { replay?: ReturnType<Replay['place']> } = {}): Promise<Film> => {
    starting()
    return studio.begin(rules.camera, { letterbox: false, ...options })
  }
  const roll = (film: Film, choice: Choice): void => {
    if (film.over) return
    film.run(rules.run(film, choice, parts))
    // Gone since it was chosen. A film of nobody would never end.
    if (!film.subject) film.finish('nothing-shown', rules.nobody(store, shown.now()), SAID_MS)
  }

  async function filmReplay(options: OpenReplay, only: AircraftId | undefined, until: Ms): Promise<void> {
    const film = await begin() // it remembers what was there before the replay opens
    const nothing = (): void => film.finish('nothing-shown', rules.nothingShown, SAID_MS)
    if (!await film.openReplay(options).catch(() => false)) return nothing()
    if (options.simulation) film.badge({ text: `SIMULATED ${rules.direction.toUpperCase()}`, simulated: true })
    let waited = 0, lookIn = 0
    film.run({
      step({ now, realElapsedMs }) {
        waited += realElapsedMs
        if ((lookIn -= realElapsedMs) > 0) return
        lookIn = LOOK_MS
        const choice = choose(only === undefined ? { freely: true } : { only })
        if (choice) roll(film, choice)
        // Its clock stands still at its end, which may be before `until`.
        else if (waited >= GIVES_UP_MS && (now >= until || store.state.replay?.atEnd)) nothing()
      },
      words: () => undefined,
    })
  }

  // ---------------------------------------------------------------- waiting, and the offers

  function stopWaiting(): void {
    waiting = false
    stopTimer()
    draw()
  }
  function wait(): void {
    starting()
    waiting = true
    draw()
    const look = (): void => {
      stopTimer = clock.setTimer(look, WATCH_MS)
      // Not over something that is being read, nor in a replay, whose arrivals are not the next ones.
      if (store.state.film || store.state.replay || !byId('help').hidden || document.querySelector('dialog[open]')) return
      const choice = choose()
      if (choice) void begin().then((film) => roll(film, choice)) // which also ends the wait
    }
    stopTimer = clock.setTimer(look, WATCH_MS)
  }
  function offer(): void {
    const last = store.state.history?.[rules.direction === 'arrival' ? 'lastPlayableArrival' : 'lastPlayableDeparture']
    const take: Record<OfferId, () => void> = {
      'last-recorded': () => { if (last) void filmReplay({ at: rules.replayFrom(last), rate: 1 }, last.aircraftId, rules.replayUntil(last)) },
      simulated: () => void filmReplay({ simulation: rules.direction, rate: 1 }, undefined, 0),
      watch: wait,
      'simulated-rush': () => void replay.open(RUSH),
    }
    store.setUi({ popover: undefined }) // asked twice: the focus goes back to the button first
    showOffers(store, rules.nobody(store, shown.now()), rules.offers(last, clock.now(), pack), (id) => take[id]())
  }

  return {
    stopWaiting,
    async toggle() {
      if (waiting) return stopWaiting()
      starting()
      // Until then the last film's replay may be on screen, and whom it shows is not here to be filmed.
      if (studio.restoring) await studio.settled()
      const { film } = studio
      if (film && store.state.film?.camera === rules.camera) return film.end('left')
      let choice = film?.inOwnReplay ? undefined : best()
      if (film && !choice) {           // whom it films, or whom not, is about the viewer's own traffic
        await film.end('replaced')
        choice = best()
      }
      if (choice) roll(await begin(), choice)
      else offer()
    },
    async filmClip() {
      if (studio.restoring) await studio.settled()
      const before = replay.place(), flight = before?.flight
      if (!flight || store.state.film) return false
      replay.setRate(1)
      await replay.seek(rules.clipFrom(flight), true)
      if (store.state.replay?.flight?.id !== flight.id) return true // left meanwhile: nothing to say about it
      const choice = choose({ only: flight.aircraftId })
      if (choice) roll(await begin({ replay: before }), choice)
      return choice !== undefined
    },
  }
}
