// One model from its folder, ready to be put into a scene.
import { Axis, Cartesian3, CustomShader, Matrix3, Matrix4, Model, Quaternion, ShadowMode, Transforms, UniformType } from 'cesium'
import type { Color } from 'cesium'
import type { Ms, Vec3 } from '@msp-live/model'
import { fromFile } from './choose.ts'
import type { UsableModel } from './choose.ts'

// A shader is not told which material it draws. So the one that shows the status is marked with a glow that no real one has.
const MARK = 1000
const STATUS_SHADER = `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  if (material.emissive.r > ${MARK / 2}.0) { material.diffuse = u_status; material.emissive = vec3(0.0); }
}`
interface Gltf { materials?: { name?: string; emissiveFactor?: number[]; emissiveTexture?: unknown }[]; nodes?: { name?: string }[] }

/** Hidden until somebody shows it. It can be drawn once `cesium.ready` says so, some frames after it is in the scene. */
export interface LoadedModel {
  readonly model: UsableModel
  readonly cesium: Model
  readonly hasGear: boolean
  /** Origin on the earth, and heading in degrees from north. Returns the way from the aircraft's metres to the world. */
  place(origin: Cartesian3, headingDeg: number): Matrix4
  setStatus(colour: Color): void
  setGear(shown: boolean): void
  /** Rotors and propellers, by the real clock. */
  spin(realNow: Ms): void
}

export async function loadModel(model: UsableModel): Promise<LoadedModel> {
  const { statusPart = 'status', gearPart = 'gear', spinParts = [] } = model
  const shader = new CustomShader({ uniforms: { u_status: { type: UniformType.VEC3, value: new Cartesian3(1, 1, 1) } }, fragmentShaderText: STATUS_SHADER })
  let nodes: (string | undefined)[] = []
  const cesium = await Model.fromGltfAsync({
    url: model.baseUrl + model.file, show: false, customShader: shader, shadows: ShadowMode.CAST_ONLY,
    upAxis: Axis.Z, forwardAxis: Axis.X, // Cesium's own turning of the axes is off: place() does it
    incrementallyLoadTextures: false,
    gltfCallback(gltf: Gltf) {         // before the materials are read
      nodes = (gltf.nodes ?? []).map(({ name }) => name)
      for (const material of gltf.materials ?? []) if (material.name === statusPart) {
        material.emissiveFactor = [MARK, 0, 0]
        delete material.emissiveTexture
      }
    },
  })
  const [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => fromFile(model, axis)) as [Vec3, Vec3, Vec3]
  const toAircraft = Matrix4.fromRotationTranslation(new Matrix3(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]))
  return {
    model, cesium, hasGear: nodes.includes(gearPart),
    place(origin, headingDeg) {
      const heading = headingDeg * Math.PI / 180, sin = Math.sin(heading), cos = Math.cos(heading)
      // Columns: to the left wing, up and to the nose, each as east, north and up.
      const frame = Matrix4.multiplyByMatrix3(Transforms.eastNorthUpToFixedFrame(origin), new Matrix3(-cos, 0, sin, sin, 0, cos, 0, 1, 0), new Matrix4())
      cesium.modelMatrix = Matrix4.multiply(frame, toAircraft, new Matrix4())
      return frame
    },
    setStatus({ red, green, blue }) { shader.setUniform('u_status', new Cartesian3(red, green, blue)) },
    setGear(shown) { if (nodes.includes(gearPart)) cesium.getNode(gearPart).show = shown },
    spin(realNow) {
      for (const { node: name, axis, turnsPerSecond } of spinParts) if (nodes.includes(name)) {
        const node = cesium.getNode(name), turn = Quaternion.fromAxisAngle(new Cartesian3(...axis), realNow / 1000 * turnsPerSecond % 1 * 2 * Math.PI)
        node.matrix = Matrix4.multiply(node.originalMatrix, Matrix4.fromRotationTranslation(Matrix3.fromQuaternion(turn)), new Matrix4())
      }
    },
  }
}
