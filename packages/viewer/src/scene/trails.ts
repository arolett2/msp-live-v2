// Slot 'trails': where aircraft in the air have been, the lines from them down to the ground, and the short streaks
// behind what moves on the ground. The points are the store's, so nothing is lost when this layer is replaced.
import { Cartesian3, Color, Material, PolylineCollection } from 'cesium'
import type { Polyline, Scene } from 'cesium'
import type { AircraftId, Ms } from '@msp-live/model'
import type { DrawnPose } from '@msp-live/motion'
import type { SceneStore } from '../state/store.ts'
import { TRAIL_MS } from '../state/trails.ts'
import type { TrailPoint } from '../state/trails.ts'
import type { DrawnAircraft } from '../testing/surface.ts'
import { ROLE_COLOURS, SELECTED_COLOUR, hexOf } from './colours.ts'
import type { LayerFrame, SceneLayer } from './layers.ts'

const ON_GROUND_M = 3                  // a trail on the ground is drawn a little above it
const LIVE = { widthPx: 2, opacity: 0.6 }
// In a replay each piece of this length has its own opacity, which goes with its age. What was on the ground is thin and
// faint: the streams in the air are what a fast replay is for.
const PIECE_MS = 150_000
const REPLAY = { surface: { widthPx: 1.5, opacity: 0.3 }, air: { widthPx: 3, opacity: 0.85 }, fading: 1.4 }
const STEM = { fromM: 40, opacity: 0.28, movedM: 1 }
const STREAK = { pieces: 7, everyMs: 350, heightM: 1.2, overKt: 3, withinM: 8000, opacity: 0.85, shortestM: 0.5 }

interface Piece { line: Polyline; points: readonly TrailPoint[]; onSurface: boolean }
interface Trail { faded: boolean; from: readonly TrailPoint[] | undefined; pieces: Map<number, Piece> }
interface Streak { lines: Polyline[]; been: Cartesian3[]; at: Ms }
interface Lines { trail?: Trail; stem?: { line: Polyline; at: Cartesian3 }; streak?: Streak }

function create(scene: Scene, store: SceneStore) {
  // One collection for each: a change of one line writes its whole collection to the graphics card again.
  const [trails, stems, streaks] = [0, 1, 2].map(() => scene.primitives.add(new PolylineCollection()) as PolylineCollection) as [PolylineCollection, PolylineCollection, PolylineCollection]
  const aircraft = new Map<AircraftId, Lines>()
  let shownAt: Ms = 0

  // A colour of its own for each line: Cesium keeps the object it is given, and paint() writes into it.
  const add = (to: PolylineCollection, width: number, colour: Color): Polyline => to.add({ width, material: Material.fromType('Color', { color: colour.clone() }), show: false }) as Polyline
  const paint = (line: Polyline, colour: Color, opacity: number): void => { Color.clone(colour, colourOf(line)).alpha = opacity }

  // ---------------------------------------------------------------- trails

  function removeTrail(lines: Lines): void {
    for (const { line } of lines.trail?.pieces.values() ?? []) trails.remove(line)
    delete lines.trail
  }
  function drawTrail(lines: Lines, points: readonly TrailPoint[], colour: Color, replaying: boolean): void {
    if (lines.trail?.faded !== replaying) removeTrail(lines)
    const trail = lines.trail ??= { faded: replaying, from: undefined, pieces: new Map() }
    if (trail.from !== points) {
      trail.from = points
      const parts = replaying ? piecesOf(points) : new Map([[0, points]])
      for (const [key, { line }] of trail.pieces) if (!parts.has(key)) { trails.remove(line); trail.pieces.delete(key) }
      for (const [key, part] of parts) {
        const old = trail.pieces.get(key)
        if (old && old.points.length === part.length && old.points[0] === part[0] && old.points.at(-1) === part.at(-1)) continue
        const onSurface = part.find(({ t }) => pieceOf(t) === key)?.onSurface ?? false, { widthPx } = replaying ? (onSurface ? REPLAY.surface : REPLAY.air) : LIVE
        const line = old?.line ?? add(trails, widthPx, colour)
        line.width = widthPx
        line.positions = part.map(({ lon, lat, heightM, onSurface }) => Cartesian3.fromDegrees(lon, lat, onSurface ? ON_GROUND_M : heightM))
        trail.pieces.set(key, { line, points: part, onSurface })
      }
    }
    for (const { line, points, onSurface } of trail.pieces.values()) {
      const age = Math.min(1, Math.max(0, (shownAt - points.at(-1)!.t) / TRAIL_MS.replay))
      const opacity = replaying ? (onSurface ? REPLAY.surface : REPLAY.air).opacity * (1 - age) ** REPLAY.fading : LIVE.opacity
      paint(line, colour, opacity)
      line.show = points.length >= 2 && opacity > 0.02
    }
  }

  // ---------------------------------------------------------------- stems and streaks

  function drawStem(lines: Lines, { lon, lat, trackingHeightM }: DrawnPose): void {
    const top = Cartesian3.fromDegrees(lon, lat, trackingHeightM)
    const stem = lines.stem ??= { line: add(stems, 1, Color.WHITE.withAlpha(STEM.opacity)), at: new Cartesian3() }
    if (Cartesian3.distance(stem.at, top) > STEM.movedM) {
      stem.at = top
      stem.line.positions = [Cartesian3.fromDegrees(lon, lat, 0), top]
    }
    stem.line.show = true
  }
  function drawStreak(lines: Lines, { lon, lat }: DrawnPose, colour: Color): void {
    const streak = lines.streak ??= {
      been: [], at: shownAt,
      lines: Array.from({ length: STREAK.pieces }, (_, i) => add(streaks, Math.max(1.5, 5 - i * 0.6), colour)),
    }
    const here = Cartesian3.fromDegrees(lon, lat, STREAK.heightM)
    if (shownAt < streak.at) streak.been = [] // a replay was moved back
    if (streak.been.length === 0 || shownAt - streak.at > STREAK.everyMs) {
      streak.been = [here, ...streak.been].slice(0, STREAK.pieces)
      streak.at = shownAt
    }
    streak.lines.forEach((line, i) => {
      const from = i === 0 ? here : streak.been[i - 1], to = streak.been[i]
      line.show = from !== undefined && to !== undefined && Cartesian3.distance(from, to) >= STREAK.shortestM
      if (!line.show) return
      line.positions = [from!, to!]
      paint(line, colour, STREAK.opacity * (1 - i / STREAK.pieces))
    })
  }
  function hideStreak({ streak }: Lines): void {
    if (!streak) return
    streak.been = []
    for (const line of streak.lines) line.show = false
  }
  function remove(id: AircraftId, lines: Lines): void {
    removeTrail(lines)
    if (lines.stem) stems.remove(lines.stem.line)
    for (const line of lines.streak?.lines ?? []) streaks.remove(line)
    aircraft.delete(id)
  }

  return {
    update({ now }: LayerFrame): void {
      shownAt = now
      const { state: { ui: { layers, selected, hudHidden }, film, replay }, shown } = store, replaying = replay !== undefined
      const withTrails = !film || (replaying && film.shot === 'timelapse') // an hour in 20 s: without them it is dots
      for (const [id, lines] of aircraft) if (!store.drawn.has(id)) remove(id, lines)
      for (const [id, pose] of store.drawn) {
        const flight = shown?.flights.get(id), visible = flight !== undefined && !hudHidden && store.isShown(id), points = store.trails.get(id)
        let lines = aircraft.get(id)
        if (!lines) aircraft.set(id, lines = {})

        const colour = flight ? ROLE_COLOURS[flight.role.value] : ROLE_COLOURS.passing
        if (visible && withTrails && points && points.length >= 2 && (layers.trails || id === selected) && (replaying || !pose.onSurface || id === selected)) drawTrail(lines, points, colour, replaying)
        else if (lines.trail) removeTrail(lines)

        if (visible && !film && layers.stems && !pose.onSurface && pose.trackingHeightM > STEM.fromM) drawStem(lines, pose)
        else if (lines.stem) lines.stem.line.show = false

        const near = () => Cartesian3.distance(scene.camera.positionWC, Cartesian3.fromDegrees(pose.lon, pose.lat)) < STREAK.withinM
        if (visible && layers.trails && pose.onSurface && pose.groundSpeedKt > STREAK.overKt && near()) drawStreak(lines, pose, id === selected ? SELECTED_COLOUR : colour)
        else hideStreak(lines)
      }
    },
    dispose(): void { for (const [id, lines] of aircraft) remove(id, lines) },
    report(id: AircraftId): Pick<DrawnAircraft, 'trail' | 'stem' | 'streak'> {
      const { trail, stem, streak } = aircraft.get(id) ?? {}, seen = [...trail?.pieces.values() ?? []].filter(({ line }) => line.show).sort((a, b) => a.points[0]!.t - b.points[0]!.t)
      return {
        stem: stem?.line.show ?? false, streak: streak?.lines.some((line) => line.show) ?? false,
        ...(trail && seen[0] ? { trail: {
          // Two pieces share the point where they meet.
          points: seen.reduce((sum, { line }) => sum + line.positions.length, 0) - (seen.length - 1),
          oldestMs: shownAt - seen[0].points[0]!.t, colour: hexOf(colourOf(seen[0].line)), faded: trail.faded,
        } } : {}),
      }
    },
  }
}

const colourOf = (line: Polyline): Color => (line.material.uniforms as { color: Color }).color

const pieceOf = (t: Ms): number => Math.floor(t / PIECE_MS)
/** Each piece begins where the one before it ended, unless nothing was heard for longer than a piece. */
function piecesOf(points: readonly TrailPoint[]): Map<number, TrailPoint[]> {
  const pieces = new Map<number, TrailPoint[]>()
  points.forEach((point, i) => {
    const key = pieceOf(point.t), before = points[i - 1], piece = pieces.get(key)
    if (piece) piece.push(point)
    else pieces.set(key, before && point.t - before.t < PIECE_MS ? [before, point] : [point])
  })
  return pieces
}

export const trailsLayer: SceneLayer = { slot: 'trails', id: 'built-in', create }
