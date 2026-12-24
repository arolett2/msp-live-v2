// Slot 'aircraft': icons from far, models from near, the ring under what stands on the ground, and aircraft lights. It
// writes how much room each one takes on the screen, for the labels.
import {
  BillboardCollection, BoundingSphere, Cartesian2, Cartesian3, Cartographic, Color, ComponentDatatype, Geometry, GeometryAttribute, GeometryInstance,
  Material, MaterialAppearance, Math as CesiumMath, Matrix4, Primitive, PrimitiveCollection, PrimitiveType, SceneTransforms, Transforms,
} from 'cesium'
import type { Billboard, GeometryAttributes, Scene } from 'cesium'
import type { AircraftId, AircraftKind, Ms, Vec3 } from '@msp-live/model'
import { originHeight } from '@msp-live/motion'
import type { DrawnPose } from '@msp-live/motion'
import type { SceneStore } from '../state/store.ts'
import type { DrawnAircraft } from '../testing/surface.ts'
import type { Look } from '../visuals/load.ts'
import { inWorld, standAt } from './aircraft-frame.ts'
import { createAircraftLights } from './aircraft-lights.ts'
import type { Lit } from './aircraft-lights.ts'
import { lensOf } from './cesium.ts'
import { ROLE_COLOURS, SELECTED_COLOUR, hexOf } from './colours.ts'
import { ICON_ART, ICON_PX, drawIcon } from './icons.ts'
import type { LayerFrame, PickId, SceneLayer } from './layers.ts'
import { MODEL_MIN_PX, lod, smallnessOf } from './lod.ts'
import type { Lod } from './lod.ts'
import { createModels } from './models.ts'
import type { Wish } from './models.ts'

const SELECTED_ICON = 1.2              // times as large
const LOAD_FROM_PX = 12                // about twice as far away as a model is first drawn
const LOAD_WITHIN_M = 24_000
const OUTLINE_PX = { others: 1, selected: 2.5 }
const SILHOUETTE = 2                   // Cesium's silhouetteSize draws a line half as wide, in CSS px
const RING = { least: 4, ofSize: 0.55, inner: 0.92, heightM: 0.4, opacity: 0.6, everyMs: 2000 }

interface Craft {
  icon: Billboard; kind: AircraftKind
  ring?: { primitive: Primitive; material: Material }
  detail?: Lod
  body?: Body                          // while it is drawn as a model
}
interface Body { look: Look; frame: Matrix4; enlarged: number }

function create(scene: Scene, store: SceneStore) {
  const { camera, canvas } = scene
  const icons = scene.primitives.add(new BillboardCollection()) as BillboardCollection
  const rings = scene.primitives.add(new PrimitiveCollection()) as PrimitiveCollection
  const models = createModels(scene.primitives.add(new PrimitiveCollection()) as PrimitiveCollection), lights = createAircraftLights(scene)
  const crafts = new Map<AircraftId, Craft>(), pictures = new Map<AircraftKind, HTMLCanvasElement>()

  const pictureOf = (kind: AircraftKind): HTMLCanvasElement => {
    let picture = pictures.get(kind)
    if (!picture) pictures.set(kind, picture = drawIcon(kind))
    return picture
  }
  function make(id: AircraftId, kind: AircraftKind): Craft {
    const icon = icons.add({
      id: { aircraftId: id } satisfies PickId, position: Cartesian3.ZERO, width: ICON_PX, height: ICON_PX, show: false, disableDepthTestDistance: Infinity,
    }) as Billboard
    icon.setImage(`icon-${kind}`, pictureOf(kind)) // by name, so that all share one picture
    return { icon, kind }
  }
  function remove(id: AircraftId, { icon, ring }: Craft): void {
    icons.remove(icon)
    if (ring) rings.remove(ring.primitive)
    crafts.delete(id)
    store.footprints.delete(id)
  }

  // ---------------------------------------------------------------- places on the canvas

  function onCanvas(at: Cartesian3): Cartesian2 | undefined {
    if (Cartesian3.dot(Cartesian3.subtract(at, camera.positionWC, new Cartesian3()), camera.directionWC) <= 0) return undefined
    return SceneTransforms.worldToWindowCoordinates(scene, at)
  }
  // The nose as the camera sees it, so that an icon points where the aircraft goes in any view, and lies on its model.
  // Turning it by the heading alone is right only from straight above.
  function turnIcon(icon: Billboard, at: Cartesian3, { headingDeg, attitude }: DrawnPose, distanceM: number): void {
    const ahead = Math.max(20, distanceM * 0.02), from = onCanvas(at), to = onCanvas(inWorld(standAt(at, headingDeg, attitude, ONE), [0, 0, ahead]))
    const x = from && to ? to.x - from.x : 0, y = from && to ? to.y - from.y : 0
    if (Math.hypot(x, y) > 0.1) {
      icon.alignedAxis = Cartesian3.ZERO
      icon.rotation = -Math.atan2(x, -y)
    } else {
      icon.alignedAxis = Cartesian3.UNIT_Z
      icon.rotation = -CesiumMath.toRadians(headingDeg)
    }
  }
  /** The room a model takes, from the points that stick out: nose, tail, wing tips and the top of the fin. */
  function outreach({ look: { size, scale }, frame }: Body, at: Cartesian3): { halfWidthPx: number; topPx: number } {
    const middle = onCanvas(at), l = size.lengthM / 2 / scale[2], w = size.spanM / 2 / scale[0], fin = 0.3 * 2 * l
    let top = 0, wide = 0
    for (const point of [[0, 0, l], [0, fin / 2, l], [0, 0, -l], [0, fin, -l], [w, 0, 0], [-w, 0, 0]] as Vec3[]) {
      const place = middle && onCanvas(inWorld(frame, point))
      if (!place) continue
      top = Math.max(top, middle.y - place.y)
      wide = Math.max(wide, Math.abs(place.x - middle.x))
    }
    return { topPx: Math.min(400, Math.max(MODEL_MIN_PX / 2, top)), halfWidthPx: Math.max(MODEL_MIN_PX / 2, wide) }
  }

  // ---------------------------------------------------------------- drawing

  function drawModel(look: Look, { lon, lat, headingDeg, attitude, wheelHeightM, gearDown }: DrawnPose, { modelPx, trueSizePx }: Lod, colour: Color, outlinePx: number, realNow: Ms): Body {
    const { model, from: { wheels = [] } } = look, enlarged = modelPx / trueSizePx
    const scale: Vec3 = [look.scale[0] * enlarged, look.scale[1] * enlarged, look.scale[2] * enlarged]
    // It stands on its wheels: nose up it turns about the main ones.
    const frame = standAt(Cartesian3.fromDegrees(lon, lat, originHeight(wheels, scale, attitude, wheelHeightM)), headingDeg, attitude, scale)
    look.place(frame)
    look.status(colour)
    look.gear(gearDown)
    look.spin(realNow)
    model.silhouetteColor = colour
    model.silhouetteSize = outlinePx * SILHOUETTE
    model.show = true
    return { look, frame, enlarged }
  }
  function drawRing(craft: Craft, { lon, lat }: DrawnPose, { size }: Look, colour: Color, realNow: Ms): void {
    craft.ring ??= makeRing(rings)
    const { primitive, material } = craft.ring, radius = Math.max(RING.least, RING.ofSize * Math.max(size.lengthM, size.spanM))
    const place = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat, RING.heightM))
    primitive.modelMatrix = Matrix4.multiplyByUniformScale(place, radius, place)
    const pulse = store.reducedMotion ? 1 : 0.7 + 0.3 * Math.cos(((realNow % RING.everyMs) / RING.everyMs) * 2 * Math.PI)
    Color.clone(colour, colourOf(material)).alpha = RING.opacity * pulse
    primitive.show = true
  }

  // CSS px that one metre takes at a distance of one metre. Cesium's angle is across the longer side.
  const pxPerMetre = (): number => Math.max(canvas.clientWidth, canvas.clientHeight) / 2 / Math.tan(lensOf(camera).fov! / 2)

  return {
    update({ realNow, night }: LayerFrame): void {
      const { state, shown } = store, { ui: { selected, hudHidden }, film } = state, perMetre = pxPerMetre()
      for (const [id, craft] of crafts) if (!shown?.flights.has(id) || !store.drawn.has(id)) remove(id, craft)

      const wishes = new Map<AircraftId, Wish>(), places = new Map<AircraftId, Cartesian3>()
      for (const [id, pose] of store.drawn) {
        const flight = shown?.flights.get(id)
        if (!flight) continue
        const at = Cartesian3.fromDegrees(pose.lon, pose.lat, pose.trackingHeightM), distanceM = Cartesian3.distance(at, camera.positionWC), { lengthM, spanM } = models.sizeOf(id)
        const sizePx = (Math.max(lengthM, spanM) * perMetre) / distanceM
        places.set(id, at)
        wishes.set(id, { flight, distanceM, sizePx, near: distanceM < LOAD_WITHIN_M && sizePx > LOAD_FROM_PX && store.isShown(id) })
      }
      models.update(wishes, state, realNow)

      const lit = new Map<AircraftId, Lit>()
      for (const [id, { flight, distanceM }] of wishes) {
        const pose = store.drawn.get(id)!, at = places.get(id)!
        let craft = crafts.get(id)
        if (!craft) crafts.set(id, craft = make(id, flight.kind))
        if (craft.kind !== flight.kind) craft.icon.setImage(`icon-${craft.kind = flight.kind}`, pictureOf(flight.kind))

        const visible = store.isShown(id), isSelected = id === selected, isSubject = film !== undefined && id === film.subject
        const colour = isSelected ? SELECTED_COLOUR : ROLE_COLOURS[flight.role.value]
        const look = models.look(id), { lengthM, spanM } = look?.size ?? models.sizeOf(id)
        const detail = craft.detail = lod(Math.max(lengthM, spanM), distanceM, perMetre, pose.onSurface, smallnessOf(flight.category?.value), craft.body !== undefined)

        delete craft.body
        if (look) look.model.show = false
        if (craft.ring) craft.ring.primitive.show = false
        if (look && visible && detail.modelShown) {
          // What a camera films is not picked out: through its long lens an outline smears into a halo.
          craft.body = drawModel(look, pose, detail, colour, hudHidden || isSubject ? 0 : isSelected ? OUTLINE_PX.selected : OUTLINE_PX.others, realNow)
          if (pose.onSurface && !hudHidden) drawRing(craft, pose, look, colour, realNow)
        }

        // Never both, and an icon goes only for a model that is there. In a close shot the others are models or nothing.
        const { icon, body } = craft, opacity = pose.fade
        icon.show = visible && !body && opacity > 0.01 && !(film?.close && !isSubject)
        if (icon.show) {
          icon.position = at
          icon.color = colour.withAlpha(opacity)
          icon.scale = (detail.iconPx / (ICON_PX * ICON_ART)) * (isSelected ? SELECTED_ICON : 1)
          turnIcon(icon, at, pose, distanceM)
        }

        if (body) store.footprints.set(id, outreach(body, at))
        else if (icon.show) store.footprints.set(id, { halfWidthPx: detail.iconPx / 2, topPx: detail.iconPx / 2 })
        else store.footprints.delete(id)
        if (body || icon.show) lit.set(id, { flight, pose, at, ...(body ? { body: { frame: body.frame, lights: look!.from.lights, lengthM: look!.size.lengthM / look!.scale[2] } } : {}) })
      }
      lights.update(lit, night, realNow, store.reducedMotion)
    },
    dispose(): void {
      models.dispose()
      for (const [id, craft] of crafts) remove(id, craft)
    },

    // ---------------------------------------------------------------- what is drawn, read back

    report(id: AircraftId): Partial<DrawnAircraft> {
      const craft = crafts.get(id), loading = models.loading(id)
      if (!craft) return {}
      const { icon, kind, detail, body, ring } = craft
      return {
        ...(detail ? { trueSizePx: detail.trueSizePx } : {}), ...(loading === undefined ? {} : { modelLoading: loading }), lights: lights.report(id),
        ...(icon.show ? { icon: {
          glyph: kind, sizePx: icon.scale * ICON_PX * ICON_ART, opacity: icon.color.alpha, colour: hexOf(icon.color), noseDeg: turned(-CesiumMath.toDegrees(icon.rotation)),
        } } : {}),
        ...(body?.look.model.ready ? { model: reportModel(body) } : {}),
        ...(ring?.primitive.show ? { ring: { widthM: 2 * Matrix4.getScale(ring.primitive.modelMatrix, new Cartesian3()).x, opacity: colourOf(ring.material).alpha } } : {}),
      }
    },
  }

  function reportModel({ look, enlarged }: Body): NonNullable<DrawnAircraft['model']> {
    const { model, from, file, size, scale, hasStatus, hasGear } = look, frame = look.frameDrawn()
    const origin = Matrix4.getTranslation(frame, new Cartesian3()), half = size.lengthM / 2 / scale[2]
    const nose = onCanvas(inWorld(frame, [0, 0, half])), tail = onCanvas(inWorld(frame, [0, 0, -half]))
    const toLocal = Matrix4.inverseTransformation(Transforms.eastNorthUpToFixedFrame(origin), new Matrix4())
    const ahead = Matrix4.multiplyByPointAsVector(toLocal, Matrix4.multiplyByPointAsVector(frame, Cartesian3.UNIT_Z, new Cartesian3()), new Cartesian3())
    const x = nose && tail ? nose.x - tail.x : 0, y = nose && tail ? nose.y - tail.y : 0, stretched = Matrix4.getScale(frame, new Cartesian3())
    const gear = look.gearShown()
    return {
      id: from.id, file, lengthPx: Math.hypot(x, y), minimumScale: enlarged,
      lengthM: (2 * half * stretched.z) / enlarged, spanM: ((size.spanM / scale[0]) * stretched.x) / enlarged,
      noseDeg: turned(CesiumMath.toDegrees(Math.atan2(x, -y))), headingDeg: turned(CesiumMath.toDegrees(Math.atan2(ahead.x, ahead.y))),
      pitchDeg: CesiumMath.toDegrees(Math.atan2(ahead.z, Math.hypot(ahead.x, ahead.y))), originHeightM: heightOf(origin),
      wheels: (from.wheels ?? []).map(({ at, main }) => ({ at, main, heightM: heightOf(inWorld(frame, at)) })),
      ...(model.silhouetteSize > 0 ? { outline: { colour: hexOf(model.silhouetteColor), widthPx: model.silhouetteSize / SILHOUETTE } } : {}),
      ...(hasStatus ? { statusColour: hexOf(look.statusShown()) } : {}), ...(hasGear && gear !== undefined ? { gearShown: gear } : {}),
      spin: look.spinning.map((part) => ({ ...part })),
    }
  }
}

const ONE: Vec3 = [1, 1, 1]
const turned = (deg: number): number => ((deg % 360) + 360) % 360
const heightOf = (at: Cartesian3): number => Cartographic.fromCartesian(at).height
const colourOf = (material: Material): Color => (material.uniforms as { color: Color }).color

/** A flat ring of radius 1. */
function ringGeometry(): Geometry {
  const steps = 72, positions = new Float64Array(steps * 6), normals = new Float32Array(steps * 6), indices = new Uint16Array(steps * 6)
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * 2 * Math.PI, [a, b, c, d] = [2 * i, 2 * i + 1, 2 * ((i + 1) % steps), 2 * ((i + 1) % steps) + 1]
    ;[RING.inner, 1].forEach((radius, k) => {
      positions.set([radius * Math.cos(angle), radius * Math.sin(angle), 0], (a + k) * 3)
      normals.set([0, 0, 1], (a + k) * 3)
    })
    indices.set([a, b, d, a, d, c], i * 6)
  }
  const attribute = (componentDatatype: ComponentDatatype, values: Float64Array | Float32Array): GeometryAttribute => new GeometryAttribute({ componentDatatype, componentsPerAttribute: 3, values: values as Float32Array })
  return new Geometry({
    attributes: { position: attribute(ComponentDatatype.DOUBLE, positions), normal: attribute(ComponentDatatype.FLOAT, normals) } as unknown as GeometryAttributes,
    indices, primitiveType: PrimitiveType.TRIANGLES, boundingSphere: new BoundingSphere(Cartesian3.ZERO, 1),
  })
}
function makeRing(into: PrimitiveCollection): NonNullable<Craft['ring']> {
  const material = Material.fromType('Color', { color: Color.WHITE.clone() })
  const primitive = into.add(new Primitive({
    geometryInstances: new GeometryInstance({ geometry: ringGeometry() }), asynchronous: false, allowPicking: false,
    appearance: new MaterialAppearance({ material, flat: true, translucent: true, materialSupport: MaterialAppearance.MaterialSupport.BASIC }),
  })) as Primitive
  return { primitive, material }
}

export const aircraftLayer: SceneLayer = { slot: 'aircraft', id: 'built-in', create }
