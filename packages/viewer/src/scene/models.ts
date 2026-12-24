// The model of each aircraft: which one, loading it, changing it for another without an empty frame, and what of it may
// be drawn in full. One Cesium model for each aircraft; Cesium itself shares files that are the same.
import { Axis, Cartesian3, Color, CustomShader, Matrix4, Model, Quaternion, ShadowMode, UniformType } from 'cesium'
import type { PrimitiveCollection } from 'cesium'
import type { AircraftId, Flight, Ms, Vec3 } from '@msp-live/model'
import type { StoreState } from '../state/store.ts'
import { chooseModels, drawnSize } from '../visuals/choose.ts'
import type { ModelChoice, ModelNeed, UsableModel } from '../visuals/choose.ts'
import { fileToAircraft } from './aircraft-frame.ts'
import type { PickId } from './layers.ts'

export interface Size { lengthM: number; spanM: number }
/** A model that can be drawn. */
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
interface Loading { url: string; full: boolean; choice: ModelChoice; file: Look['file']; look?: Look; broken?: boolean }
interface Craft {
  flight?: Flight; visuals?: StoreState['visuals']; catalog?: StoreState['catalog']; full?: boolean; failures?: number
  choice: ModelChoice | undefined
  need: ModelNeed
  size: Size
  drawn?: { look: Look; url: string; full: boolean }
  loading?: Loading
}

const IN_FULL = 12                     // so many of the nearest may use a heavy file; SPEC section 6
const HEAVY = 10_000                   // triangles
const AGAIN_MS = 60_000                // before a file that could not be loaded is asked for again
const UNKNOWN: Size = { lengthM: 37.6, spanM: 35.8 }

const isAirline = /^([A-Z]{3})\d/
function needOf({ typeCode, category, callsign, kind }: Flight): ModelNeed {
  const airline = isAirline.exec(callsign?.value ?? '')?.[1]
  return { kind, ...(typeCode ? { type: typeCode.value } : {}), ...(category ? { category: category.value } : {}), ...(airline ? { airline } : {}) }
}

export interface Wish { flight: Flight; near: boolean /* its model is drawn, or soon will be */; distanceM: number }

export interface Models {
  /** Once a frame, before anything of it is drawn: what each aircraft should look like. Others lose their models. */
  update(wishes: ReadonlyMap<AircraftId, Wish>, state: Pick<StoreState, 'visuals' | 'catalog'>, realNow: Ms): void
  /** The size it will have, also before its model is there. */
  sizeOf(id: AircraftId): Size
  look(id: AircraftId): Look | undefined
  loading(id: AircraftId): string | undefined // the model's folder
  dispose(): void
}

export function createModels(into: PrimitiveCollection): Models {
  const crafts = new Map<AircraftId, Craft>(), failed = new Map<string, Ms>()
  let disposed = false, now: Ms = 0, failures = 0 // changes when `failed` does

  const isHeavy = ({ triangles }: UsableModel): boolean => triangles > HEAVY
  /** The heavy file, or the better one of two. */
  const isFull = (model: UsableModel, file: Look['file']): boolean => file === 'near' && (isHeavy(model) || model.farFile !== undefined)

  // ---------------------------------------------------------------- loading

  function load(id: AircraftId, craft: Craft, choice: ModelChoice, file: Look['file'], url: string): void {
    const loading: Loading = craft.loading = { url, choice, file, full: isFull(choice.model, file) }
    readModel(choice.model, file, url, { aircraftId: id }).then((look) => {
      if (disposed || craft.loading !== loading || crafts.get(id) !== craft) { look.model.destroy(); return }
      look.model.errorEvent.addEventListener((error: unknown) => fail(craft, loading, error)) // some faults show only now
      into.add(look.model)
      loading.look = look
    }, (error: unknown) => fail(craft, loading, error))
  }
  function fail(craft: Craft, loading: Loading, error: unknown): void {
    if (!failed.has(loading.url)) console.warn(`The model ${loading.choice.model.id} cannot be loaded. The next best one is drawn.`, error)
    failed.set(loading.url, now)
    failures++
    if (craft.loading === loading) loading.broken = true // it is taken away in the next frame, not while Cesium is at it
  }
  function cancel(craft: Craft): void {
    if (craft.loading?.look) into.remove(craft.loading.look.model)
    delete craft.loading
  }
  function undraw(craft: Craft): void {
    if (craft.drawn) into.remove(craft.drawn.look.model)
    delete craft.drawn
  }
  // The old one is drawn until the new one can be. Cesium says so after the frame in which it was made ready.
  function swap(craft: Craft): void {
    const { loading } = craft
    if (!loading?.look?.model.ready) return
    undraw(craft)
    craft.drawn = { look: loading.look, url: loading.url, full: loading.full }
    delete craft.loading
  }

  // ---------------------------------------------------------------- choosing

  function choose(id: AircraftId, craft: Craft, { flight, near }: Wish, { visuals, catalog }: Pick<StoreState, 'visuals' | 'catalog'>, mayBeFull: boolean): void {
    const isSame = craft.flight === flight && craft.visuals === visuals && craft.catalog === catalog && craft.full === mayBeFull
    if (craft.loading?.broken) cancel(craft)
    if (!isSame || craft.failures !== failures) {
      craft.need = needOf(flight)
      const choices = chooseModels(visuals?.aircraft ?? [], craft.need, catalog, { light: !mayBeFull })
      const urlOf = (choice: ModelChoice): string => addressOf(choice.model, fileFor(choice.model, mayBeFull))
      craft.choice = choices.find((choice) => !failed.has(urlOf(choice)))
      const info = catalog.info(craft.need.type)
      craft.size = (craft.choice && drawnSize(craft.choice, craft.need, catalog))
        ?? (info.lengthM !== undefined && info.spanM !== undefined ? { lengthM: info.lengthM, spanM: info.spanM } : UNKNOWN)
      Object.assign(craft, { flight, visuals, catalog, full: mayBeFull, failures })
    }
    const { choice, drawn } = craft
    if (!choice) {                     // the list of models is empty, or none of them loads
      cancel(craft)
      return undraw(craft)
    }
    const file = fileFor(choice.model, mayBeFull), url = addressOf(choice.model, file)
    if (drawn?.url === url) {
      cancel(craft)
      if (drawn.look.size !== craft.size) stretch(drawn.look, craft.size, craft)
    } else if (craft.loading?.url === url) {
      if (craft.loading.look && craft.loading.look.size !== craft.size) stretch(craft.loading.look, craft.size, craft)
    } else if (near || drawn) {
      cancel(craft)
      load(id, craft, choice, file, url)
    }
  }
  const fileFor = (model: UsableModel, mayBeFull: boolean): Look['file'] => (model.farFile === undefined || mayBeFull ? 'near' : 'far')
  const addressOf = ({ baseUrl, file, farFile }: UsableModel, which: Look['file']): string => baseUrl + (which === 'far' ? farFile! : file)
  // What a model is stretched from: its own size, or that of the first type it is meant for.
  function stretch(look: Look, size: Size, { catalog }: Craft): void {
    const { sizeM, draws } = look.from, info = catalog?.info(draws[0]?.type)
    const lengthM = sizeM?.length ?? info?.lengthM ?? size.lengthM, spanM = sizeM?.span ?? info?.spanM ?? size.spanM
    look.size = size
    look.scale = [size.spanM / spanM, size.lengthM / lengthM, size.lengthM / lengthM]
  }

  return {
    update(wishes, state, realNow) {
      now = realNow
      for (const [url, at] of failed) if (now - at > AGAIN_MS) { failed.delete(url); failures++ }
      for (const [id, craft] of crafts) if (!wishes.has(id)) { cancel(craft); undraw(craft); crafts.delete(id) }
      for (const craft of crafts.values()) swap(craft)

      const nearest = new Set([...wishes].filter(([, { near }]) => near).sort((a, b) => a[1].distanceM - b[1].distanceM).slice(0, IN_FULL).map(([id]) => id))
      const usesFull = ({ drawn, loading }: Craft): boolean => (drawn?.full ?? false) || (loading?.full ?? false)
      let full = [...crafts.values()].filter(usesFull).length
      for (const [id, wish] of wishes) {
        let craft = crafts.get(id)
        if (!craft) crafts.set(id, craft = { choice: undefined, need: { kind: wish.flight.kind }, size: UNKNOWN })
        // One that comes near waits until another one has given its place up, so there are never more.
        const before = usesFull(craft)
        choose(id, craft, wish, state, nearest.has(id) && (before || full < IN_FULL))
        full += Number(usesFull(craft)) - Number(before)
      }
    },
    sizeOf: (id) => crafts.get(id)?.size ?? UNKNOWN,
    look: (id) => crafts.get(id)?.drawn?.look,
    loading: (id) => crafts.get(id)?.loading?.choice.model.id,
    dispose() {
      disposed = true
      for (const craft of crafts.values()) { cancel(craft); undraw(craft) }
      crafts.clear()
    },
  }
}

// ---------------------------------------------------------------- one file

interface Gltf { materials?: { name?: string; emissiveFactor?: number[]; emissiveTexture?: unknown }[]; nodes?: { name?: string }[] }

// A shader is not told which material it draws. So the one for the status colour gets a glow that no real one has.
const MARK = 1000
const STATUS_SHADER = `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  if (material.emissive.r > ${MARK / 2}.0) { material.emissive = vec3(0.0); material.diffuse = u_status; }
}`

async function readModel(from: UsableModel, file: Look['file'], url: string, id: PickId): Promise<Look> {
  const { statusPart = 'status', gearPart = 'gear', spinParts = [] } = from, axes = fileToAircraft(from)
  const shader = new CustomShader({ uniforms: { u_status: { type: UniformType.VEC3, value: new Cartesian3(1, 1, 1) } }, fragmentShaderText: STATUS_SHADER })
  let hasStatus = false, hasGear = false
  const model = await Model.fromGltfAsync({
    url, id, customShader: shader, show: false, shadows: ShadowMode.CAST_ONLY, silhouetteColor: Color.WHITE.clone(),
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
