// Drawn pose near the ground: wheels, pitch, flare and gear. All of it is an estimate; reports carry none of this.
// Angles are radians unless the name says otherwise. Points are in the aircraft frame of model.json: metres, +x left
// wing, +y up, +z nose. A positive attitude is nose up.
import type { AircraftKind, Vec3 } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export interface Wheel { at: Vec3; main: boolean }

/** Height of a point above the model's origin after scaling and pitching. */
export function pitchedHeight(at: Vec3, scale: Vec3, attitude: number): number { return notBuilt('pitchedHeight') }
/** Height the origin must have for the lowest wheel to be `wheelHeightM` above the ground. No wheels: the same height. */
export function originHeight(wheels: readonly Wheel[], scale: Vec3, attitude: number, wheelHeightM: number): number { return notBuilt('originHeight') }
export function wheelHeights(wheels: readonly Wheel[], scale: Vec3, attitude: number, originHeightM: number): { main: boolean; heightM: number }[] {
  return notBuilt('wheelHeights')
}

export function airAttitude(path: number, groundSpeedKt: number, wheelHeightM: number, descending: boolean): number { return notBuilt('airAttitude') }
export function settleAttitude(touchdownAttitude: number, sinceContactS: number): number { return notBuilt('settleAttitude') }
export function rotationAttitude(sinceRotationS: number): number { return notBuilt('rotationAttitude') }
/** Speed at which the drawn rotation starts. `generic` is the catalog's shape name. Infinity: never rotates. */
export function rotationSpeedKt(generic: string, kind: AircraftKind): number { return notBuilt('rotationSpeedKt') }

/** Height of a standard 3 degree approach and flare at a distance past the threshold. */
export function glideHeight(alongM: number): number { return notBuilt('glideHeight') }
/** The height to draw for an arrival: the reported one eased onto the standard approach near the runway. */
export function approachHeight(reportedM: number, alongM: number): number { return notBuilt('approachHeight') }
export function flareDescent(heightM: number, verticalMps: number, seconds: number): number { return notBuilt('flareDescent') }

export function gearDown(state: {
  onSurface: boolean; wheelHeightM: number; verticalMps: number; groundSpeedKt: number; sinceLiftoffS?: number; wasDown: boolean
}): boolean { return notBuilt('gearDown') }

/** Height of the point that cameras and labels track: 3 m above the wheels when low, eased between 45 m and 5 m. */
export function trackingHeight(wheelHeightM: number): number { return notBuilt('trackingHeight') }
