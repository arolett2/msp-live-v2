// Slot 'ground': the airport's surface drawn from its pack, the taxi lines, the range rings, the centrelines and the glow
// on runways in use. The surface is one more layer of imagery on the globe: so it lies under haze and shadows as the
// photo does, and never flickers through it.
import {
  BoundingSphere, Cartesian3, Color, DistanceDisplayCondition, Event, GeographicTilingScheme, ImageryLayer, Material, PolylineCollection, Rectangle,
} from 'cesium'
import type { Camera, ImageryProvider, Polyline } from 'cesium'
import { createField, latLon, NM_M } from '@msp-live/model'
import type { AirportPack, LonLat, XY } from '@msp-live/model'
import { fromEnd, surfaceShapes } from './airport-shapes.ts'
import type { Shape } from './airport-shapes.ts'
import type { Placed, SceneLayer } from './layers.ts'
import { DRAWN_NIGHT, gradeImagery } from './sky.ts'

const FILL: Record<Shape['fill'], string> = { taxiway: '#62666a', terminal: '#9a9ea4', runway: '#474b50', paint: '#dfe2e4' }
const TAXI_LINE_REACH_M = 3200, RING_ABOVE_M = 14_000, GLOW_ABOVE_M = 450
const GLOW = Color.fromCssColorString('#7dffb0'), GLOW_ALPHA = { day: 0.75, night: 0.3 }

export const groundLayer: SceneLayer = {
  slot: 'ground', id: 'ground',
  create(scene, store, pack) {
    const { camera } = scene, { imageryLayers } = scene.globe, field = createField(pack.center)
    const lonLat = (p: XY): LonLat => { const { lon, lat } = field.toLatLon(p); return [lon, lat] }

    // ---- the drawn surface
    const shapes = surfaceShapes(pack), surface = new ImageryLayer(paintedSurface(pack, shapes))
    surface.show = false
    imageryLayers.add(surface)

    // ---- lines
    interface Line { kind: string; name: string; at: LonLat[]; heightM: number; line: Polyline }
    const lines: Line[] = []
    const collection = (): PolylineCollection => scene.primitives.add(new PolylineCollection()) as PolylineCollection
    // Each line gets a material of its own, because a line destroys its material.
    function add(to: PolylineCollection, kind: string, name: string, points: XY[], heightsM: number[], width: number, material: Material, reachM?: number): void {
      const at = points.map(lonLat), positions = at.map(([lon, lat], i) => Cartesian3.fromDegrees(lon, lat, heightsM[i] ?? heightsM[0]))
      // Cesium measures from the side of a ball round the line. This makes it the distance to the middle: a line 2 km long
      // does not stay a kilometre longer than the short ones beside it.
      const reach = reachM === undefined ? {} : { distanceDisplayCondition: new DistanceDisplayCondition(0, Math.sqrt(Math.max(0, reachM ** 2 - BoundingSphere.fromPoints(positions).radius ** 2))) }
      lines.push({ kind, name, at, heightM: heightsM[0]!, line: to.add({ positions, width, material, ...reach }) })
    }
    const taxiLines = collection(), rings = collection(), centrelines = collection(), glow = collection()
    const yellow = Color.fromCssColorString('#ffe04a').withAlpha(0.3), pale = Color.fromCssColorString('#e8eef6').withAlpha(0.32)
    for (const { ref = '', coords } of pack.geometry.taxiways) {
      add(taxiLines, 'taxi-line', ref, coords.map((p) => field.toXY(latLon(p))), [0.5], 1, Material.fromType('Color', { color: yellow }), TAXI_LINE_REACH_M)
    }
    for (const nm of [5, 10, 20, 40]) {
      const round = Array.from({ length: 121 }, (_, i): XY => ({ x: nm * NM_M * Math.sin(i * Math.PI / 60), y: nm * NM_M * Math.cos(i * Math.PI / 60) }))
      add(rings, 'ring', String(nm), round, [30], 1.5, Material.fromType('Color', { color: pale }))
    }
    for (const end of pack.runwayEnds) {
      const at = fromEnd(pack, end)
      add(centrelines, 'centreline', end.name, [at(0, 0), at(-10 * NM_M, 0)], [3], 1.5, Material.fromType('PolylineDash', { color: Color.WHITE.withAlpha(0.55), dashLength: 24 }))
    }

    let inUse = '', drawnNight = 0
    const glowColour = (): Color => GLOW.withAlpha(GLOW_ALPHA.day + (GLOW_ALPHA.night - GLOW_ALPHA.day) * drawnNight)
    function drawGlow(): void {
      const names = (store.shown?.runwaysInUse ?? []).map(({ name }) => name), now = names.join()
      if (now === inUse) return
      inUse = now
      glow.removeAll()
      for (const [i, one] of [...lines.entries()].reverse()) if (one.kind === 'glow') lines.splice(i, 1)
      for (const end of pack.runwayEnds) if (names.includes(end.name)) {
        const at = fromEnd(pack, end), material = Material.fromType('PolylineGlow', { color: glowColour(), glowPower: 0.22, taperPower: 1 })
        add(glow, 'glow', end.name, [at(-8 * NM_M, 0), at(0, 0), at(end.lengthM, 0)], [6, 2, 2], 9, material)
      }
    }

    const collectionOf: Record<string, PolylineCollection> = { 'taxi-line': taxiLines, ring: rings, centreline: centrelines, glow }
    return {
      update({ night }) {
        const { height } = camera.positionCartographic, { map: { drawnSurface }, ui, film } = store.state, clear = !ui.hudHidden && !film?.close
        surface.show = drawnSurface === 'always' || (drawnSurface !== 'never' && height < drawnSurface.belowM)
        taxiLines.show = ui.layers.surface && !ui.hudHidden
        rings.show = clear && height > RING_ABOVE_M
        centrelines.show = clear
        // Up close it would lie on top of the aircraft, and Arrival Cam's high shot is a clean one.
        glow.show = height > GLOW_ABOVE_M && film?.camera !== 'arrival' && !film?.close
        drawGlow()
        if (night !== drawnNight) {
          drawnNight = night
          gradeImagery(surface, night, { brightness: 1, saturation: 1, contrast: 1, gamma: 1 }, DRAWN_NIGHT)
          for (const { kind, line } of lines) if (kind === 'glow') (line.material.uniforms as { color: Color }).color = glowColour()
        }
      },
      placed: (): Placed[] => [
        ...shapes.flatMap(({ kind, name, ring }): Placed[] => (kind ? [{ kind, name, at: ring.map(lonLat), heightM: 0, shown: surface.show }] : [])),
        ...lines.map(({ kind, name, at, heightM, line }): Placed => ({ kind, name, at, heightM, shown: collectionOf[kind]!.show && inReach(line, camera) })),
      ],
      dispose() { imageryLayers.remove(surface) },
    }
  },
}

// As the graphics card decides it.
function inReach({ positions, distanceDisplayCondition: reach }: Polyline, camera: Camera): boolean {
  if (!reach) return true
  const { center, radius } = BoundingSphere.fromPoints(positions)
  return Cartesian3.distanceSquared(center, camera.positionWC) - radius ** 2 <= reach.far ** 2
}

// ---------------------------------------------------------------- the drawn surface as map tiles

const TILE_PX = 256
// The coarsest and finest level that is painted: 19 m and 0.15 m to a pixel. Coarser ones are not needed, and as the
// lowest layer of a map without tiles its edge would be stretched over the whole globe: here that edge is always empty.
const LEVELS = { least: 11, most: 18 }
const MARGIN_M = 1000

function paintedSurface(pack: AirportPack, shapes: readonly Shape[]): ImageryProvider {
  const { center, toLatLon } = createField(pack.center), scheme = new GeographicTilingScheme()
  const drawn = shapes.map(({ fill, ring }) => {
    const path = new Path2D()
    for (const { x, y } of ring) path.lineTo(x, y)
    path.closePath()
    return { fill, path, box: boxOf(ring) }
  })
  const all = boxOf(shapes.flatMap(({ ring }) => ring)), from = toLatLon({ x: all.west - MARGIN_M, y: all.south - MARGIN_M }), to = toLatLon({ x: all.east + MARGIN_M, y: all.north + MARGIN_M })

  function paint(x: number, y: number, level: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = TILE_PX
    // Kept in plain memory, since Cesium reads each one once. From the graphics card that took five times as long.
    const pen = canvas.getContext('2d', { willReadFrequently: true })!
    // One step of longitude is as long everywhere on this flat map, so metres go to pixels by a stretch and a shift.
    const { west, south, east, north } = scheme.tileXYToRectangle(x, y, level), degrees = 180 / Math.PI, field = createField(center)
    const low = field.toXY({ lon: west * degrees, lat: south * degrees }), high = field.toXY({ lon: east * degrees, lat: north * degrees })
    const across = TILE_PX / (high.x - low.x), up = TILE_PX / (high.y - low.y)
    pen.setTransform(across, 0, 0, -up, -low.x * across, high.y * up)
    for (const { fill, path, box } of drawn) {
      if (box.east < low.x || box.west > high.x || box.north < low.y || box.south > high.y) continue
      pen.fillStyle = FILL[fill]
      pen.fill(path, 'nonzero')
    }
    return canvas
  }
  // Cesium's own class cannot be made or extended; it only says what a provider must have.
  const provider: Partial<ImageryProvider> = {
    rectangle: Rectangle.fromDegrees(from.lon, from.lat, to.lon, to.lat), tilingScheme: scheme, tileWidth: TILE_PX, tileHeight: TILE_PX,
    minimumLevel: LEVELS.least, maximumLevel: LEVELS.most, hasAlphaChannel: true, errorEvent: new Event(),
    getTileCredits: () => [], requestImage: (x, y, level) => Promise.resolve(paint(x, y, level)), pickFeatures: () => undefined,
  }
  return provider as ImageryProvider
}

function boxOf(points: readonly XY[]): { west: number; south: number; east: number; north: number } {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity }
  for (const { x, y } of points) { box.west = Math.min(box.west, x); box.east = Math.max(box.east, x); box.south = Math.min(box.south, y); box.north = Math.max(box.north, y) }
  return box
}
