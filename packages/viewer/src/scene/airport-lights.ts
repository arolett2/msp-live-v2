// Slot 'airport-lights': the lights of runways and taxiways at night.
import { BlendOption, Cartesian3, Color, NearFarScalar, PointPrimitiveCollection } from 'cesium'
import type { PointPrimitive } from 'cesium'
import { createField } from '@msp-live/model'
import type { LonLat, XY } from '@msp-live/model'
import { airportLights, fromEnd, runningM } from './airport-shapes.ts'
import type { LightGroup } from './airport-shapes.ts'
import type { Placed, SceneLayer } from './layers.ts'

const LIT_FROM = 0.05                  // the share of night at which they come on
const COLOUR: Record<LightGroup['kind'], Color> = {
  'light-edge': Color.fromCssColorString('#fff3d6'), 'light-centre': Color.fromCssColorString('#fff3d6').withAlpha(0.85),
  'light-threshold': Color.fromCssColorString('#5dff8a'), 'light-approach': Color.fromCssColorString('#fff0c0'), 'light-taxiway': Color.fromCssColorString('#3dff7a'),
}
const SMALLER_FAR_OFF = new NearFarScalar(300, 1, 30_000, 0.35)

export const airportLightsLayer: SceneLayer = {
  slot: 'airport-lights', id: 'airport-lights',
  create(scene, store, pack) {
    const field = createField(pack.center), points = scene.primitives.add(new PointPrimitiveCollection({ blendOption: BlendOption.TRANSLUCENT })) as PointPrimitiveCollection
    const place = (p: XY): LonLat => { const { lon, lat } = field.toLatLon(p); return [lon, lat] }
    interface Placing { kind: string; name: string; at: LonLat[]; heightM: number }
    const groups: Placing[] = [], lit: { point: PointPrimitive; colour: Color }[] = [], running: { point: PointPrimitive; at(alongM: number): LonLat; placing: Placing }[] = []
    let built = false, drawnNight = 0

    // Only when it first gets dark: there are thousands, and most visits are by day.
    function build(): void {
      built = true
      for (const { kind, name, lights } of airportLights(pack)) {
        const at = lights.map((one) => place(one.at)), colour = COLOUR[kind]
        groups.push({ kind, name, at, heightM: lights[0]?.heightM ?? 0 })
        lights.forEach(({ heightM, sizePx }, i) => {
          const [lon, lat] = at[i]!
          lit.push({ colour, point: points.add({ position: Cartesian3.fromDegrees(lon, lat, heightM), color: colour, pixelSize: sizePx, scaleByDistance: SMALLER_FAR_OFF }) })
        })
      }
      for (const end of pack.runwayEnds) {
        const along = fromEnd(pack, end), placing = { kind: 'light-running', name: end.name, at: [] as LonLat[], heightM: 4 }
        groups.push(placing)
        running.push({ placing, at: (alongM) => place(along(-alongM, 0)), point: points.add({ pixelSize: 9, outlineColor: Color.WHITE.withAlpha(0.35), outlineWidth: 5, scaleByDistance: SMALLER_FAR_OFF }) })
      }
    }

    return {
      update({ night, realNow }) {
        points.show = night > LIT_FROM
        if (!points.show) return
        if (!built) { build(); drawnNight = 0 }
        if (night !== drawnNight) {
          drawnNight = night
          const strength = Math.min(1, night * 1.4)
          for (const { point, colour } of lit) point.color = colour.withAlpha(colour.alpha * strength)
          for (const { point } of running) { point.color = Color.WHITE.withAlpha(strength); point.outlineColor = Color.WHITE.withAlpha(0.35 * strength) }
        }
        // Somebody who asked for less motion sees it stand where the row of lights begins.
        const outM = store.reducedMotion ? 900 : runningM(realNow)
        for (const { point, at, placing } of running) {
          const [lon, lat] = at(outM)
          placing.at = [[lon, lat]]
          point.position = Cartesian3.fromDegrees(lon, lat, placing.heightM)
        }
      },
      placed: (): Placed[] => groups.map((one) => ({ ...one, shown: points.show })),
      dispose() {},
    }
  },
}
