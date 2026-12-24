// Between a model's file, the aircraft it stands for, and the world. The aircraft frame is that of model.json: metres,
// +x to the left wing, +y up, +z to the nose.
import { Cartesian3, Matrix3, Matrix4, Transforms } from 'cesium'
import type { AircraftModel, Vec3 } from '@msp-live/model'
import { fromFile } from '../visuals/choose.ts'

/** From the aircraft frame to the world. `attitude` is in radians, nose up positive. */
export function standAt(origin: Cartesian3, headingDeg: number, attitude: number, scale: Vec3, result = new Matrix4()): Matrix4 {
  const h = (headingDeg * Math.PI) / 180, [sin, cos, up, level] = [Math.sin(h), Math.cos(h), Math.sin(attitude), Math.cos(attitude)]
  // Columns: left, up and nose, in metres east, north and up.
  const turned = new Matrix3(
    -cos * scale[0], -sin * up * scale[1], sin * level * scale[2],
    sin * scale[0], -cos * up * scale[1], cos * level * scale[2],
    0, level * scale[1], up * scale[2],
  )
  return Matrix4.multiplyByMatrix3(Transforms.eastNorthUpToFixedFrame(origin), turned, result)
}

/** From the file's own axes and units to the aircraft frame. */
export function fileToAircraft(model: Pick<AircraftModel, 'noseAxis' | 'metresPerUnit'>): Matrix4 {
  const [x, y, z] = [fromFile(model, [1, 0, 0]), fromFile(model, [0, 1, 0]), fromFile(model, [0, 0, 1])]
  return Matrix4.fromRotationTranslation(new Matrix3(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]))
}

export const inWorld = (frame: Matrix4, [x, y, z]: Vec3): Cartesian3 => Matrix4.multiplyByPoint(frame, new Cartesian3(x, y, z), new Cartesian3())
