// The lights of aircraft at night: red, green and white at wings and tail, beacon, strobes and landing light. What is
// drawn as an icon has a slow beacon only, so that the sky still reads as traffic.
import { BlendOption, Cartesian3, Color, Matrix4, NearFarScalar, PointPrimitiveCollection } from 'cesium'
import type { PointPrimitive, Scene } from 'cesium'
import type { AircraftId, AircraftModel, Flight, Ms, Vec3 } from '@msp-live/model'
import { FT_M } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import type { DrawnAircraft } from '../testing/surface.ts'
import { inWorld } from './aircraft-frame.ts'

type LightName = DrawnAircraft['lights'][number]
type Point = Exclude<LightName, 'strobe'> | 'strobeLeft' | 'strobeRight'

const WHITE = Color.fromCssColorString('#fff3d6'), GREEN = Color.fromCssColorString('#5dff8a'), RED = Color.fromCssColorString('#ff3030')
const POINTS: Record<Point, { name: LightName; colour: Color; px: number }> = {
  left: { name: 'left', colour: RED, px: 6 }, right: { name: 'right', colour: GREEN, px: 6 }, tail: { name: 'tail', colour: WHITE, px: 5 },
  beacon: { name: 'beacon', colour: RED, px: 7 }, landing: { name: 'landing', colour: Color.WHITE, px: 11 },
  strobeLeft: { name: 'strobe', colour: Color.WHITE, px: 9 }, strobeRight: { name: 'strobe', colour: Color.WHITE, px: 9 },
}
const ALL = Object.keys(POINTS) as Point[]
const BEACON = { everyMs: 1000, litMs: 110 }, SLOW_BEACON = { everyMs: 2000, litMs: 900 }
const STROBE = { everyMs: 1300, flashes: [[0, 60], [140, 200]] } as const
const LANDING = { belowM: 3000 * FT_M, sinkingFpm: -2 / (FT_M / 60), rollingKt: 40 }
const SMALLER_AWAY = new NearFarScalar(200, 1, 20_000, 0.45)

const isLit = (now: Ms, { everyMs, litMs }: typeof BEACON): boolean => now % everyMs < litMs

export interface Lit {
  flight: Flight; pose: DrawnPose
  at: Cartesian3                       // the point it is tracked by
  body?: { frame: Matrix4; lights: AircraftModel['lights']; lengthM: number } // drawn as a model; its own length, before stretching
}
export interface AircraftLights {
  /** `lit`: those that are drawn. */
  update(lit: ReadonlyMap<AircraftId, Lit>, night: number, realNow: Ms, steady: boolean): void
  report(id: AircraftId): LightName[]
}

export function createAircraftLights(scene: Scene): AircraftLights {
  const points = scene.primitives.add(new PointPrimitiveCollection({ blendOption: BlendOption.TRANSLUCENT })) as PointPrimitiveCollection
  const crafts = new Map<AircraftId, Record<Point, PointPrimitive>>()

  function make(): Record<Point, PointPrimitive> {
    return Object.fromEntries(ALL.map((name) => [name, points.add({
      color: POINTS[name].colour, pixelSize: POINTS[name].px, show: false, scaleByDistance: SMALLER_AWAY,
      ...(name === 'landing' ? { outlineColor: Color.WHITE.withAlpha(0.18), outlineWidth: 6 } : {}),
    }) as PointPrimitive])) as Record<Point, PointPrimitive>
  }
  function isLanding({ flight: { role, position }, pose: { onSurface, wheelHeightM, groundSpeedKt } }: Lit): boolean {
    if (onSurface) return groundSpeedKt > LANDING.rollingKt
    return wheelHeightM < LANDING.belowM && (role.value === 'arriving' || role.value === 'departing' || (position.verticalRateFpm ?? 0) < LANDING.sinkingFpm)
  }
  /** Its beam: full from ahead, gone from the side. A disc of one brightness read as a grey blob on the nose. */
  function beam(frame: Matrix4, at: Cartesian3): number {
    const ahead = Matrix4.multiplyByPointAsVector(frame, Cartesian3.UNIT_Z, new Cartesian3()), toCamera = Cartesian3.subtract(scene.camera.positionWC, at, new Cartesian3())
    const facing = Cartesian3.dot(Cartesian3.normalize(ahead, ahead), Cartesian3.normalize(toCamera, toCamera))
    return Math.min(1, Math.max(0, (facing - 0.35) / 0.5))
  }

  return {
    update(lit, night, realNow, steady) {
      const isNight = night >= 0.05, opacity = Math.min(1, 1.4 * night)
      for (const [id, light] of crafts) if (!isNight || !lit.has(id)) {
        for (const name of ALL) points.remove(light[name])
        crafts.delete(id)
      }
      if (!isNight) return
      const inStrobe = realNow % STROBE.everyMs, strobes = steady || STROBE.flashes.some(([from, to]) => inStrobe >= from && inStrobe < to)
      for (const [id, one] of lit) {
        if (one.flight.kind === 'vehicle') continue
        let light = crafts.get(id)
        if (!light) crafts.set(id, light = make())
        const { body, at, pose } = one
        const put = (name: Point, place: Cartesian3 | undefined, strength = 1): void => {
          const point = light![name]
          point.show = place !== undefined && strength > 0.02
          if (!place || !point.show) return
          point.position = place
          point.color = POINTS[name].colour.withAlpha(opacity * strength)
        }
        if (!body) {
          for (const name of ALL) if (name !== 'beacon') light[name].show = false
          put('beacon', steady || isLit(realNow, SLOW_BEACON) ? at : undefined)
          continue
        }
        const on = (place: Vec3 | undefined): Cartesian3 | undefined => place && inWorld(body.frame, place), { leftWing, rightWing, tail, beacon, landing } = body.lights ?? {}
        const left = on(leftWing), right = on(rightWing), flashing = strobes && !pose.onSurface
        put('left', left); put('right', right); put('tail', on(tail))
        put('beacon', steady || isLit(realNow, BEACON) ? on(beacon) ?? at : undefined)
        put('strobeLeft', flashing ? left : undefined); put('strobeRight', flashing ? right : undefined)
        const lamp = isLanding(one) ? on(landing ?? [0, body.lengthM * 0.05, body.lengthM * 0.47]) : undefined
        put('landing', lamp, lamp && beam(body.frame, lamp))
      }
    },
    report(id) {
      const light = crafts.get(id)
      return light ? [...new Set(ALL.filter((name) => light[name].show).map((name) => POINTS[name].name))] : []
    },
  }
}
