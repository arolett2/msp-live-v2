// Slot 'labels': the names of aircraft, the airport's signs, gate names, the labels of the range rings, and the badge
// for the aircraft on the ground. Which of them are drawn is chosen in declutter.ts.
import {
  Cartesian2, Cartesian3, Cartographic, Color, HorizontalOrigin, LabelCollection, LabelStyle, Math as CesiumMath, SceneTransforms, VerticalOrigin,
} from 'cesium'
import type { Label, Scene } from 'cesium'
import type { AircraftId, AirportPack, Flight, LonLat } from '@msp-live/model'
import { NM_M, createField, emergencyOf, latLon } from '@msp-live/model'
import { nameOf } from '../state/list.ts'
import type { SceneStore } from '../state/store.ts'
import { lettersReady } from './private.ts'
import { AIRSPACE_M, ASKED_FOR, PRIORITY, claimOf, createDeclutter, nearness, overlap } from './declutter.ts'
import type { LabelWish, Rect } from './declutter.ts'
import type { LayerFrame, PickId, Placed, SceneLayer } from './layers.ts'

export type LabelKind = 'aircraft' | 'gate' | 'taxiway' | 'runway' | 'ring' | 'badge'
/** One label as it is drawn. The rectangle is on the canvas. */
export interface LabelReport { key: string; kind: LabelKind; text: string; opacity: number; rect: Rect; colour: string }
/** What this layer can say of itself besides `placed` and `report`. */
export interface LabelsInstance { labels(): LabelReport[]; readonly changes: number; readonly ready: boolean }

const CHECK_MS = 120
const EDGE_PX = 2
const ANCHOR_PX = 24                   // an aircraft nearer than this to a panel or the edge has no label: it alone would float there
const GAP_PX = 4, NO_FOOTPRINT_PX = 16 // between an aircraft and its label; how high an aircraft counts that nobody draws
const CLEAR_PX = 3, LAPS_PX = 6        // between a label and another aircraft before it comes; how far it may lie on one once it is there
const SIGN_M = 2                       // height of signs above the field
const LONGEST_TAXIWAY_MIN_M = 60       // shorter ones get no sign
const RINGS_NM = [5, 10, 20, 40]
const COUNTED = 3                      // the badge counts aircraft nearer than so many times the camera's height

// Text is drawn at twice its size and halved, so that it is sharp on a dense screen. Sizes here are before that.
const SCALE = 0.5
interface Style { px: number; weight: number; text: string; pill: string; pad: [x: number, y: number]; reachM: number; fromHeightM: number }
const style = (px: number, weight: number, text: string, pill: string, pad: [number, number], reachM = Infinity, fromHeightM = 0): Style => ({ px, weight, text, pill, pad, reachM, fromHeightM })
const STYLES: Record<LabelKind, Style> = {
  aircraft: style(24, 600, '#ffffff', 'rgba(12,16,22,0.78)', [12, 6]),
  badge: style(26, 700, '#14110a', 'rgba(255,196,64,0.94)', [16, 8]),
  runway: style(28, 800, '#ffffff', 'rgba(190,18,30,0.95)', [10, 4], 25_000),
  taxiway: style(22, 800, '#111111', 'rgba(250,204,21,0.95)', [8, 3], 1800),
  ring: style(20, 700, '#e8eef6', 'rgba(12,16,22,0.55)', [8, 3], Infinity, 12_000),
  gate: style(20, 700, '#d8ecff', 'rgba(12,16,22,0.72)', [8, 3], 900),
}
const KINDS = Object.keys(STYLES) as LabelKind[], COLOURED: LabelKind[] = ['badge', 'runway', 'taxiway']
const SELECTED = Color.fromCssColorString('#ffd84a'), ALARM = Color.fromCssColorString('rgba(200,20,20,0.95)')
const fontOf = ({ weight, px }: Style): string => `${weight} ${px}px -apple-system, system-ui, "Segoe UI", sans-serif`

interface Size { width: number; height: number }
interface Drawn extends Size { key: string; kind: LabelKind; label: Label }
interface Sign extends Drawn { name: string; kind: Exclude<LabelKind, 'aircraft' | 'badge'>; at: Cartesian3 }

function create(scene: Scene, store: SceneStore, pack: AirportPack) {
  const { camera, canvas } = scene, declutter = createDeclutter()
  const all = scene.primitives.add(new LabelCollection()) as LabelCollection
  const sizeOf = createMeasure()

  function add(key: string, kind: LabelKind, text: string, at: Cartesian3, id?: PickId): Drawn {
    const { pad, text: colour, pill } = STYLES[kind]
    const label = all.add({
      ...(id ? { id } : {}), position: at, text, font: fontOf(STYLES[kind]), scale: SCALE, style: LabelStyle.FILL, show: false,
      fillColor: Color.fromCssColorString(colour), showBackground: true, backgroundColor: Color.fromCssColorString(pill), backgroundPadding: new Cartesian2(...pad),
      horizontalOrigin: HorizontalOrigin.CENTER, verticalOrigin: kind === 'aircraft' ? VerticalOrigin.BOTTOM : VerticalOrigin.CENTER,
      disableDepthTestDistance: Infinity,
    })
    return { key, kind, label, ...sizeOf(kind, text) }
  }
  function rename(one: Drawn, text: string): void {
    if (one.label.text === text) return
    one.label.text = text
    Object.assign(one, sizeOf(one.kind, text))
  }
  const signs = signsOf(pack).map(({ kind, name, text, at }, i): Sign => {
    const place = Cartesian3.fromDegrees(at[0], at[1], SIGN_M)
    return { ...add(`${kind}:${name}:${i}`, kind, text, place), kind, name, at: place }
  })
  const badge = add('badge', 'badge', pack.shortName, Cartesian3.fromDegrees(pack.center.lon, pack.center.lat))
  const aircraft = new Map<AircraftId, Drawn>()

  // ---------------------------------------------------------------- where things are on the canvas

  function onCanvas(at: Cartesian3): Cartesian2 | undefined {
    if (Cartesian3.dot(Cartesian3.subtract(at, camera.positionWC, scratch), camera.directionWC) <= 0) return undefined
    return SceneTransforms.worldToWindowCoordinates(scene, at) as Cartesian2 | undefined
  }
  const middled = ({ x, y }: Cartesian2, { width, height }: Size): Rect => ({ x: x - width / 2, y: y - height / 2, width, height })
  const above = ({ x, y }: Cartesian2, liftPx: number, { width, height }: Size): Rect => ({ x: x - width / 2, y: y - liftPx - height, width, height })
  const liftOf = (id: AircraftId): number => (store.footprints.get(id)?.topPx ?? NO_FOOTPRINT_PX) + GAP_PX

  // ---------------------------------------------------------------- the choice

  function choose(realNow: number): void {
    const { state: { ui, film }, drawn } = store, flights = store.shown?.flights
    const { left, top } = canvas.getBoundingClientRect(), { clientWidth, clientHeight } = canvas, cameraHeightM = camera.positionCartographic.height
    const panels = film ? [] : store.coveredByPanels.map(({ x, y, width, height }): Rect => ({ x: x - left, y: y - top, width, height }))
    const wishes: LabelWish[] = [], taken: { id: AircraftId; rect: Rect }[] = []
    let onGround = 0

    // An airport sign never lies on an aircraft, and an aircraft's label never on another one.
    const seen = [...drawn.values()].map((pose) => {
      const at = Cartesian3.fromDegrees(pose.lon, pose.lat, pose.trackingHeightM), place = onCanvas(at), footprint = store.footprints.get(pose.aircraftId)
      if (footprint && place) {
        const r = Math.min(110, 0.84 * footprint.halfWidthPx) // an aircraft does not fill its box, and a very large one may be crossed
        taken.push({ id: pose.aircraftId, rect: { x: place.x - r, y: place.y - r, width: 2 * r, height: 2 * r } })
      }
      return { pose, at, place }
    })
    // One that is there may cover a little of an aircraft that passes; one that wants to come keeps clear. With a single
    // limit the labels of a busy ramp would come and go all the time.
    const covered = (rect: Rect, key: string, but?: AircraftId): boolean => {
      const marginPx = declutter.opacity(key, realNow) > 0 ? -LAPS_PX : CLEAR_PX
      return taken.some(({ id, rect: other }) => id !== but && overlap(other, rect, marginPx))
    }
    const cutOff = ({ x, y, width, height }: Rect, edge: number): boolean => x < edge || y < edge || x + width > clientWidth - edge || y + height > clientHeight - edge
    const floats = ({ x, y }: Cartesian2): boolean => cutOff({ x, y, width: 0, height: 0 }, ANCHOR_PX)
      || panels.some((panel) => x >= panel.x - ANCHOR_PX && x <= panel.x + panel.width + ANCHOR_PX && y >= panel.y - ANCHOR_PX && y <= panel.y + panel.height + ANCHOR_PX)

    if (!ui.hudHidden) {
      for (const { pose, at, place } of seen) {
        const { aircraftId: id, onSurface, groundSpeedKt } = pose, flight = flights?.get(id), distanceM = Cartesian3.distance(camera.positionWC, at)
        if (!flight) continue
        if (onSurface && flight.kind !== 'vehicle' && distanceM < cameraHeightM * COUNTED) onGround++
        const subject = film?.subject === id
        if (!place || !(subject || store.isShown(id))) continue
        const priority = claimOf({
          selected: ui.selected === id, hovered: ui.hovered === id, emergency: emergencyOf(flight) !== undefined, switchedOn: ui.layers.labels, kind: flight.kind, role: flight.role.value,
          named: flight.callsign !== undefined || flight.registration !== undefined, onSurface, groundSpeedKt, distanceM, cameraHeightM,
          drawnPx: 2 * (store.footprints.get(id)?.halfWidthPx ?? 0), ...(film ? { film: { subject, close: film.close } } : {}),
        })
        if (priority === undefined) continue
        const rect = above(place, liftOf(id), sizeOf('aircraft', textOf(flight)))
        if (priority < ASKED_FOR && (cutOff(rect, EDGE_PX) || floats(place) || covered(rect, id, id))) continue
        wishes.push({ key: id, rect, priority })
      }
      for (const sign of signs) {
        const { kind, at, key } = sign, { reachM, fromHeightM } = STYLES[kind], isRing = kind === 'ring', distanceM = Cartesian3.distance(camera.positionWC, at)
        if (!isRing && !ui.layers.surface) continue
        if (film && kind !== 'runway' && !(isRing && !film.close)) continue
        if (distanceM > reachM || cameraHeightM < fromHeightM) continue
        const place = onCanvas(at), rect = place && middled(place, sign)
        if (rect && !cutOff(rect, EDGE_PX) && (isRing || !covered(rect, key))) wishes.push({ key, rect, priority: PRIORITY[kind] - nearness(distanceM) })
      }
      if (cameraHeightM > AIRSPACE_M) {
        rename(badge, `${pack.shortName} · ${onGround} on ground`)
        const place = onCanvas(badge.label.position), rect = place && middled(place, badge)
        if (rect && !cutOff(rect, EDGE_PX)) wishes.push({ key: badge.key, rect, priority: PRIORITY.badge })
      }
    }
    declutter.check(realNow, wishes, panels)
  }

  // ---------------------------------------------------------------- drawing

  // Dimmer at night, so that labels do not glare against a dark scene. Signs are read by their colour, so they dim less.
  const dim = (css: string, by: number, alphaBy: number) => {
    const day = Color.fromCssColorString(css)
    return (night: number): Color => {
      const k = 1 - by * night
      return new Color(day.red * k, day.green * k, day.blue * k, day.alpha * (1 - alphaBy * night))
    }
  }
  const dimmed = new Map(KINDS.map((kind) => [kind, { text: dim(STYLES[kind].text, 0.18, 0), pill: COLOURED.includes(kind) ? dim(STYLES[kind].pill, 0.15, 0) : dim(STYLES[kind].pill, 0.45, 0.15) }]))
  let night = -1, colours = new Map<LabelKind, { text: Color; pill: Color }>()

  function draw({ key, kind, label }: Drawn, realNow: number, fade = 1, { text, pill } = colours.get(kind)!): void {
    const opacity = declutter.opacity(key, realNow) * fade
    label.show = opacity > 0.01
    if (!label.show) return
    label.fillColor = text.withAlpha(text.alpha * opacity, new Color())
    label.backgroundColor = pill.withAlpha(pill.alpha * opacity, new Color())
  }
  function drawAircraft(realNow: number): void {
    const { state: { ui }, drawn } = store
    for (const [id, { label }] of aircraft) if (!drawn.has(id)) { all.remove(label); aircraft.delete(id) }
    for (const [id, pose] of drawn) {
      if (declutter.opacity(id, realNow) === 0) {
        const old = aircraft.get(id)
        if (old) old.label.show = false
        continue
      }
      const at = Cartesian3.fromDegrees(pose.lon, pose.lat, pose.trackingHeightM), flight = store.shown?.flights.get(id)
      let one = aircraft.get(id)
      if (!one) {
        if (!flight) continue
        aircraft.set(id, one = add(id, 'aircraft', textOf(flight), at, { aircraftId: id }))
      } else if (flight) rename(one, textOf(flight))
      one.label.position = at
      one.label.pixelOffset = new Cartesian2(0, -liftOf(id))
      const { text, pill } = colours.get('aircraft')!, calls = flight && emergencyOf(flight)
      draw(one, realNow, pose.fade, calls ? { text, pill: ALARM } : { text: ui.selected === id ? SELECTED : text, pill })
    }
  }

  let checkedAt: number | undefined
  const shownNow = (): Drawn[] => (all.show ? [...aircraft.values(), ...signs, badge].filter(({ label }) => label.show) : [])
  function read({ key, kind, label, width, height }: Drawn): LabelReport | undefined {
    const place = onCanvas(label.position)
    if (!place) return undefined
    return {
      key, kind, text: label.text, opacity: label.fillColor.alpha,
      rect: kind === 'aircraft' ? above(place, -label.pixelOffset.y, { width, height }) : middled(place, { width, height }),
      colour: Color.clone(label.fillColor).withAlpha(1).toCssHexString(),
    }
  }
  return {
    update({ realNow, night: nightNow }: LayerFrame): void {
      all.show = !store.state.ui.hudHidden // at once, without a fade
      if (night !== nightNow) {
        night = nightNow
        colours = new Map([...dimmed].map(([kind, { text, pill }]) => [kind, { text: text(night), pill: pill(night) }]))
      }
      if (checkedAt === undefined || realNow - checkedAt >= CHECK_MS || realNow < checkedAt) {
        // Every 120 ms on the average, whatever the length of a frame.
        checkedAt = checkedAt !== undefined && realNow - checkedAt < 2 * CHECK_MS && realNow > checkedAt ? checkedAt + CHECK_MS : realNow
        choose(realNow)
      }
      drawAircraft(realNow)
      for (const sign of signs) draw(sign, realNow)
      draw(badge, realNow)
    },
    dispose(): void { scene.primitives.remove(all) },

    get changes() { return declutter.changes },
    get ready() { return !all.show || lettersReady(all) },
    labels: (): LabelReport[] => shownNow().flatMap((one) => read(one) ?? []),
    report(id: AircraftId) {
      const one = aircraft.get(id), label = one && all.show && one.label.show ? read(one) : undefined
      return label && { label }
    },
    placed: (): Placed[] => signs.filter(({ kind }) => kind !== 'ring').map(({ kind, name, label }) => {
      const { longitude, latitude, height } = Cartographic.fromCartesian(label.position)
      return {
        kind: kind === 'gate' ? kind : `sign-${kind}`, name, at: [[CesiumMath.toDegrees(longitude), CesiumMath.toDegrees(latitude)]], heightM: height, shown: all.show && label.show,
      }
    }),
  }
}
const scratch = new Cartesian3()
function textOf(flight: Flight): string {
  const emergency = emergencyOf(flight)
  return emergency ? `${nameOf(flight)} · ${emergency.code}` : nameOf(flight)
}

export const labelsLayer: SceneLayer = { slot: 'labels', id: 'labels', create }

// ---------------------------------------------------------------- the airport's own

interface SignPlan { kind: Sign['kind']; name: string; text: string; at: LonLat }

function signsOf({ center, geometry: { taxiways, gates }, runwayEnds }: AirportPack): SignPlan[] {
  const field = createField(center), metres = (a: LonLat, b: LonLat): number => field.nmBetween(latLon(a), latLon(b)) * NM_M
  // One for each taxiway, at the middle point of its longest piece.
  const longest = new Map<string, { lengthM: number; at: LonLat }>()
  for (const { ref, coords } of taxiways) {
    if (ref === undefined || coords.length < 2) continue
    const lengthM = metres(coords[0]!, coords.at(-1)!)
    if (lengthM > (longest.get(ref)?.lengthM ?? LONGEST_TAXIWAY_MIN_M)) longest.set(ref, { lengthM, at: coords[Math.floor(coords.length / 2)]! })
  }
  const sign = (kind: Sign['kind'], name: string, at: LonLat, text = name): SignPlan => ({ kind, name, text, at })
  return [
    ...[...longest].map(([ref, { at }]) => sign('taxiway', ref, at)),
    ...gates.map(({ ref, at }) => sign('gate', ref, at)),
    ...runwayEnds.map(({ name, threshold }) => sign('runway', name, threshold)),
    ...RINGS_NM.map((nm) => { const { lon, lat } = field.offset(center, 0, nm * NM_M); return sign('ring', String(nm), [lon, lat], `${nm} NM`) }),
  ]
}

// ---------------------------------------------------------------- how large a text is

/** In CSS px on the screen, with the pill round it. */
function createMeasure(): (kind: LabelKind, text: string) => Size {
  const pen = document.createElement('canvas').getContext('2d')!, known = new Map<string, number>()
  return (kind, text) => {
    const { px, pad: [x, y] } = STYLES[kind], key = `${kind}|${text}`
    let width = known.get(key)
    if (width === undefined) {
      pen.font = fontOf(STYLES[kind])
      width = pen.measureText(text).width
      if (known.size > 5000) known.clear() // names come and go for days
      known.set(key, width)
    }
    return { width: (width + 2 * x) * SCALE, height: (px * 1.2 + 2 * y) * SCALE }
  }
}
