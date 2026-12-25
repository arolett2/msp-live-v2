// What is under the pointer, and what a click chooses. A pick draws the scene again and reads back from the graphics
// card, so they are few: one when the pointer comes to rest, some while it moves, none while the camera does.
import { Cartesian2, Cartesian3, ScreenSpaceEventHandler, ScreenSpaceEventType } from 'cesium'
import type { AircraftId, Flight, Ms } from '@msp-live/model'
import { altitudeWords, emergencyOf } from '@msp-live/model'
import type { Parts } from '../parts.ts'
import { emergencyWords } from '../state/details.ts'
import { GROUPS, nameOf } from '../state/list.ts'
import { selectAircraft } from '../state/selection.ts'
import { byId, make } from '../ui/elements.ts'
import type { PickId } from './layers.ts'

const CAMERA_STILL_MS = 80, POINTER_STILL_MS = 40, EVERY_MS = 150
const REACH_PX = 7                     // the width of the square that is looked at
const THROUGH = 5                      // things under a click, front to back
const FROM_POINTER_PX = 16, FROM_EDGE_PX = 8

export function startPicking({ store, clock, widget }: Pick<Parts, 'store' | 'clock' | 'widget'>): void {
  const { scene } = widget, { camera, canvas } = scene, tip = byId('tip')
  let pointer: { x: number; y: number } | undefined // in the window, while it is over the map
  let pending = false, isWarm = false, movedAt: Ms = 0, pickedAt: Ms = 0, cameraMovedAt: Ms = 0
  const place = new Cartesian3(), direction = new Cartesian3(), up = new Cartesian3()

  const idOf = (hit: unknown): AircraftId | undefined => {
    const id = (hit as { id?: Partial<PickId> } | undefined)?.id?.aircraftId
    return id !== undefined && store.shown?.flights.has(id) ? id : undefined
  }
  const onCanvas = ({ x, y }: { x: number; y: number }): Cartesian2 => { const { left, top } = canvas.getBoundingClientRect(); return new Cartesian2(x - left, y - top) }

  function hover(id: AircraftId | undefined): void {
    store.setUi({ hovered: id })
    canvas.style.cursor = id === undefined ? '' : 'pointer'
    const flight = id === undefined ? undefined : store.shown?.flights.get(id)
    tip.hidden = !flight || !pointer
    if (!flight || !pointer) {
      delete tip.dataset['id']
      return
    }
    tip.dataset['id'] = flight.aircraftId
    tip.replaceChildren(...wordsOf(flight))
    const { width, height } = tip.getBoundingClientRect(), fit = (at: number, size: number, end: number): string => `${Math.max(0, Math.min(at + FROM_POINTER_PX, end - size - FROM_EDGE_PX))}px`
    tip.style.left = fit(pointer.x, width, innerWidth)
    tip.style.top = fit(pointer.y, height, innerHeight)
  }

  // After the frame, for a pick is a frame of its own. Not a timer, because what counts is what has been drawn.
  scene.postRender.addEventListener(() => {
    const now = clock.now(), { ui: { following, hovered }, film } = store.state
    // Rounding moves a camera that stands still by less than this.
    if (Cartesian3.distance(place, camera.positionWC) > 1e-4 || Cartesian3.distance(direction, camera.directionWC) > 1e-9 || Cartesian3.distance(up, camera.upWC) > 1e-9) {
      Cartesian3.clone(camera.positionWC, place)
      Cartesian3.clone(camera.directionWC, direction)
      Cartesian3.clone(camera.upWC, up)
      cameraMovedAt = now
      if (!following) {                // the camera of Follow never stands still
        if (hovered !== undefined) hover(undefined)
        pending = pointer !== undefined
      }
    }
    if (hovered !== undefined && !store.shown?.flights.has(hovered)) hover(undefined)
    if (!isWarm && store.shown?.flights.size) {
      isWarm = true                    // the first pick prepares its shaders, which takes hundreds of milliseconds
      scene.pick(new Cartesian2(5, 5))
    }
    if (!pending || !pointer || film || (!following && now - cameraMovedAt < CAMERA_STILL_MS)) return
    if (now - movedAt < POINTER_STILL_MS && now - pickedAt < EVERY_MS) return
    pending = false
    pickedAt = now
    hover(idOf(scene.pick(onCanvas(pointer), REACH_PX, REACH_PX)))
  })

  canvas.addEventListener('pointermove', ({ clientX: x, clientY: y }) => {
    pointer = { x, y }
    movedAt = clock.now()
    pending = true
  }, { passive: true })
  canvas.addEventListener('pointerleave', () => {
    pointer = undefined
    pending = false
    hover(undefined)
  }, { passive: true })

  // A press that ends a camera only ends it, whatever is back by the time it is let go.
  let wasFilming = false
  addEventListener('pointerdown', () => { wasFilming = store.state.film !== undefined }, { capture: true, passive: true })
  new ScreenSpaceEventHandler(canvas).setInputAction(({ position }: ScreenSpaceEventHandler.PositionedEvent) => {
    if (wasFilming || store.state.film) return
    selectAircraft(store, (scene.drillPick(position, THROUGH) as unknown[]).map(idOf).find((id) => id !== undefined))
  }, ScreenSpaceEventType.LEFT_CLICK)
}

/** Symbol, name and type; then the group, the height when it flies, and the speed. */
function wordsOf(flight: Flight): (Node | string)[] {
  const { role, typeCode, goAround, position } = flight, emergency = emergencyOf(flight), { symbol, name, colour } = GROUPS[role.value]
  const title = make('b', '', `${symbol} ${nameOf(flight)}`)
  title.style.color = `var(--${colour})`
  const speed = position.groundSpeedKt === undefined ? '—' : `${Math.round(position.groundSpeedKt)} kt`
  return [
    title, `${typeCode ? ` ${typeCode.value}` : ''}${goAround ? ' · go-around' : ''}`, ...(emergency ? [' · ', make('b', 'c-sos', emergencyWords(emergency))] : []), make('br'),
    [name, ...(position.ground === 'ground' ? [] : [altitudeWords(position).text]), speed].join(' · '),
  ]
}
