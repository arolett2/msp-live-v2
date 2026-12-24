// Reads a model's file, ready to be put into a scene. The map and the models page draw with the same one.
import { Axis, Cartesian3, Color, CustomShader, Matrix4, Model, Quaternion, ShadowMode, UniformType } from 'cesium'
import type { Ms, Vec3 } from '@msp-live/model'
import { fileToAircraft } from '../scene/aircraft-frame.ts'
import type { PickId } from '../scene/layers.ts'
import type { UsableModel } from './choose.ts'

export interface Size { lengthM: number; spanM: number }
/** One model, hidden until somebody shows it. It can be drawn once `model.ready` says so, some frames after it is in the
 * scene. */
export interface Look {
  readonly from: UsableModel; readonly file: 'near' | 'far'
  readonly model: Model
  size: Size                           // it is stretched to this: width by span, the rest by length
  scale: Vec3
  readonly hasStatus: boolean; readonly hasGear: boolean
  place(frame: Matrix4): void          // the frame of aircraft-frame.ts
  status(colour: Color): void          // undefined parts of a model are left alone
  gear(down: boolean): void
  spin(turning: Ms): void
  // Read back from what is drawn, for tests.
  frameDrawn(): Matrix4
  statusShown(): Color
  gearShown(): boolean | undefined
  readonly spinning: readonly { node: string; angleDeg: number }[]
}
export const UNKNOWN: Size = { lengthM: 37.6, spanM: 35.8 }
export const addressOf = ({ baseUrl, file, farFile }: UsableModel, which: Look['file']): string => baseUrl + (which === 'far' ? farFile! : file)

interface Gltf { materials?: { name?: string; emissiveFactor?: number[]; emissiveTexture?: unknown }[]; nodes?: { name?: string }[] }

// A shader is not told which material it draws. So the one for the status colour gets a glow that no real one has.
const MARK = 1000
const STATUS_SHADER = `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  if (material.emissive.r > ${MARK / 2}.0) { material.emissive = vec3(0.0); material.diffuse = u_status; }
}`

/** `id`: what a pick of it gives. */
export async function readModel(from: UsableModel, file: Look['file'], id?: PickId): Promise<Look> {
  const { statusPart = 'status', gearPart = 'gear', spinParts = [] } = from, axes = fileToAircraft(from)
  const shader = new CustomShader({ uniforms: { u_status: { type: UniformType.VEC3, value: new Cartesian3(1, 1, 1) } }, fragmentShaderText: STATUS_SHADER })
  let hasStatus = false, hasGear = false
  const model = await Model.fromGltfAsync({
    url: addressOf(from, file), ...(id ? { id } : {}), customShader: shader, show: false, shadows: ShadowMode.CAST_ONLY, silhouetteColor: Color.WHITE.clone(),
    upAxis: Axis.Z, forwardAxis: Axis.X, // that is: as it is in the file
    incrementallyLoadTextures: false,  // or it would be drawn grey first
    gltfCallback(gltf: Gltf) {         // before the file is read any further
      for (const material of gltf.materials ?? []) if (material.name === statusPart) {
        hasStatus = true
        material.emissiveFactor = [MARK, 0, 0]
        delete material.emissiveTexture
      }
      hasGear = (gltf.nodes ?? []).some(({ name }) => name === gearPart)
    },
  }) as Model
  // Cesium would draw the sky round each model again every kilometre it flies, and read it back from the graphics card,
  // which holds up the frame. The light it starts with will do for all.
  model.environmentMapManager.enabled = false
  const spinning = spinParts.map(({ node }) => ({ node, angleDeg: 0 }))
  const matrix = new Matrix4(), turn = new Matrix4()
  let gearIsDown = true
  const fromAxes = Matrix4.inverse(axes, new Matrix4())
  return {
    from, file, model, hasStatus, hasGear, spinning, size: { ...UNKNOWN }, scale: [1, 1, 1],
    place(frame) { model.modelMatrix = Matrix4.multiply(frame, axes, matrix) },
    frameDrawn: () => Matrix4.multiply(model.modelMatrix, fromAxes, new Matrix4()),
    statusShown() { const { x, y, z } = (shader.uniforms as Record<string, { value: Cartesian3 }>)['u_status']!.value; return new Color(x, y, z) },
    gearShown: () => (hasGear ? model.getNode(gearPart).show : undefined),
    status({ red, green, blue }) { shader.setUniform('u_status', new Cartesian3(red, green, blue)) },
    gear(down) {
      if (!hasGear || down === gearIsDown) return
      model.getNode(gearPart).show = gearIsDown = down
    },
    spin(turning) {
      spinParts.forEach(({ node: name, axis: [x, y, z], turnsPerSecond }, i) => {
        const node = model.getNode(name) as ReturnType<Model['getNode']> | undefined
        if (!node) return
        const angle = (((turning / 1000) * turnsPerSecond) % 1) * 2 * Math.PI
        Matrix4.fromTranslationQuaternionRotationScale(Cartesian3.ZERO, Quaternion.fromAxisAngle(new Cartesian3(x, y, z), angle), ONE, turn)
        node.matrix = Matrix4.multiply(node.originalMatrix, turn, new Matrix4())
        spinning[i]!.angleDeg = (angle * 180) / Math.PI
      })
    },
  }
}
const ONE = new Cartesian3(1, 1, 1)
