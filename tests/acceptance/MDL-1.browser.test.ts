// A new model is one command, and one folder. The aircraft files are made here (tests/fixtures/made-glb.ts).
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AircraftModel } from '@msp-live/model'
import { acceptance, repositoryRoot, temporaryFolder, testPack } from '../harness/index.ts'
import { makeGlb } from '../fixtures/made-glb.ts'
import { bundledFor, filesIn, openModels, plain, tool, until, visualsOf } from '../fixtures/models.ts'
import { craftId, fleet, openStage } from '../fixtures/stage.ts'
import type { Craft } from '../fixtures/stage.ts'

const PACK = testPack('kmsp'), NEW = 'Q97X' // no aircraft has this type code
const CRAFTS: Craft[] = ([['DAL321', 'A321'], ['AAL321', 'A321'], ['DAL320', 'A320'], ['DAL21N', 'A21N'], ['SKW97', NEW], ['DAL738', 'B738']] as const).map(([callsign, typeCode], i) => ({
  aircraftId: craftId(i), callsign, typeCode, category: 'A3', eastM: 200 + 90 * (i % 3), northM: -900 + 90 * Math.floor(i / 3), heightM: 0, ground: true, speedKt: 0, trackDeg: 30,
}))

acceptance('MDL-1', 'better-a321, its Delta version and a new type, added and removed', { browser: true, samples: 6 * 7, timeoutMs: 280_000 }, async (check) => {
  const stage = await openStage(check, { sources: [fleet(PACK, () => CRAFTS).source] }, { width: 640, height: 480 }), { server } = stage, { root } = server, files = temporaryFolder('glb')
  await stage.advance(3000, { drawEvery: 60 })
  await stage.look({ ...{ lon: PACK.center.lon + 290 / 78870, lat: PACK.center.lat - 855 / 111320 } }, { headingDeg: 0, pitchDeg: -45, rangeM: 330 })
  const drawnWith = () => stage.run((t, ids) => ids.map((id) => t.aircraft(id)?.model?.id ?? 'none'), CRAFTS.map((c) => c.aircraftId))
  const inRepository = filesIn(join(repositoryRoot, 'visuals')), before = filesIn(root), old = await drawnWith()
  const a321 = bundledFor('A321').id, narrow = bundledFor('generic:narrowbody').id
  assert.deepEqual(old, [a321, a321, bundledFor('A320').id, bundledFor('A21N').id, narrow, bundledFor('B738').id], 'the bundled models at the start')
  check.sample(CRAFTS.length)
  const expect = async (want: string[], what: string) => {
    await until(stage, what, async () => (await drawnWith()).join() === want.join()).catch(async () => assert.deepEqual(await drawnWith(), want, what))
    // And it stays so: the right ones only.
    await stage.advance(2000, { drawEvery: 60 })
    assert.deepEqual(await drawnWith(), want, what)
    check.sample(CRAFTS.length)
  }
  /** Runs model:add; only its own new folder may be different afterwards. */
  const add = async (id: string, size: { lengthM: number; spanM: number }, args: string[]): Promise<AircraftModel> => {
    const file = join(files, `${id}.glb`), glb = makeGlb(size), was = filesIn(root)
    writeFileSync(file, glb)
    const { code, said } = await tool('model-add', [file, ...args, '--id', id, '--licence', 'MIT'], root)
    assert.equal(code, 0, `model:add ${id}: ${said}`)
    plain(said, `model:add ${id}`)
    const folder = join('visuals/aircraft', id), now = filesIn(root)
    for (const [path, content] of Object.entries(now)) if (!path.startsWith(`${folder}/`) && !/^(history|data)/.test(path)) assert.equal(content, was[path], `${path} is as it was`)
    for (const path of Object.keys(was)) assert.ok(path in now, `${path} is still there`)
    const model = JSON.parse(readFileSync(join(root, folder, 'model.json'), 'utf8')) as AircraftModel
    assert.equal(model.id, id)
    assert.ok(readFileSync(join(root, folder, model.file)).equals(glb), 'the file is copied as it is')
    assert.equal(model.licence, 'MIT')
    return model
  }

  const first = await add('better-a321', { lengthM: 44.5, spanM: 35.8 }, ['--type', 'A321'])
  assert.deepEqual(first.draws, [{ type: 'A321', fit: 'exact' }])
  assert.ok(Math.abs((first.sizeM?.length ?? 44.5) - 44.5) < 0.5 && Math.abs((first.sizeM?.span ?? 35.8) - 35.8) < 0.5, 'measured')
  assert.ok((first.wheels ?? []).some((w) => w.main) && (first.wheels ?? []).some((w) => !w.main), 'its wheels are found')
  await expect(['better-a321', 'better-a321', old[2]!, old[3]!, old[4]!, old[5]!], 'every A321 and nothing else')

  // It does not write over what is there.
  const mine = filesIn(join(root, 'visuals/aircraft/better-a321'))
  const again = await tool('model-add', [join(files, 'better-a321.glb'), '--type', 'A321', '--id', 'better-a321', '--licence', 'MIT'], root)
  assert.notEqual(again.code, 0, 'the same name again is refused')
  plain(again.said, 'the same name again')
  assert.deepEqual(filesIn(join(root, 'visuals/aircraft/better-a321')), mine, 'and nothing is written')

  const delta = await add('delta-a321', { lengthM: 44.5, spanM: 35.8 }, ['--type', 'A321', '--airline', 'DAL'])
  assert.deepEqual(delta.draws, [{ type: 'A321', fit: 'exact', airline: 'DAL' }])
  await expect(['delta-a321', 'better-a321', old[2]!, old[3]!, old[4]!, old[5]!], 'the Delta A321 alone')

  const unknown = await add('new-type', { lengthM: 25, spanM: 22 }, ['--type', NEW])
  assert.equal(unknown.draws[0]?.type, NEW)
  assert.equal(unknown.catalog?.type, NEW, 'it tells the app about the new type')
  assert.ok(Math.abs(unknown.catalog!.lengthM - 25) < 0.3 && Math.abs(unknown.catalog!.spanM - 22) < 0.3, 'with the size measured')
  await expect(['delta-a321', 'better-a321', old[2]!, old[3]!, 'new-type', old[5]!], 'the new type alone')
  const { lengthM, spanM } = await stage.run((t, id) => t.aircraft(id)!.model!, CRAFTS[4]!.aircraftId)
  assert.ok(Math.abs(lengthM - 25) < 0.5 && Math.abs(spanM - 22) < 0.5, `drawn ${lengthM.toFixed(1)} by ${spanM.toFixed(1)} m`)

  // The models page says what each stands in for.
  const models = await openModels(server, stage.browser)
  for (const [id, replaces] of [['better-a321', a321], ['delta-a321', 'better-a321'], ['new-type', '']] as const) {
    await models.choose(id)
    assert.equal((await models.data('#modelReplaces')).model ?? '', replaces, `${id} replaces ${replaces || 'nothing'}`)
  }
  assert.deepEqual(models.opened.consoleErrors, [])
  await models.page.context().close()
  const own = new Set(['better-a321', 'delta-a321', 'new-type'])
  assert.deepEqual((await visualsOf(server)).problems.filter((p) => own.has(p.id) && p.severity === 'error'), [], 'nothing is wrong with them')

  // Taken away one at a time, the next best comes back each time.
  const remove = (id: string) => rmSync(join(root, 'visuals/aircraft', id), { recursive: true })
  remove('delta-a321')
  await expect(['better-a321', 'better-a321', old[2]!, old[3]!, 'new-type', old[5]!], 'without the Delta one')
  remove('new-type')
  await expect(['better-a321', 'better-a321', old[2]!, old[3]!, old[4]!, old[5]!], 'without the new type')
  remove('better-a321')
  await expect(old, 'the bundled ones again')

  const after = filesIn(root), outside = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).filter(([path]) => !/^(history|data)/.test(path)))
  assert.deepEqual(outside(after), outside(before), 'the folder is as it was')
  assert.deepEqual(filesIn(join(repositoryRoot, 'visuals')), inRepository, 'and the repository was not touched')
  await stage.clean()
})

acceptance('MDL-1', 'model:add asks for a licence, or for --private', { browser: true, samples: 3 }, async (check) => {
  const root = temporaryFolder('models'), file = join(root, 'mine.glb')
  writeFileSync(file, makeGlb({ lengthM: 44.5, spanM: 35.8 }))
  const none = await tool('model-add', [file, '--type', 'A321', '--id', 'mine'], root)
  assert.notEqual(none.code, 0, 'without a licence it is refused')
  assert.match(none.said, /licen[cs]e/i, 'and says why')
  plain(none.said, 'no licence')
  assert.equal(existsSync(join(root, 'visuals/aircraft/mine')), false, 'nothing is left behind')
  check.sample()
  const kept = await tool('model-add', [file, '--type', 'A321', '--id', 'mine', '--private'], root)
  assert.equal(kept.code, 0, kept.said)
  assert.ok(existsSync(join(root, 'plugins/visuals/aircraft/mine/model.json')), 'a private one goes to plugins/')
  assert.equal(existsSync(join(root, 'visuals/aircraft/mine')), false, 'and only there')
  check.sample()
  const missing = await tool('model-add', [join(root, 'nothing.glb'), '--type', 'A321', '--licence', 'MIT'], root)
  assert.notEqual(missing.code, 0)
  plain(missing.said, 'a file that is not there')
  assert.match(missing.said, /nothing\.glb/, 'it names the file')
  check.sample()
})
