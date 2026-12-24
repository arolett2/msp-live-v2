// Loads the models that choose.ts names and keeps one drawn for each aircraft. The old one stays until the new one can be
// drawn, and the next best takes the place of one that cannot be loaded. The aircraft layer and the models page use it.
import { Axis, Cartesian3, Color, CustomShader, Matrix3, Matrix4, Model, Quaternion, Resource, ShadowMode, Transforms, UniformType } from 'cesium'
import type { PrimitiveCollection } from 'cesium'
import type { Catalog } from '@msp-live/engine/shared'
import type { AircraftModel, Ms, Vec3 } from '@msp-live/model'
import { fromFile, stretch } from './choose.ts'
import type { ModelChoice, UsableModel } from './choose.ts'
import { markMaterial } from './glb.ts'

const RETRY_MS = 30_000                // a model that did not load is tried again after this
const STATUS_SHADER = `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  if (material.emissive.r < 0.0) { material.diffuse = u_status; material.emissive = vec3(0.0); }
}`

export interface Size { lengthM: number; spanM: number }

/** A model that is ready. `cesium` is for show, outline and the like; where it stands is set with place(). */
export interface ReadyModel {
  readonly model: UsableModel
  readonly cesium: Model
  readonly hasStatus: boolean
  readonly hasGear: boolean
  /** Where these are, in metres from the aircraft's own origin, at the size it is drawn. */
  readonly wheels: readonly { at: Vec3; main: boolean }[]
  readonly lights: NonNullable<AircraftModel['lights']>
  /** Origin on the earth, heading in degrees from north, nose up in radians. Returns the way from the aircraft's metres to the world,
   * in the same matrix each time. */
  place(origin: Cartesian3, headingDeg: number, noseUpRad: number): Matrix4
  setStatus(colour: Color): void
  setGear(shown: boolean): void
  /** Rotors and propellers, by the real clock. */
  spin(realNow: Ms): void
}

export interface ModelSlot {
  /** What can be drawn now. It changes only in ModelLoader.update. */
  readonly current: ReadyModel | undefined
  /** The folder of a model on its way. */
  readonly loading: string | undefined
  /** Best first, from chooseModels, and how large each is drawn. `far`: the simpler file where a model has one. */
  want(choices: readonly ModelChoice[], sizeOf: (choice: ModelChoice) => Size | undefined, options?: { far?: boolean }): void
  dispose(): void
}

export interface ModelLoader {
  /** Its models go into this collection and carry this id when they are clicked. */
  slot(into: PrimitiveCollection, id?: object, options?: { minimumPixelSize?: number }): ModelSlot
  /** Once at the start of each frame, before anything reads `current`. */
  update(realNow: Ms): void
  /** After the list of models has changed. */
  forgetAllBut(models: readonly UsableModel[]): void
  /** What is on its way, for `waits`. */
  waiting(): string | undefined
}

interface Loaded { file: Uint8Array; marked: boolean; nodes: ReadonlySet<string> }
interface Coming { url: string; choice: ModelChoice; ready?: Drawable; failed?: unknown; dropped: boolean }
interface Drawable extends ReadyModel { readonly url: string; resize(size: Size | undefined): void; remove(): void }

export function createModelLoader(catalog: () => Catalog): ModelLoader {
  const files = new Map<string, Promise<Loaded>>(), failedAt = new Map<string, Ms>(), slots = new Set<{ update(): void; slot: ModelSlot }>()
  let now: Ms = 0

  function read(url: string, { statusPart = 'status' }: AircraftModel): Promise<Loaded> {
    let file = files.get(url)
    if (!file) {
      file = (async () => markMaterial(await new Resource({ url }).fetchArrayBuffer()!, statusPart))()
      files.set(url, file)
      file.catch(() => { files.delete(url) })
    }
    return file
  }

  async function load(coming: Coming, into: PrimitiveCollection, id: object | undefined, minimumPixelSize: number): Promise<void> {
    const { url, choice: { model } } = coming, { file, marked, nodes } = await read(url, model)
    if (coming.dropped) return
    const shader = new CustomShader({ uniforms: { u_status: { type: UniformType.VEC3, value: new Cartesian3(1, 1, 1) } }, fragmentShaderText: STATUS_SHADER })
    // Cesium takes the bytes of a file as `gltf`, which its types leave out. From the address it knows which copies are
    // the same file. Its own turning of the axes is switched off: place() does it.
    const bytes = { gltf: file } as unknown as { url: string }
    const cesium = await Model.fromGltfAsync({
      ...bytes, basePath: url, upAxis: Axis.Z, forwardAxis: Axis.X, show: false, customShader: shader, shadows: ShadowMode.CAST_ONLY,
      minimumPixelSize, incrementallyLoadTextures: false, ...(id ? { id } : {}),
    })
    const remove = (): void => { into.remove(cesium); shader.destroy() }
    if (coming.dropped) { cesium.destroy(); shader.destroy(); return }
    cesium.errorEvent.addEventListener((error: unknown) => { coming.failed = error })
    into.add(cesium)
    coming.ready = drawable(url, model, cesium, shader, { marked, nodes }, remove, catalog)
  }

  function slot(into: PrimitiveCollection, id?: object, { minimumPixelSize = 0 }: { minimumPixelSize?: number } = {}): ModelSlot {
    let current: Drawable | undefined, coming: Coming | undefined
    let choices: readonly ModelChoice[] = [], far = false, sizeOf: (choice: ModelChoice) => Size | undefined = () => undefined
    const urlOf = ({ model }: ModelChoice): string => model.baseUrl + (far && model.farFile ? model.farFile : model.file)
    const drop = (): void => { if (coming) { coming.dropped = true; coming.ready?.remove(); coming = undefined } }

    function begin(choice: ModelChoice): void {
      const mine: Coming = coming = { url: urlOf(choice), choice, dropped: false }
      load(mine, into, id, minimumPixelSize).catch((error: unknown) => { mine.failed = error })
    }
    const mine = {
      update(): void {
        if (coming?.failed !== undefined) {
          console.warn(`The model "${coming.choice.model.id}" cannot be loaded.`, coming.failed)
          failedAt.set(coming.url, now)
          drop()
        }
        // Drawn once unseen, it can be drawn at once.
        if (coming?.ready?.cesium.ready) {
          current?.remove()
          current = coming.ready
          coming = undefined
        }
        const best = choices.find((choice) => !failedAt.has(urlOf(choice)))
        if (choices.length === 0) { drop(); current?.remove(); current = undefined }
        else if (!best || urlOf(best) === current?.url) { drop(); if (best) current!.resize(sizeOf(best)) }
        else if (urlOf(best) !== coming?.url) { drop(); begin(best) }
        else if (coming.ready) coming.ready.resize(sizeOf(best))
      },
      slot: {
        get current() { return current },
        get loading() { return coming?.choice.model.id },
        want(wanted, size, options) { choices = wanted; sizeOf = size; far = options?.far ?? false },
        dispose() { drop(); current?.remove(); current = undefined; slots.delete(mine) },
      } satisfies ModelSlot,
    }
    slots.add(mine)
    return mine.slot
  }

  return {
    slot,
    update(realNow) {
      now = realNow
      for (const [url, at] of failedAt) if (now - at > RETRY_MS || now < at) failedAt.delete(url)
      for (const one of slots) one.update()
    },
    forgetAllBut(models) {
      for (const url of files.keys()) if (!models.some(({ baseUrl }) => url.startsWith(baseUrl))) files.delete(url)
    },
    waiting() {
      for (const { slot } of slots) if (slot.loading !== undefined) return `the model ${slot.loading}`
      return undefined
    },
  }
}

function drawable(url: string, model: UsableModel, cesium: Model, shader: CustomShader, { marked, nodes }: Pick<Loaded, 'marked' | 'nodes'>, remove: () => void, catalog: () => Catalog): Drawable {
  const { wheels = [], lights = {}, gearPart = 'gear', spinParts = [] } = model
  // From the file to the aircraft's metres, before it is stretched.
  const [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => fromFile(model, axis)) as [Vec3, Vec3, Vec3]
  const turned = Matrix4.fromRotationTranslation(new Matrix3(x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]))
  const toAircraft = new Matrix4(), frame = new Matrix4(), spinning = spinParts.filter(({ node }) => nodes.has(node))
  let scale: Vec3 | undefined, atWheels: { at: Vec3; main: boolean }[] = [], atLights: ReadyModel['lights'] = {}, gear = true, status: Color | undefined

  function resize(size: Size | undefined): void {
    const next = stretch(model, size, catalog())
    if (scale?.every((v, i) => v === next[i])) return
    scale = next
    const stretched = ([x, y, z]: Vec3): Vec3 => [x * next[0], y * next[1], z * next[2]]
    Matrix4.multiply(Matrix4.fromScale(new Cartesian3(...next)), turned, toAircraft)
    atWheels = wheels.map(({ at, main }) => ({ at: stretched(at), main }))
    atLights = Object.fromEntries(Object.entries(lights).map(([name, at]) => [name, stretched(at)]))
  }
  resize(undefined)
  return {
    url, model, cesium, resize, remove, hasStatus: marked, hasGear: nodes.has(gearPart),
    get wheels() { return atWheels },
    get lights() { return atLights },
    place(origin, headingDeg, noseUpRad) {
      const h = headingDeg * Math.PI / 180, sin = Math.sin(h), cos = Math.cos(h), up = Math.sin(noseUpRad), level = Math.cos(noseUpRad)
      // Columns: to the left wing, up and to the nose, each as east, north and up.
      const turn = new Matrix3(-cos, -up * sin, level * sin, sin, -up * cos, level * cos, 0, level, up)
      Matrix4.multiplyByMatrix3(Transforms.eastNorthUpToFixedFrame(origin), turn, frame)
      cesium.modelMatrix = Matrix4.multiply(frame, toAircraft, new Matrix4())
      return frame
    },
    setStatus(colour) {
      if (status && Color.equals(status, colour)) return
      status = Color.clone(colour)
      shader.setUniform('u_status', new Cartesian3(colour.red, colour.green, colour.blue))
    },
    setGear(shown) {
      if (shown === gear || !nodes.has(gearPart)) return
      gear = shown
      cesium.getNode(gearPart).show = shown
    },
    spin(realNow) {
      for (const { node: name, axis, turnsPerSecond } of spinning) {
        const node = cesium.getNode(name), turns = realNow / 1000 * turnsPerSecond % 1
        const turn = Matrix3.fromQuaternion(Quaternion.fromAxisAngle(new Cartesian3(...axis), turns * 2 * Math.PI))
        node.matrix = Matrix4.multiply(node.originalMatrix, Matrix4.fromRotationTranslation(turn), new Matrix4())
      }
    },
  }
}
