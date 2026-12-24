// Models that change while they are being looked at: a file saved, a folder removed, a type corrected. In no frame may the
// aircraft be gone. The owner saw it drop to an icon, or to nothing, in between (js/models.js:59-108, commit d10f0ca).
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { AircraftId } from '@msp-live/model'
import type { DrawnAircraft } from '@msp-live/viewer'
import { acceptance, testPack } from '../harness/index.ts'
import { makeGlb, triangleCount } from '../fixtures/made-glb.ts'
import { bundledFor, openModels, putModel, until, visualsOf } from '../fixtures/models.ts'
import { craftId, fleet, openStage } from '../fixtures/stage.ts'
import type { Craft, Stage } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
interface Frame { id: string | null; loading: string | null; lengthM: number; model: boolean; iconOpacity: number }
const begin = (stage: Stage, id: AircraftId) => stage.run((t, id) => {
  const kept = globalThis as unknown as { swap: { frames: Frame[]; stop(): void } }, frames: Frame[] = []
  const slim = (a: DrawnAircraft | undefined): Frame => ({ id: a?.model?.id ?? null, loading: a?.modelLoading ?? null, lengthM: a?.model?.lengthM ?? 0, model: a?.model !== undefined, iconOpacity: a?.icon?.opacity ?? 0 })
  kept.swap = { frames, stop: t.frames.each((s) => frames.push(slim(s.aircraft[0])), [id]) }
}, id)
const end = (stage: Stage) => stage.run(() => { const { swap } = globalThis as unknown as { swap: { frames: Frame[]; stop(): void } }; swap.stop(); return swap.frames })
/** Steps frame by frame, with the real time that loading needs in between, until the page shows what is wanted. How many
 * frames that takes depends on the computer; the two seconds after it are always 120, which the samples count on. */
async function step(stage: Stage, what: string, is: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await is()) { await stage.advance(2000, { drawEvery: 6 }); return }
    await stage.advance(200, { drawEvery: 4 })
    await pause(20)
  }
  assert.fail(`${what}: not within 30 s`)
}
function neverGone(frames: Frame[], ids: string[], what: string): void {
  assert.ok(frames.length > 20, `${what}: ${frames.length} frames`)
  const empty = frames.findIndex((f) => !f.model && f.iconOpacity < 0.95)
  assert.equal(empty, -1, `${what}: nothing drawn in frame ${empty}`)
  // It was a model before, so it stays one: no blink of an icon.
  const bare = frames.findIndex((f) => !f.model)
  assert.equal(bare, -1, `${what}: no model in frame ${bare}`)
  assert.deepEqual(frames.map((f) => f.id).filter((id, i, all) => id !== all[i - 1]), ids, `${what}: the models in turn`)
}

acceptance('MDL-5', 'a file is changed and a folder removed while the aircraft is on the screen', { browser: true, samples: 300, timeoutMs: 200_000 }, async (check) => {
  // It stands, so that the camera does not lose it while files are written.
  const craft: Craft = { aircraftId: craftId(1), callsign: 'SWAP1', typeCode: 'A320', category: 'A3', eastM: 400, northM: -600, heightM: 0, ground: true, speedKt: 0, trackDeg: 100 }
  const stage = await openStage(check, { sources: [fleet(PACK, () => [craft]).source] }, { width: 640, height: 480 }), { server } = stage, id = craft.aircraftId, bundled = bundledFor('A320').id
  const first = makeGlb({ lengthM: 37.6, spanM: 35.8 }), second = makeGlb({ lengthM: 41, spanM: 33, triangles: 3000 }), model = { id: 'my-a320', draws: [{ type: 'A320', fit: 'exact' as const }], licence: 'MIT' }
  const drawn = () => stage.run((t, id) => t.aircraft(id), id)
  const come = async () => { await stage.look(id, { headingDeg: 60, pitchDeg: -20, rangeM: 150 }) }
  await stage.advance(3000, { drawEvery: 60 })
  await come()
  assert.equal((await drawn())?.model?.id, bundled)

  // Added.
  await begin(stage, id)
  const dir = putModel(server.root, 'visuals', first, model)
  await step(stage, 'the new model is drawn', async () => (await drawn())?.model?.id === 'my-a320')
  const added = await end(stage)
  neverGone(added, [bundled, 'my-a320'], 'a model added')
  check.sample(added.length)

  // Changed: other bytes under the same name. An old copy from a cache would still have the old size and triangles.
  const models = await openModels(server, stage.browser)
  await models.choose('my-a320')
  assert.equal(Number((await models.data('#modelSize')).triangles), triangleCount(first))
  const address = async () => (await visualsOf(server)).aircraft.find((one) => one.id === 'my-a320')?.baseUrl, oldAddress = await address(), asked: string[] = []
  stage.page.on('request', (request) => asked.push(new URL(request.url()).pathname))
  await come(); await begin(stage, id)
  writeFileSync(join(dir, 'model.glb'), second)
  writeFileSync(join(dir, 'model.json'), JSON.stringify({ modelVersion: 1, kind: 'aircraft', name: 'Test my-a320', file: 'model.glb', credit: 'Made by a test', ...model, sizeM: { length: 41, span: 33 } }))
  await step(stage, 'the changed file is fetched', async () => { const now = await address(); return now !== undefined && now !== oldAddress && asked.some((path) => path.startsWith(new URL(now, server.url).pathname) && path.endsWith('.glb')) })
  await stage.settled(); await stage.advance(500, { drawEvery: 3 })
  const frames = await end(stage)
  neverGone(frames, ['my-a320'], 'a model changed')
  assert.equal(frames.at(-1)!.loading, null, 'nothing is left loading')
  // The models page follows by itself, without a reload.
  let triangles = 0
  for (let i = 0; i < 40 && triangles !== triangleCount(second); i++) { await models.advance(1000); await pause(100); triangles = Number((await models.data('#modelSize')).triangles) }
  assert.equal(triangles, triangleCount(second), 'the models page shows the changed file')
  assert.ok(Math.abs(Number((await models.data('#modelSize')).lengthM) - 41) < 0.5, 'and its new size')
  await models.page.context().close()
  check.sample(frames.length)

  // Removed: the next best, here the bundled one.
  await come(); await begin(stage, id)
  rmSync(dir, { recursive: true })
  await step(stage, 'the bundled one is back', async () => (await drawn())?.model?.id === bundled)
  const after = await end(stage)
  neverGone(after, ['my-a320', bundled], 'a model removed')
  assert.ok(Math.abs(after.at(-1)!.lengthM / 37.6 - 1) < 0.02, `at its size: ${after.at(-1)!.lengthM.toFixed(1)}`)
  check.sample(after.length)
  await stage.clean()
})

acceptance('MDL-5', 'a late type correction', { browser: true, samples: 60 }, async (check) => {
  let typeCode = 'A320'
  const base = { aircraftId: craftId(1), callsign: 'LATE1', category: 'A5', eastM: 400, northM: -600, heightM: 0, ground: true, speedKt: 0, trackDeg: 80 }
  const stage = await openStage(check, { sources: [fleet(PACK, () => [{ ...base, typeCode }]).source] }, { width: 640, height: 480 }), id = base.aircraftId
  await stage.advance(3000, { drawEvery: 60 })
  await check.row('P-C08', async () => {
    // To another model that has never been loaded; to one that is the same model at another size; and back.
    for (const [to, lengthM] of [['B744', 70.7], ['B748', 76.3], ['A320', 37.6]] as const) {
      const from = typeCode
      await stage.look(id, { headingDeg: 60, pitchDeg: -20, rangeM: 200 })
      await begin(stage, id)
      typeCode = to
      await step(stage, `${from} corrected to ${to}`, async () => Math.abs(((await stage.run((t, id) => t.aircraft(id)?.model?.lengthM, id)) ?? 0) / lengthM - 1) < 0.02)
      const frames = await end(stage), modelOf = (type: string) => bundledFor(type).id
      neverGone(frames, modelOf(from) === modelOf(to) ? [modelOf(to)] : [modelOf(from), modelOf(to)], `${from} to ${to}`)
      for (const [i, f] of frames.entries()) if (f.loading !== null) assert.notEqual(f.loading, f.id, `while ${f.loading} loads, the old one is drawn (frame ${i})`)
      check.sample(frames.length)
    }
  })
  await stage.clean()
})
