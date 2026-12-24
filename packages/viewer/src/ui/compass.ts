// The compass, the zoom buttons, and the way back to the airport for whoever has wandered off.
import { createField, NM_M } from '@msp-live/model'
import type { CameraMoves } from '../camera/move.ts'
import { isFarAway, viewsOf } from '../camera/views.ts'
import type { Parts } from '../parts.ts'
import { readPose } from '../scene/cesium.ts'
import { byId } from './elements.ts'

const CHECK_MS = 400
const ZOOM = 0.55                      // of the distance, for each press

export function startCompass({ store, clock, widget, afterFrame }: Pick<Parts, 'store' | 'clock' | 'widget' | 'afterFrame'>, moves: Pick<CameraMoves, 'northUp' | 'zoom' | 'openView'>): void {
  const { camera } = widget.scene, { pack } = store.state, { nmFromCenter } = createField(pack.center), views = viewsOf(pack)
  byId('btnCompass').onclick = moves.northUp
  byId('btnZoomIn').onclick = () => moves.zoom(ZOOM)
  byId('btnZoomOut').onclick = () => moves.zoom(1 / ZOOM)

  const needle = byId('needle')
  let turned: string | undefined
  afterFrame.push(() => {
    const transform = `rotate(${(-readPose(camera).headingDeg).toFixed(1)} 12 12)`
    if (transform !== turned) needle.setAttribute('transform', turned = transform)
  })

  const chip = byId('backChip')
  const check = (): void => {
    const { ui: { activeView, following } } = store.state, { heightM, ...at } = readPose(camera)
    chip.hidden = !isFarAway(nmFromCenter(at) * NM_M, heightM, views.find(({ name }) => name === activeView), following !== false)
  }
  const again = (): void => {
    check()
    clock.setTimer(again, CHECK_MS)
  }
  again()
  byId('btnBack').onclick = () => { if (views[0]) moves.openView(views[0].name); chip.hidden = true }
}
