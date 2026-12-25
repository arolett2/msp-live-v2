// The Cesium widget as this app wants it: options, light, imagery from the map's settings; and a camera in readable
// units. What the lighting switch or the camera's height changes later belongs to the layer in slot 'sky'.
import {
  Cartesian3, CesiumWidget, Color, DirectionalLight, EllipsoidTerrainProvider, ImageryLayer, Ion, JulianDate, Math as CesiumMath, Matrix4,
  PerspectiveFrustum, Rectangle, Transforms, UrlTemplateImageryProvider,
} from 'cesium'
import type { Camera } from 'cesium'
import type { AirportPack, MapSetup } from '@msp-live/model'
import type { CameraPose } from '../camera/pose.ts'

/** A fixed afternoon sun, 32 degrees up in the south-west, so that aircraft are lit the same at any hour. */
export const SUN = { azimuthDeg: 225, elevationDeg: 32 } as const
const { toRadians, toDegrees } = CesiumMath

/** Throws when the picture cannot start. `stopped` is told, more than once at times, that it will not go on. */
export function openWidget(container: HTMLElement, pack: AirportPack, map: MapSetup, stopped: (error: unknown) => void): CesiumWidget {
  Ion.defaultAccessToken = ''          // nothing of Cesium's own service is used
  let made = false
  // Every fault that ends the drawing comes here, with words for programmers. The constructor calls it and then throws.
  class Widget extends CesiumWidget {
    override showErrorPanel(_title: string, _message?: string, error?: unknown): void { if (made) stopped(error) }
  }
  const widget = new Widget(container, {
    baseLayer: false, terrainProvider: new EllipsoidTerrainProvider(),
    // At the screen's own density, once: a resolutionScale of 2 on top of that draws four times too many pixels.
    useBrowserRecommendedResolution: false,
    msaaSamples: 1,                    // FXAA instead, which costs far less at full size
  })
  made = true
  // After a reset of the graphics processor Cesium can go on with an empty picture and no error.
  widget.canvas.addEventListener('webglcontextlost', () => stopped(new Error('the browser took the graphics away')))
  const { scene, clock } = widget, { globe, camera, screenSpaceCameraController: hand } = scene

  // The sky and the light keep one spring afternoon whatever the hour: a visit at midnight does not find a black sky.
  clock.currentTime = JulianDate.fromIso8601('2026-04-20T21:30:00Z')
  clock.shouldAnimate = false
  scene.light = new DirectionalLight({ direction: awayFromSun(pack), color: new Color(1, 0.94, 0.84), intensity: 2.6 })

  // The ground is a smooth ellipsoid, so a ray finds the point under the cursor. Depth picking would copy the depth
  // of every frame and read a pixel back from the graphics card at each step of the wheel.
  scene.useDepthPicking = false
  scene.postProcessStages.fxaa.enabled = true
  // Fog leaves out far tiles. Its colour comes out navy without lighting, so it is not drawn; haze is a layer's.
  scene.fog.enabled = true
  scene.fog.visualDensityScalar = 0
  scene.skyAtmosphere!.show = true
  globe.showGroundAtmosphere = true
  globe.enableLighting = false
  globe.depthTestAgainstTerrain = false
  globe.tileCacheSize = 400
  globe.baseColor = Color.fromCssColorString('#20272e')
  hand.minimumZoomDistance = 12
  hand.maximumZoomDistance = 2.5e6
  // The ground is the ellipsoid. Asked for the ground itself, Cesium answers with the flat triangles of whatever coarse
  // tile is there, kilometres below it, and a drag would throw the map away.
  hand.minimumPickingTerrainHeight = 0

  // A little less colour and more contrast: the photo's own parked aircraft recede and live traffic stands out.
  for (const { url, maxZoom, bounds } of map.tiles) {
    // Pictures much larger than the area would be asked for too, up to half the world, which some servers refuse.
    const within = bounds && { rectangle: Rectangle.fromDegrees(...bounds), minimumLevel: Math.max(0, Math.floor(Math.log2(360 / (bounds[2] - bounds[0])))) }
    globe.imageryLayers.add(new ImageryLayer(new UrlTemplateImageryProvider({ url, maximumLevel: maxZoom, ...within }), { saturation: 0.8, contrast: 1.08 }))
  }

  scene.canvas.setAttribute('aria-label', 'Live aircraft map')
  scene.canvas.tabIndex = -1           // the map is for the mouse; the keyboard has the list and the shortcuts
  const { lon, lat } = pack.center
  setPose(camera, { lon, lat: lat - 0.075, heightM: 7500, headingDeg: 0, pitchDeg: -42, rollDeg: 0 })
  return widget
}

function awayFromSun({ center }: AirportPack): Cartesian3 {
  const azimuth = toRadians(SUN.azimuthDeg), elevation = toRadians(SUN.elevationDeg)
  const local = new Cartesian3(-Math.sin(azimuth) * Math.cos(elevation), -Math.cos(azimuth) * Math.cos(elevation), -Math.sin(elevation))
  const world = Matrix4.multiplyByPointAsVector(Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(center.lon, center.lat)), local, new Cartesian3())
  return Cartesian3.normalize(world, world)
}

/** Cesium's screen-space error for a camera at this height: larger is coarser. From far off the finest pictures are not
 * worth it, and they can come from another season than the coarser ones: large grey and tan blocks. */
export const imageDetail = (heightM: number): number => 1.3 + 2.7 * Math.min(1, Math.max(0, (heightM - 15_000) / 25_000))

/** The camera's lens. It is always a perspective one in this app. */
export function lensOf(camera: Camera): PerspectiveFrustum {
  if (camera.frustum instanceof PerspectiveFrustum) return camera.frustum
  throw new Error('the camera has no perspective lens')
}

export function readPose(camera: Camera): CameraPose {
  const { longitude, latitude, height } = camera.positionCartographic
  return {
    lon: toDegrees(longitude), lat: toDegrees(latitude), heightM: height,
    headingDeg: toDegrees(camera.heading) % 360, pitchDeg: toDegrees(camera.pitch), rollDeg: toDegrees(CesiumMath.negativePiToPi(camera.roll)),
    fovDeg: toDegrees(lensOf(camera).fov!),
  }
}
/** Straight there. What is missing stays as it is. The camera is no longer tied to a moving point. */
export function setPose(camera: Camera, change: Partial<CameraPose>): void {
  camera.lookAtTransform(Matrix4.IDENTITY)
  const { lon, lat, heightM, headingDeg, pitchDeg, rollDeg, fovDeg } = { ...readPose(camera), ...change }
  if (change.fovDeg !== undefined) lensOf(camera).fov = toRadians(fovDeg)
  camera.setView({
    destination: Cartesian3.fromDegrees(lon, lat, heightM),
    orientation: { heading: toRadians(headingDeg), pitch: toRadians(pitchDeg), roll: toRadians(rollDeg) },
  })
}
