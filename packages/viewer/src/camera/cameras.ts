// The three cameras as the page has them: their buttons and keys, and the keys, clicks and wheel that end them.
import { byId } from '../ui/elements.ts'
import type { PageActions } from '../ui/keyboard.ts'
import { HAND_EVENTS, createHand } from './by-hand.ts'
import type { HandEvent } from './by-hand.ts'
import { HEARD, createEnding } from './ending.ts'
import { createStudio } from './studio.ts'
import type { Studio, StudioParts } from './studio.ts'
import { createSubjectCamera } from './subject-camera.ts'
import type { SubjectCamera, SubjectCameraRules } from './subject-camera.ts'
import { arrivalRules } from './run-arrival.ts'
import { takeoffRules } from './run-takeoff.ts'
import { runTour } from './run-tour.ts'

export interface Cameras extends Required<Pick<PageActions, 'tour' | 'arrival' | 'takeoff'>> {
  studio: Studio
  /** Films the open clip. False: there is not enough of it to film, and it plays on. */
  filmClip(): Promise<boolean>
}

/** After startPicking and startKeyboard: they look at the same events first. */
export function startCameras(parts: StudioParts): Cameras {
  const { store } = parts, studio = createStudio(parts), kit = { ...parts, studio }
  const stopWaiting = (): void => { for (const one of [arrival, takeoff]) one.stopWaiting() }
  const cameraFor = (rules: SubjectCameraRules): SubjectCamera => createSubjectCamera(kit, rules, stopWaiting)
  const arrival = cameraFor(arrivalRules), takeoff = cameraFor(takeoffRules)
  // What goes wrong on the way is said, and takes no camera with it.
  const run = (what: () => Promise<unknown>) => (): void => { what().catch((error: unknown) => console.error('The camera could not start.', error)) }

  endByHand(studio)
  return {
    studio,
    arrival: run(arrival.toggle),
    takeoff: run(takeoff.toggle),
    tour: run(async () => {
      stopWaiting()
      if (store.state.film?.camera === 'tour') return studio.film?.end('left')
      const film = await studio.begin('tour', { letterbox: true })
      film.closeReplay()               // it shows the airport as it is now
      if (!film.over) film.run(runTour(film, kit))
    }),
    filmClip: () => (store.state.replay?.flight?.direction === 'departure' ? takeoff : arrival).filmClip(),
  }
}

// Before the listeners of the controls and the map.
function endByHand(studio: Studio): void {
  const hudToggle = byId('hudToggle'), scene = byId('scene'), notice = byId('drawing')
  const isSwallowed = createEnding({
    get filming() { return studio.film !== undefined },
    get restoring() { return studio.restoring },
    handleInput: studio.handleInput,
  })
  const isForHand = createHand(studio.looker)
  for (const type of [...HEARD, ...HAND_EVENTS]) {
    addEventListener(type, (event) => {
      const target = event.target as Node, { type, timeStamp } = event
      if (notice.contains(target)) return // the picture has stopped, and with it the camera
      const heard = { type, timeStamp, onMap: scene.contains(target), onHudToggle: hudToggle.contains(target) }
      const more = event instanceof KeyboardEvent ? { key: event.key, repeat: event.repeat, withModifier: event.ctrlKey || event.altKey || event.metaKey } : { detail: (event as UIEvent).detail }
      if (!isForHand({ ...heard, ...handOf(event) }) && !isSwallowed({ ...heard, ...more })) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }, { capture: true, passive: false })
  }
}

const WHEEL_PX = [1, 16, 400]          // for a wheel that counts in pixels, lines or pages
function handOf(event: Event): Partial<HandEvent> {
  if (event instanceof WheelEvent) return { turnedPx: event.deltaY * (WHEEL_PX[event.deltaMode] ?? 1), pinched: event.ctrlKey }
  if (event instanceof PointerEvent) return { pointerId: event.pointerId, x: event.clientX, y: event.clientY, detail: event.detail } // a click is one too
  return event instanceof MouseEvent ? { detail: event.detail } : {}
}
