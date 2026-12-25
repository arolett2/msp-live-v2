// What a test may ask about the scene as a whole, read from Cesium's own objects.
import { Cartesian3, Color, DirectionalLight, Event, Math as CesiumMath, Matrix4, PolylineCollection, PrimitiveCollection, Rectangle, Transforms, UrlTemplateImageryProvider } from 'cesium'
import type { LayerSlot } from '@msp-live/model'
import { sunElevationDeg } from '@msp-live/motion'
import { LAYER_ORDER } from '../scene/layers.ts'
import type { Placed } from '../scene/layers.ts'
import type { TestParts } from './expose.ts'
import type { SceneInventory, SceneReport } from './surface.ts'

const EVENING_BLUE = 0.7               // the evening light has less, daylight and moonlight have more

type Seen = Pick<TestParts, 'store' | 'widget' | 'shown' | 'sky' | 'night'>
const LIGHTS = ['edge', 'centre', 'threshold', 'approach', 'running', 'taxiway'] as const

export function sceneReport({ store, widget: { scene }, shown, sky, night }: Seen, tilesPending: number, placed: Placed[]): SceneReport {
  const { pack: { center }, map: { id }, ui: { lighting } } = store.state, { canvas, globe, shadowMap, postProcessStages, light } = scene, now = shown.now()
  if (!(light instanceof DirectionalLight)) throw new Error('the scene has no light with a direction')
  const toLocal = Matrix4.inverseTransformation(Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(center.lon, center.lat)), new Matrix4())
  const { x, y, z } = Matrix4.multiplyByPointAsVector(toLocal, Cartesian3.negate(light.direction, new Cartesian3()), new Cartesian3())
  const layers = Array.from({ length: globe.imageryLayers.length }, (_, i) => globe.imageryLayers.get(i))
    .flatMap((layer) => (layer.imageryProvider instanceof UrlTemplateImageryProvider ? [{ layer, from: layer.imageryProvider }] : [])), photo = layers[0]?.layer
  const glow = leavesOf(scene.primitives.get(LAYER_ORDER.indexOf('ground'))).filter((one) => one instanceof PolylineCollection)
    .flatMap((lines) => Array.from({ length: lines.length }, (_, i) => lines.get(i).material)).find(({ type }) => type === 'PolylineGlow')
  const lights = (group: string) => {
    const of = placed.filter(({ kind }) => kind === `light-${group}`), count = (some: Placed[]): number => some.reduce((sum, { at }) => sum + at.length, 0)
    return { count: count(of), lit: count(of.filter((one) => one.shown)) }
  }
  return {
    sunElevationDeg: sunElevationDeg(sky.at ?? now, center.lat, center.lon), night: night(now), lighting,
    sunlight: {
      azimuthDeg: (CesiumMath.toDegrees(Math.atan2(x, y)) + 360) % 360, elevationDeg: CesiumMath.toDegrees(Math.atan2(z, Math.hypot(x, y))),
      warm: light.color.blue < EVENING_BLUE, colour: Color.clone(light.color).toCssHexString(), intensity: light.intensity,
    },
    shadows: shadowMap.enabled, haze: placed.some(({ kind, shown }) => kind === 'haze' && shown),
    grading: Array.from({ length: postProcessStages.length }, (_, i) => postProcessStages.get(i)).some(({ enabled }) => enabled),
    smoothing: postProcessStages.fxaa.enabled ? 'fxaa' : 'none', renderScale: canvas.width / canvas.clientWidth / devicePixelRatio,
    ...(photo ? { imagery: { brightness: photo.brightness, saturation: photo.saturation, contrast: photo.contrast, gamma: photo.gamma } } : {}),
    ...(glow ? { glowOpacity: (glow.uniforms as { color: Color }).color.alpha } : {}),
    imageDetail: globe.maximumScreenSpaceError, depthPicking: scene.useDepthPicking,
    map: {
      id, tilesPending, drawnSurface: placed.some(({ kind, shown }) => kind === 'runway' && shown),
      tiles: layers.map(({ from: { url, maximumLevel, rectangle, tilingScheme } }) => ({
        url: decodeURIComponent(url), maxZoom: maximumLevel!, // Cesium escapes what stands after the ?
        ...(!Rectangle.equals(rectangle, tilingScheme.rectangle) && { bounds: [rectangle.west, rectangle.south, rectangle.east, rectangle.north].map((side) => Number(CesiumMath.toDegrees(side).toFixed(9))) }),
      })),
    },
    airportLights: Object.fromEntries(LIGHTS.map((group) => [group, lights(group)])) as SceneReport['airportLights'],
  }
}

/** `mapLayers`: how many layers of pictures the map itself has. */
export function inventory({ entities, scene, clock }: TestParts['widget'], mapLayers: number): SceneInventory {
  const { primitives, groundPrimitives, postProcessStages, globe, camera } = scene
  const inSlot = (slot: LayerSlot): number => {
    const at = LAYER_ORDER.indexOf(slot), own = leavesOf(primitives.get(at)).length + leavesOf(groundPrimitives.get(at)).length
    // Nobody else has any of these.
    return own + (slot === 'sky' ? postProcessStages.length + (globe.material ? 1 : 0) : slot === 'ground' ? globe.imageryLayers.length - mapLayers : 0)
  }
  const listeners = (of: object): number => {
    let sum = 0
    // The events are getters of the class.
    for (const name in of) { const one: unknown = Reflect.get(of, name); if (one instanceof Event) sum += one.numberOfListeners }
    return sum
  }
  return {
    bySlot: Object.fromEntries(LAYER_ORDER.map((slot) => [slot, inSlot(slot)])) as SceneInventory['bySlot'],
    primitives: leavesOf(primitives).length + leavesOf(groundPrimitives).length, imageryLayers: globe.imageryLayers.length,
    postStages: postProcessStages.length, entities: entities.values.length,
    eventListeners: [scene, globe, globe.imageryLayers, camera, clock, entities].reduce((sum, of) => sum + listeners(of), 0),
    pageElements: document.querySelectorAll('#scene *, body > *').length,
  }
}

/** What is in a collection and in the collections inside it. */
function leavesOf(one: unknown): object[] {
  return one instanceof PrimitiveCollection ? Array.from({ length: one.length }, (_, i) => leavesOf(one.get(i))).flat() : [one as object]
}
