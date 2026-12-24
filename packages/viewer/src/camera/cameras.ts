// The three cameras as the page has them: their buttons and keys, and the keys, clicks and wheel that end them.
import { byId } from '../ui/elements.ts'
import type { PageActions } from '../ui/keyboard.ts'
import type { SessionInput } from './session.ts'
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

// Before the listeners of the controls and the map. An event that ends a camera does nothing else, and neither does the rest of
// the same click: it would select an aircraft, or take the focus.
function endByHand(studio: Studio): void {
  const hudToggle = byId('hudToggle'), scene = byId('scene')
  let inEndingClick = false
  const swallow = (event: Event): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const hear = (event: Event, input: SessionInput): boolean => {
    const ends = studio.film !== undefined && !hudToggle.contains(event.target as Node) && studio.handleInput(input)
    if (ends) swallow(event)
    return ends
  }
  const onMap = ({ target }: Event): boolean => scene.contains(target as Node)
  addEventListener('keydown', (event) => {
    if (studio.film && event.repeat) return swallow(event) // held down, a key would start and end it by turns
    hear(event, { kind: 'key', key: event.key, withModifier: event.ctrlKey || event.altKey || event.metaKey })
  }, true)
  addEventListener('pointerdown', (event) => { inEndingClick = hear(event, { kind: 'click', onMap: onMap(event) }) }, true)
  addEventListener('wheel', (event) => { hear(event, { kind: 'wheel', onMap: onMap(event) }) }, { capture: true, passive: false })
  for (const rest of ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) addEventListener(rest, (event) => { if (inEndingClick) swallow(event) }, true)
}
