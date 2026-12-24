// Models with something wrong with them. Each problem is said in plain words by model:add or model:check, in /visuals and
// on the models page. A usable model is drawn, a broken one gives way to the next best.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AircraftModel } from '@msp-live/model'
import { acceptance, temporaryFolder, testPack } from '../harness/index.ts'
import { makeGlb, triangleCount } from '../fixtures/made-glb.ts'
import { bundledFor, openModels, plain, putModel, tool, until, visualsOf } from '../fixtures/models.ts'
import { between, craftId, fleet, noseOnScreen, eyeOf, openStage, pictureOf, press } from '../fixtures/stage.ts'
import type { Craft } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
interface Case { id: string; type: string; lengthM: number; spanM: number; drawn: boolean; severity?: 'error' | 'warning'; words: RegExp[] }
// Real sizes, as in the old catalog (js/types.js).
const CASES: Case[] = [
  { id: 'in-centimetres', type: 'A319', lengthM: 33.8, spanM: 35.8, drawn: true, words: [] },
  { id: 'backwards', type: 'B738', lengthM: 39.5, spanM: 35.8, drawn: true, words: [] },
  { id: 'bare', type: 'A320', lengthM: 37.6, spanM: 35.8, drawn: true, words: [/wheel/i, /light/i, /status/i] },
  { id: 'too-heavy', type: 'B752', lengthM: 47.3, spanM: 38, drawn: false, severity: 'error', words: [/triangle/i, /100[ ,.]?000/] },
  { id: 'corrupt', type: 'E75L', lengthM: 31.7, spanM: 28.7, drawn: false, severity: 'error', words: [/model\.glb/] },
  { id: 'cut-short', type: 'CRJ9', lengthM: 36.2, spanM: 24.9, drawn: false, severity: 'error', words: [/model\.glb/] },
  { id: 'no-licence', type: 'A332', lengthM: 58.8, spanM: 60.3, drawn: false, severity: 'error', words: [/licen[cs]e/i] },
  { id: 'no-licence-private', type: 'CRJ7', lengthM: 32.5, spanM: 23.2, drawn: true, severity: 'warning', words: [/licen[cs]e/i] },
]
const CRAFTS: Craft[] = CASES.map(({ type }, i) => ({ aircraftId: craftId(i), callsign: `BAD${i}`, typeCode: type, category: 'A3', eastM: 1500 + 120 * (i % 4), northM: -2500 + 120 * Math.floor(i / 4), heightM: 0, ground: true, speedKt: 0, trackDeg: 60 }))
const craftOf = (id: string) => CRAFTS[CASES.findIndex((one) => one.id === id)]!

acceptance('MDL-2', 'each fault is named, usable models are drawn, broken ones give way', { browser: true, samples: CASES.length * 3 + 4, timeoutMs: 280_000 }, async (check) => {
  const stage = await openStage(check, { sources: [fleet(PACK, () => CRAFTS).source] }, { width: 800, height: 600 }), { server } = stage, { root } = server, files = temporaryFolder('glb')
  await stage.advance(3000, { drawEvery: 60 })

  // Two go through model:add, which measures and guesses.
  const add = async (id: string, options: Partial<Parameters<typeof makeGlb>[0]>): Promise<{ said: string; model: AircraftModel; path: string }> => {
    const { type, lengthM, spanM } = CASES.find((one) => one.id === id)!, file = join(files, `${id}.glb`)
    writeFileSync(file, makeGlb({ lengthM, spanM, ...options }))
    const { said } = await tool('model-add', [file, '--type', type, '--id', id, '--licence', 'MIT'], root)
    plain(said, `model:add ${id}`)
    const path = join(root, 'visuals/aircraft', id, 'model.json')
    return { said, path, model: JSON.parse(readFileSync(path, 'utf8')) as AircraftModel }
  }
  const small = await add('in-centimetres', { unitsPerMetre: 100 })
  assert.match(small.said, /centimet(re|er)s/i, 'a file in centimetres is recognised')
  assert.match(small.said, /3[ ,.]?380/, 'and its odd length is told')
  // It says what it thinks; if it did not write it down itself, do as it says.
  if (small.model.metresPerUnit !== 0.01) writeFileSync(small.path, JSON.stringify({ ...small.model, metresPerUnit: 0.01, sizeM: { length: 33.8, span: 35.8 }, wheels: small.model.wheels?.map((w) => ({ ...w, at: w.at.map((v) => (Math.abs(w.at[2]) > 40 ? v / 100 : v)) })) }))
  const turned = await add('backwards', { noseToMinusZ: true })
  assert.match(turned.said, /nose/i, 'it says which way it thinks the nose points')
  assert.equal(turned.model.noseAxis, '-z', 'and sees that the fin is at the other end')
  check.sample(2)

  // The rest are put there by hand, as from a careless download.
  const good = makeGlb({ lengthM: 36, spanM: 30 }), use = (id: string) => ({ id, draws: [{ type: CASES.find((one) => one.id === id)!.type, fit: 'exact' as const }], licence: 'MIT' }), without = ({ licence: _, ...rest }: ReturnType<typeof use>) => rest
  putModel(root, 'visuals', makeGlb({ lengthM: 37.6, spanM: 35.8, gear: false, status: false }), use('bare'))
  const heavy = makeGlb({ lengthM: 47.3, spanM: 38, triangles: 100_500 })
  assert.ok(triangleCount(heavy) > 100_000 && heavy.length < 10_000_000, 'too many triangles, but not too many bytes')
  putModel(root, 'visuals', heavy, use('too-heavy'))
  putModel(root, 'visuals', Buffer.from('this is not a model at all, whatever its name says'), use('corrupt'))
  putModel(root, 'visuals', good.subarray(0, Math.floor(good.length / 2)), use('cut-short'))
  putModel(root, 'visuals', makeGlb({ lengthM: 58.8, spanM: 60.3 }), without(use('no-licence')))
  putModel(root, 'plugins/visuals', makeGlb({ lengthM: 32.5, spanM: 23.2 }), without(use('no-licence-private')))

  // model:check: a line for each, and a bad end.
  const checked = await tool('model-check', [], root), lines = checked.said.split('\n')
  assert.equal(checked.code, 1, 'model:check ends with 1 when something is broken')
  plain(checked.said, 'model:check')
  for (const { id, words } of CASES) {
    const about = lines.filter((line) => new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(line)).join('\n')
    assert.ok(about, `model:check has a line for ${id}`)
    for (const word of words) assert.match(about, word, `model:check on ${id}`)
    check.sample()
  }

  // The aircraft.
  await stage.look({ lon: PACK.center.lon + 1680 / 78870, lat: PACK.center.lat - 2440 / 111320 }, { headingDeg: 0, pitchDeg: -50, rangeM: 420 })
  const want = CASES.map(({ id, type, drawn }) => (drawn ? id : bundledFor(type).id)), drawnWith = () => stage.run((t, ids) => ids.map((id) => t.aircraft(id)?.model?.id ?? 'none'), CRAFTS.map((c) => c.aircraftId))
  await until(stage, 'the good ones are drawn, the bad ones replaced', async () => (await drawnWith()).join() === want.join()).catch(async () => assert.deepEqual(await drawnWith(), want))
  for (const { id, drawn, lengthM, spanM } of CASES) {
    const a = await stage.run((t, id) => t.aircraft(id)!, craftOf(id).aircraftId), near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual / expected - 1) < 0.02, `${id}: ${what} ${actual.toFixed(1)}, expected ${expected}`)
    near(a.model!.lengthM, lengthM, 'length'); near(a.model!.spanM, spanM, 'span')
    assert.ok(between(a.model!.headingDeg, 60) < 1, `${id}: heads the right way`)
    if (id === 'bare') {
      assert.equal(a.model!.statusColour, undefined, 'no part to colour')
      assert.ok(a.model!.outline, 'so the outline tells')
      assert.equal(a.model!.gearShown, undefined)
    }
    if (drawn) assert.ok(a.model!.lengthPx > 26 && a.model!.lengthPx < 200, `${id}: ${a.model!.lengthPx.toFixed(0)} px long on the screen`)
    check.sample()
  }

  // Said to the page too.
  const { problems } = await visualsOf(server), models = await openModels(server, stage.browser)
  for (const { id, severity, words } of CASES) {
    const mine = problems.filter((p) => p.id === id)
    if (severity === undefined) assert.ok(mine.every((p) => p.severity !== 'error'), `${id}: usable, so no error: ${JSON.stringify(mine)}`)
    else {
      assert.ok(mine.some((p) => p.severity === severity && p.kind === 'aircraft'), `${id}: ${severity} in /visuals`)
      assert.ok(severity === 'error' || mine.every((p) => p.severity !== 'error'), `${id}: only a warning`)
      const text = mine.map((p) => p.message).join('\n')
      plain(text, id)
      for (const word of words) assert.match(text, word, `/visuals on ${id}`)
      const item = models.page.locator(`#problems li[data-item="${id}"][data-severity=${severity}][data-kind=aircraft]`)
      assert.ok(await item.count() >= 1, `${id}: on the models page`)
      assert.ok((await item.first().innerText({ timeout: 5000 })).trim().length > 10, `${id}: in words there`)
    }
    assert.equal(await models.page.locator(`#models button[data-model="${id}"]`).count(), CASES.find((one) => one.id === id)!.drawn ? 1 : 0, `${id}: offered on the models page only when usable`)
    check.sample()
  }
  await models.page.context().close()

  // The one that faced backwards: its fin, the only coloured part, must be seen at the tail end.
  await press(stage.page, '#hideHud') // no outline, no ring
  for (const id of ['backwards', 'in-centimetres']) {
    const { aircraftId, trackDeg } = craftOf(id)
    await stage.look(aircraftId, { headingDeg: 0, pitchDeg: -89, rangeM: 90 })
    const { a, camera } = await stage.run((t, id) => ({ a: t.aircraft(id)!, camera: t.camera() }), aircraftId), picture = await pictureOf(stage.page)
    let x = 0, y = 0, n = 0
    // Ground traffic is orange (#ffb14a); the body and the wings are grey, and no map tile of the harness has more red than 179.
    for (let dx = -220; dx <= 220; dx += 2) for (let dy = -220; dy <= 220; dy += 2) { const [r, g, b] = picture.at(a.screen!.x + dx, a.screen!.y + dy); if (r > 200 && r > g + 15 && g > b + 25) { x += dx; y += dy; n++ } }
    assert.ok(n >= 10, `${id}: its fin is seen in the status colour, ${n} places`)
    const nose = (noseOnScreen(eyeOf(camera), a, a.trackingHeightM, trackDeg, 0) * Math.PI) / 180, forward = (x / n) * Math.sin(nose) - (y / n) * Math.cos(nose)
    assert.ok(forward < -0.25 * a.model!.lengthPx, `${id}: at the tail, ${forward.toFixed(0)} px from the middle of ${a.model!.lengthPx.toFixed(0)}`)
    check.sample()
  }
  await stage.clean()
})
