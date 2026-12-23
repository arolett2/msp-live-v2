// Drawn pose near the ground: wheels, pitch, flare and gear. All of it is an estimate; reports carry none of this.
// Angles are radians unless the name says otherwise. Points are in the aircraft frame of model.json: metres, +x left
// wing, +y up, +z nose. A positive attitude is nose up.
import type { AircraftKind, Vec3 } from '@msp-live/model'

export interface Wheel { at: Vec3; main: boolean }

const DEG = Math.PI / 180
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))
const smooth = (t: number): number => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u) }

/** Height of a point above the model's origin after scaling and pitching. */
export function pitchedHeight(at: Vec3, scale: Vec3, attitude: number): number {
  return at[2] * scale[2] * Math.sin(attitude) + at[1] * scale[1] * Math.cos(attitude)
}
/** Height the origin must have for the lowest wheel to be `wheelHeightM` above the ground. No wheels: the same height. */
export function originHeight(wheels: readonly Wheel[], scale: Vec3, attitude: number, wheelHeightM: number): number {
  // Nose up, the main wheels are the lowest, so the aircraft turns about them and not about its origin, which would push
  // them into the runway.
  return wheels.length === 0 ? wheelHeightM : wheelHeightM - Math.min(...wheels.map((wheel) => pitchedHeight(wheel.at, scale, attitude)))
}
export function wheelHeights(wheels: readonly Wheel[], scale: Vec3, attitude: number, originHeightM: number): { main: boolean; heightM: number }[] {
  return wheels.map(({ at, main }) => ({ main, heightM: originHeightM + pitchedHeight(at, scale, attitude) }))
}

// Flight path plus an angle of attack that grows as the aircraft slows, plus up to 2.5 degrees of flare in the last 9 m of
// a descent. A jet on a 3 degree approach is drawn about 2 degrees nose up and touches down main wheels first.
const FLARE_BELOW_M = 9, FLARE_DEG = 2.5
export function airAttitude(path: number, groundSpeedKt: number, wheelHeightM: number, descending: boolean): number {
  const angleOfAttackDeg = 5 - 3 * clamp((groundSpeedKt - 170) / 90, 0, 1)
  const flareDeg = descending ? FLARE_DEG * clamp(1 - wheelHeightM / FLARE_BELOW_M, 0, 1) : 0
  return clamp(path / DEG + angleOfAttackDeg + flareDeg, -6, 16) * DEG
}
/** After the main wheels touch, the nose is held up for 1.2 s, then lowered over 3 s. */
export function settleAttitude(touchdownAttitude: number, sinceContactS: number): number {
  return touchdownAttitude * (1 - smooth((sinceContactS - 1.2) / 3))
}
/** 3 degrees a second, up to 8. */
export function rotationAttitude(sinceRotationS: number): number { return clamp(sinceRotationS * 3, 0, 8) * DEG }

const ROTATION_KT: Record<string, number> = {
  widebody: 150, widebody3: 150, widebody4: 155, narrowbody: 140, regional: 135, bizjet: 115, turboprop: 105, light: 55,
}
/** Speed at which the drawn rotation starts. `generic` is the catalog's shape name. Infinity: never rotates. */
export function rotationSpeedKt(generic: string, kind: AircraftKind): number {
  return kind === 'heli' || kind === 'vehicle' ? Infinity : ROTATION_KT[generic] ?? 135
}

// Reported height comes in 25 ft steps and says little in the last few hundred metres: recorded arrivals gave 0 to 7 m
// while still 400 m from touching down, and their first ground report came 700 to 800 m after the wheels must have
// touched. So near the runway the drawn height is held to a standard approach: 3 degrees aimed 300 m past the threshold,
// flaring from 10 m to touch at 500 m.
const SLOPE = Math.tan(3 * DEG), AIM_M = 300, TOUCHDOWN_M = 500, FLARE_FROM_HEIGHT_M = 10
const FLARE_FROM_M = AIM_M - FLARE_FROM_HEIGHT_M / SLOPE
/** Height of a standard 3 degree approach and flare at a distance past the threshold. */
export function glideHeight(alongM: number): number {
  if (alongM >= TOUCHDOWN_M) return 0
  if (alongM <= FLARE_FROM_M) return (AIM_M - alongM) * SLOPE
  // A cubic from the flare height at the approach's slope to the runway at a slope of 0.003. It never climbs.
  const length = TOUCHDOWN_M - FLARE_FROM_M, u = (alongM - FLARE_FROM_M) / length, u2 = u * u, u3 = u2 * u
  return Math.max(0, (2 * u3 - 3 * u2 + 1) * FLARE_FROM_HEIGHT_M - (u3 - 2 * u2 + u) * SLOPE * length - (u3 - u2) * 0.003 * length)
}
/** The height to draw for an arrival: the reported one eased onto the standard approach near the runway. */
export function approachHeight(reportedM: number, alongM: number): number {
  const standard = glideHeight(alongM), weight = clamp((alongM + 1500) / 1200, 0, 1)
  const pulledDown = reportedM - weight * Math.max(0, reportedM - standard)
  // Never under 0.6 of the standard, so that a low report cannot land it short of the runway.
  return Math.max(0, pulledDown, 0.6 * standard * weight)
}
/** Height after `seconds` at this vertical speed; below 9 m a descent slows as in a flare, to 0.15 of its rate. */
export function flareDescent(heightM: number, verticalMps: number, seconds: number): number {
  const straight = heightM + verticalMps * Math.max(0, seconds)
  if (seconds <= 0 || verticalMps >= 0 || straight >= FLARE_BELOW_M) return straight
  let height = heightM
  for (let left = seconds; left > 0 && height > 0; left -= 0.1)
    height += verticalMps * clamp(height / FLARE_BELOW_M, 0.15, 1) * Math.min(0.1, left)
  return Math.max(0, height)
}

/** Down on the ground, and below 2,000 ft in a descent under 220 kt. After a lift-off it goes up once climbing, and stays up. */
export function gearDown(state: {
  onSurface: boolean; wheelHeightM: number; verticalMps: number; groundSpeedKt: number; sinceLiftoffS?: number; wasDown: boolean
}): boolean {
  const { onSurface, wheelHeightM, verticalMps, groundSpeedKt, sinceLiftoffS, wasDown } = state
  if (onSurface) return true
  if (sinceLiftoffS !== undefined && sinceLiftoffS < 30) return wasDown && !(sinceLiftoffS > 4 && wheelHeightM > 12 && verticalMps > 1.5)
  if (wasDown) return !((wheelHeightM > 180 && verticalMps > 1.5) || wheelHeightM > 760 || groundSpeedKt > 240)
  return (verticalMps < 1 && wheelHeightM < 610 && groundSpeedKt < 220) || (wheelHeightM < 150 && verticalMps < 0.5)
}

/** Height of the point that cameras and labels track: 3 m above the wheels when low, eased between 45 m and 5 m. */
export function trackingHeight(wheelHeightM: number): number { return wheelHeightM + 3 * (1 - smooth((wheelHeightM - 5) / 40)) }
