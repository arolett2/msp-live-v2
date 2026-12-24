// Slot 'sky': haze over the ground, the grading of the picture, shadows close up, the dark of the night, and the evening
// light of the Tour. What Cesium's own sky and sun need once is set in cesium.ts.
import { Cartesian3, Color, Material, Math as CesiumMath, Matrix4, PostProcessStage, ShadowMode, Transforms } from 'cesium'
import type { DirectionalLight, ImageryLayer } from 'cesium'
import type { Placed, SceneLayer } from './layers.ts'

const SHADOWS_BELOW_M = 3000
const HAZE = { day: new Color(0.74, 0.81, 0.89), night: new Color(0.035, 0.05, 0.09) }
const MOON = { colour: new Color(0.62, 0.7, 1), intensity: 0.55 }
/** The Tour is filmed in the light of a low sun. */
const EVENING = { azimuthDeg: 250, elevationDeg: 9, colour: new Color(1, 0.8, 0.58), intensity: 2.4 }

type Look = Pick<ImageryLayer, 'brightness' | 'saturation' | 'contrast' | 'gamma'>
const NIGHT: Look = { brightness: 0.26, saturation: 0.35, contrast: 1.2, gamma: 1.15 }
/** For what is painted in plain dark colours: with the look of the photo it would be black. */
export const DRAWN_NIGHT: Look = { brightness: 0.45, saturation: 0.35, contrast: 1, gamma: 1 }
const between = (from: number, to: number, share: number): number => from + (to - from) * share

/** From the look by day to that of the night. */
export function gradeImagery(layer: ImageryLayer, night: number, day: Look, dark = NIGHT): void {
  for (const key of Object.keys(dark) as (keyof Look)[]) layer[key] = between(day[key], dark[key], night)
}

// On the ground only, so that labels and aircraft stay clear: the light lost on the way from the ground to the camera,
// through air that thins out with height. Low, flat views fade towards the horizon; high ones stay crisp.
const HAZE_SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  float dist = length(materialInput.positionToEyeEC);
  float hc = max(1.0, camH);
  float meanDensity = H * (1.0 - exp(-hc / H)) / hc;  // the mean of exp(-h/H) between the ground and the camera
  float od = k * dist * meanDensity;
  m.diffuse = hazeColor.rgb;
  m.alpha = clamp(1.0 - exp(-od), 0.0, 0.94);
  return m;
}`
const GRADE_SHADER = `
uniform sampler2D colorTexture;
in vec2 v_textureCoordinates;
void main() {
  vec4 c = texture(colorTexture, v_textureCoordinates);
  vec3 col = c.rgb;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.06);                        // a touch more saturation
  col = (col - 0.5) * 1.04 + 0.5;                       // gentle contrast
  col *= vec3(1.015, 1.0, 0.985);                       // warm balance
  vec2 d = v_textureCoordinates - 0.5;
  float v = 1.0 - smoothstep(0.25, 0.85, length(d * vec2(1.0, 0.85)));
  col *= mix(0.82, 1.0, v);                             // vignette
  out_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
}`

export const skyLayer: SceneLayer = {
  slot: 'sky', id: 'sky',
  create(scene, store, pack) {
    const { globe, camera, shadowMap, postProcessStages } = scene, atmosphere = scene.skyAtmosphere!, sun = scene.sun!, moon = scene.moon!
    const light = scene.light as DirectionalLight
    // What it finds, and leaves behind when it goes. The map's own pictures come first among the layers.
    const photos = store.state.map.tiles.map((_, i) => { const layer = globe.imageryLayers.get(i), { brightness, saturation, contrast, gamma } = layer; return { layer, day: { brightness, saturation, contrast, gamma } } })
    const day = { direction: Cartesian3.clone(light.direction), colour: Color.clone(light.color), intensity: light.intensity, ground: Color.clone(globe.baseColor), shadows: globe.shadows }

    const uniforms = { hazeColor: Color.clone(HAZE.day), k: 1 / 30_000, H: 1800, camH: 500 }
    const haze = new Material({ fabric: { uniforms, source: HAZE_SHADER }, translucent: false })
    globe.material = haze
    const grading = postProcessStages.add(new PostProcessStage({ fragmentShader: GRADE_SHADER })) as PostProcessStage
    shadowMap.maximumDistance = 2000
    shadowMap.softShadows = true
    shadowMap.size = 2048
    shadowMap.darkness = 0.45
    globe.shadows = ShadowMode.RECEIVE_ONLY

    const evening = eveningDirection(pack.center)
    function shine(night: number, warm: boolean): void {
      const from = warm ? EVENING : day
      light.direction = Cartesian3.clone(warm ? evening : day.direction)
      light.color = Color.lerp(from.colour, MOON.colour, night, new Color())
      light.intensity = between(from.intensity, MOON.intensity, night)
    }
    function darken(night: number): void {
      for (const { layer, day } of photos) gradeImagery(layer, night, day)
      // Where the map has no pictures the bare globe is seen.
      const { red, green, blue } = day.ground, left = between(1, DRAWN_NIGHT.brightness, night)
      globe.baseColor = new Color(red * left, green * left, blue * left)
      atmosphere.brightnessShift = -0.88 * night
      atmosphere.saturationShift = -0.3 * night
      globe.atmosphereBrightnessShift = -0.8 * night
      sun.show = night < 0.5
      moon.show = night >= 0.5
      document.body.classList.toggle('night', night > 0.5)
      ;(haze.uniforms as typeof uniforms).hazeColor = Color.lerp(HAZE.day, HAZE.night, night, new Color())
    }

    let drawn = { night: 0, warm: false }
    return {
      update({ night }) {
        const { height } = camera.positionCartographic, warm = store.state.film?.camera === 'tour'
        ;(haze.uniforms as typeof uniforms).camH = Math.max(1, height)
        shadowMap.enabled = height < SHADOWS_BELOW_M
        if (night === drawn.night && warm === drawn.warm) return
        drawn = { night, warm }
        shine(night, warm)
        darken(night)
      },
      placed: (): Placed[] => [{ kind: 'haze', name: '', at: [[pack.center.lon, pack.center.lat]], heightM: 0, shown: globe.material === haze }],
      dispose() {
        shine(0, false)
        darken(0)
        shadowMap.enabled = false
        globe.shadows = day.shadows
        globe.material = undefined
        haze.destroy()
        postProcessStages.remove(grading)
      },
    }
  },
}

function eveningDirection({ lon, lat }: { lon: number; lat: number }): Cartesian3 {
  const azimuth = CesiumMath.toRadians(EVENING.azimuthDeg), elevation = CesiumMath.toRadians(EVENING.elevationDeg)
  const local = new Cartesian3(-Math.sin(azimuth) * Math.cos(elevation), -Math.cos(azimuth) * Math.cos(elevation), -Math.sin(elevation))
  const world = Matrix4.multiplyByPointAsVector(Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat)), local, new Cartesian3())
  return Cartesian3.normalize(world, world)
}
