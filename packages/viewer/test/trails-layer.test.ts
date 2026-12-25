import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Cartesian3, Color } from 'cesium'
import type { Scene } from 'cesium'
import type { AircraftId, Role } from '@msp-live/model'
import { ROLE_COLOURS, SELECTED_COLOUR, hexOf } from '../src/scene/colours.ts'
import { trailsLayer } from '../src/scene/trails.ts'

// Cesium asks of what kind each value of a material is; these kinds exist only in a browser.
for (const name of ['HTMLCanvasElement', 'HTMLImageElement', 'ImageBitmap', 'OffscreenCanvas']) (globalThis as Record<string, unknown>)[name] ??= class {}

const ids = ['icao:a00001', 'icao:a00002'] as AircraftId[]

test('an aircraft that changes its role or is selected takes its own colour along, and leaves everyone else theirs', () => {
  const roles: Role[] = ['ground', 'ground'], ui: { layers: object; hudHidden: boolean; selected?: AircraftId } = { layers: { trails: true, stems: true }, hudHidden: false }
  const pose = { lon: -93, lat: 45, onSurface: true, groundSpeedKt: 15, trackingHeightM: 3 }
  const drawn = new Map(ids.map((id) => [id, { ...pose }]))
  const store = {
    state: { ui }, drawn, trails: new Map(), isShown: () => true,
    get shown() { return { flights: new Map(ids.map((id, i) => [id, { role: { value: roles[i] } }])) } },
  }
  const scene = { primitives: { add: (it: unknown) => it }, camera: { positionWC: Cartesian3.fromDegrees(-93, 45, 500) } } as unknown as Scene
  const layer = trailsLayer.create(scene, store as never, {} as never)
  let now = 0
  const frame = (): void => {
    now += 500
    for (const one of drawn.values()) one.lon += 0.0001
    layer.update({ now, elapsedMs: 500, realNow: now, realElapsedMs: 500, night: 0 })
  }
  const colours = (): string[] => [...Object.values(ROLE_COLOURS), SELECTED_COLOUR].map(hexOf), before = colours()
  frame(); frame()
  roles[0] = 'departing'
  frame(); frame()
  ui.selected = ids[1]!
  frame(); frame()
  delete ui.selected
  frame(); frame()
  assert.deepEqual(colours(), before)
  assert.throws(() => Color.clone(Color.RED, ROLE_COLOURS.ground), 'nobody can paint over a colour that all share')
})

test('on the ground only the selected aircraft has its trail, also with the switch off', () => {
  const [id] = ids as [AircraftId], point = (t: number) => ({ t, lon: -93 + t / 1e7, lat: 45, heightM: 0, onSurface: true })
  const ui: { layers: { trails: boolean; stems: boolean }; hudHidden: boolean; selected?: AircraftId } = { layers: { trails: true, stems: false }, hudHidden: false }
  const store = {
    state: { ui }, isShown: () => true, trails: new Map([[id, [point(1000), point(60_000)]]]), shown: { flights: new Map([[id, { role: { value: 'ground' } }]]) },
    drawn: new Map([[id, { lon: -93, lat: 45, onSurface: true, groundSpeedKt: 0, trackingHeightM: 3 }]]),
  }
  const scene = { primitives: { add: (it: unknown) => it }, camera: { positionWC: Cartesian3.fromDegrees(-93, 45, 500) } } as unknown as Scene
  const layer = trailsLayer.create(scene, store as never, {} as never) as ReturnType<typeof trailsLayer.create> & { report(id: AircraftId): { trail?: unknown } }
  const isDrawn = (selected: boolean, trails: boolean): boolean => {
    ui.layers.trails = trails
    if (selected) ui.selected = id
    else delete ui.selected
    layer.update({ now: 61_000, elapsedMs: 16, realNow: 61_000, realElapsedMs: 16, night: 0 })
    return layer.report(id).trail !== undefined
  }
  assert.deepEqual([isDrawn(false, true), isDrawn(true, true), isDrawn(true, false), isDrawn(false, false)], [false, true, true, false])
})

test('while a camera runs no trail is drawn, except those of the replay in the time-lapse of the Tour', () => {
  const [id] = ids as [AircraftId], point = (t: number) => ({ t, lon: -93 + t / 1e7, lat: 45, heightM: 900, onSurface: false })
  const state = { ui: { layers: { trails: true, stems: false }, hudHidden: false }, film: undefined as object | undefined, replay: undefined as object | undefined }
  const store = {
    state, isShown: () => true, trails: new Map([[id, [point(1000), point(60_000)]]]), shown: { flights: new Map([[id, { role: { value: 'arriving' } }]]) },
    drawn: new Map([[id, { lon: -93, lat: 45, onSurface: false, groundSpeedKt: 200, trackingHeightM: 900 }]]),
  }
  const scene = { primitives: { add: (it: unknown) => it }, camera: { positionWC: Cartesian3.fromDegrees(-93, 45, 500) } } as unknown as Scene
  const layer = trailsLayer.create(scene, store as never, {} as never) as ReturnType<typeof trailsLayer.create> & { report(id: AircraftId): { trail?: unknown } }
  const isDrawn = (film: object | undefined, replay: object | undefined): boolean => {
    Object.assign(state, { film, replay })
    layer.update({ now: 61_000, elapsedMs: 16, realNow: 61_000, realElapsedMs: 16, night: 0 })
    return layer.report(id).trail !== undefined
  }
  assert.deepEqual([isDrawn(undefined, undefined), isDrawn(undefined, {})], [true, true])
  assert.deepEqual([isDrawn({ camera: 'arrival', shot: 'chase' }, undefined), isDrawn({ camera: 'tour', shot: 'hero' }, {})], [false, false])
  assert.deepEqual([isDrawn({ camera: 'tour', shot: 'timelapse' }, {}), isDrawn({ camera: 'tour', shot: 'timelapse' }, undefined)], [true, false])
})
