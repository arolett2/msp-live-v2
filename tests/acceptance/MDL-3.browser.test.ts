// The bundled models as the page draws them. MDL-3.test.ts measures the files; the sizes here are the same old catalog
// (js/types.js, commit d10f0ca), and the gear rule is js/pose.js:95-108.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { acceptance, repositoryRoot, testPack } from '../harness/index.ts'
import { bundledFor, openModels } from '../fixtures/models.ts'
import { canvasOf, craftId, fleet, lensPx, modelsIn, openStage } from '../fixtures/stage.ts'
import type { Craft } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
type Row = [type: string, category: string, lengthM: number, spanM: number, drawnAs: string]
const OWN: Row[] = ([
  ['A319', 33.8, 35.8], ['A320', 37.6, 35.8], ['A321', 44.5, 35.8], ['A20N', 37.6, 35.8], ['A21N', 44.5, 35.8], ['B737', 33.6, 35.8], ['B738', 39.5, 35.8], ['B739', 42.1, 35.8],
  ['B38M', 39.5, 35.9], ['B39M', 42.2, 35.9], ['BCS1', 35, 35.1], ['BCS3', 38.7, 35.1], ['CRJ7', 32.5, 23.2], ['CRJ9', 36.2, 24.9], ['E75S', 31.7, 26], ['E75L', 31.7, 28.7],
  ['B752', 47.3, 38], ['B753', 54.4, 38], ['A332', 58.8, 60.3], ['A333', 63.7, 60.3], ['A338', 58.8, 64], ['A339', 63.7, 64], ['B744', 70.7, 64.4],
] as const).map(([type, length, span]) => [type, 'A3', length, span, type])
// A relative stretched to the type's own size.
const RELATIVE: Row[] = ([
  ['A318', 31.4, 34.1, 'A319'], ['A19N', 33.8, 35.8, 'A20N'], ['B734', 36.4, 28.9, 'B737'], ['B37M', 35.6, 35.9, 'B38M'], ['B3XM', 43.8, 35.9, 'B39M'], ['CRJ1', 26.8, 21.2, 'CRJ7'], ['CRJ2', 26.8, 21.2, 'CRJ7'],
  ['CRJX', 39.1, 26.2, 'CRJ9'], ['E170', 29.9, 26, 'E75S'], ['E190', 36.2, 28.7, 'E75L'], ['E195', 38.7, 28.7, 'E75L'], ['E290', 36.3, 33.7, 'E75L'], ['E295', 41.5, 35.1, 'E75L'], ['B748', 76.3, 68.4, 'B744'],
] as const).map(([type, length, span, as]) => [type, 'A3', length, span, as])
const GENERIC: Row[] = [
  ['A359', 'A5', 66.8, 64.8, 'generic:widebody'], ['MD11', 'A5', 61.2, 51.7, 'generic:widebody3'], ['A343', 'A5', 63.7, 60.3, 'generic:widebody4'], ['MD82', 'A3', 45.1, 32.9, 'generic:regional'],
  ['GLF5', 'A2', 29.4, 28.5, 'generic:bizjet'], ['DH8D', 'A3', 32.8, 28.4, 'generic:turboprop'], ['C172', 'A1', 8.3, 11, 'generic:light'], ['EC35', 'A7', 12.2, 10.2, 'generic:heli'],
]
const ROWS = [...OWN, ...RELATIVE, ...GENERIC]

acceptance('MDL-3', '23 dedicated models and the generic shapes, each at its real length and span', { browser: true, samples: ROWS.length + 2, timeoutMs: 180_000 }, async (check) => {
  const crafts: Craft[] = [...ROWS.map(([typeCode, category]) => ({ typeCode, category })), { category: 'A3' }].map((what, i) => ({
    ...what, aircraftId: craftId(i), callsign: `ROW${i}`, eastM: 2500 + 110 * (i % 7), northM: -3500 + 110 * Math.floor(i / 7), heightM: 0, ground: true, speedKt: 0, trackDeg: 15,
  }))
  const stage = await openStage(check, { sources: [fleet(PACK, () => crafts).source] }, { width: 640, height: 480 })
  await stage.advance(3000, { drawEvery: 60 })
  await check.row('P-C06', async () => {
    const used = new Set<string>()
    for (const [i, craft] of crafts.entries()) {
      // One look for each group of a few: all of a row are near enough to be models.
      if (i % 7 === 0) await stage.look(crafts[Math.min(crafts.length - 1, i + 3)]!.aircraftId, { headingDeg: 0, pitchDeg: -45, rangeM: 200 })
      const model = await stage.run((t, id) => t.aircraft(id)?.model, craft.aircraftId), row = ROWS[i]
      // A C172 is 11 m: 22 px takes a closer look.
      const seen = model ?? (await stage.look(craft.aircraftId, { headingDeg: 0, pitchDeg: -45, rangeM: 120 }), await stage.run((t, id) => t.aircraft(id)?.model, craft.aircraftId)), name = row?.[0] ?? 'an unknown type'
      assert.ok(seen, `${name} is drawn as a model`)
      assert.equal(seen.id, bundledFor(row?.[4] ?? 'generic:narrowbody').id, `${name}: drawn as ${row?.[4] ?? 'a narrowbody'}`)
      if (row) assert.ok(Math.abs(seen.lengthM / row[2] - 1) < 0.02 && Math.abs(seen.spanM / row[3] - 1) < 0.02, `${name}: ${seen.lengthM.toFixed(1)} by ${seen.spanM.toFixed(1)} m, really ${row[2]} by ${row[3]}`)
      used.add(seen.id)
      check.sample()
    }
    assert.equal(used.size, 23 + 9, 'every bundled model but the vehicle was seen')
    check.sample()
  })
  await stage.clean()
})

acceptance('MDL-3', 'gear up in cruise, and rotors turn', { browser: true, samples: 8 }, async (check) => {
  const jet = { typeCode: 'A320', category: 'A3' }
  const cases: { name: string; gear: boolean; craft: Craft }[] = [
    { name: 'a jet in cruise', gear: false, craft: { ...jet, aircraftId: craftId(1), callsign: 'CRUISE1', eastM: -9000, northM: 9000, heightM: 6000, speedKt: 420, trackDeg: 90 } },
    { name: 'a jet climbing at 900 m', gear: false, craft: { ...jet, aircraftId: craftId(2), callsign: 'CLIMB1', eastM: 9000, northM: 5000, heightM: 900, speedKt: 200, trackDeg: 45, climbFpm: 1800 } },
    { name: 'a jet coming down at 400 m', gear: true, craft: { ...jet, aircraftId: craftId(3), callsign: 'FINAL1', eastM: 7000, northM: -4000, heightM: 450, speedKt: 140, trackDeg: 301, climbFpm: -300 } },
    { name: 'a jet on the ground', gear: true, craft: { ...jet, aircraftId: craftId(4), callsign: 'TAXI1', eastM: 200, northM: -200, heightM: 0, ground: true, speedKt: 10, trackDeg: 200 } },
    { name: 'a light aircraft, whose wheels are fixed', gear: true, craft: { typeCode: 'C172', category: 'A1', aircraftId: craftId(5), callsign: 'N172T', eastM: -5000, northM: -7000, heightM: 1200, speedKt: 100, trackDeg: 180 } },
  ]
  const heli: Craft = { typeCode: 'EC35', category: 'A7', aircraftId: craftId(6), callsign: 'LIFE1', eastM: 3000, northM: 6000, heightM: 300, speedKt: 90, trackDeg: 270 }
  const stage = await openStage(check, { sources: [fleet(PACK, () => [...cases.map((one) => one.craft), heli]).source] }, { width: 640, height: 480 })
  await stage.advance(6000, { drawEvery: 60 })
  await check.row('P-C09', async () => {
    for (const { name, gear, craft } of cases) {
      await stage.look(craft.aircraftId, { headingDeg: 40, pitchDeg: -15, rangeM: 120 })
      const model = await stage.run((t, id) => t.aircraft(id)?.model, craft.aircraftId)
      assert.ok(model, `${name} is drawn as a model`)
      // Fixed wheels may also be told by having no part that can go.
      assert.equal(model.gearShown ?? true, gear, `${name}: wheels ${gear ? 'down' : 'up'}`)
      if (!gear) assert.equal(model.gearShown, false)
      check.sample()
    }
    await stage.look(heli.aircraftId, { headingDeg: 40, pitchDeg: -15, rangeM: 60 })
    const turns = await stage.run(async (t, id) => {
      const out: { at: number; node: string; angleDeg: number }[] = []
      for (let i = 0; i < 60; i++) { await t.clock.advance(10, { frameMs: 10, drawEvery: 100 }); const spin = t.aircraft(id)?.model?.spin[0]; if (spin) out.push({ at: t.clock.now, ...spin }) }
      return out
    }, heli.aircraftId)
    assert.equal(turns.length, 60, 'the helicopter has a rotor')
    // 6.5 turns a second is 23.4 degrees in 10 ms, always the same way round.
    const steps = turns.slice(1).map((now, i) => ((now.angleDeg - turns[i]!.angleDeg) % 360 + 540) % 360 - 180), way = Math.sign(steps[0]!)
    for (const step of steps) assert.ok(Math.abs(step * way - 23.4) < 1, `the rotor turns ${step.toFixed(1)} degrees in 10 ms, expected 23.4`)
    const jetSpin = await stage.run((t, id) => t.aircraft(id)?.model?.spin.length ?? 0, cases[0]!.craft.aircraftId)
    assert.equal(jetSpin, 0, 'a jet has no turning parts')
    check.sample(3)
  })
  await stage.clean()
})

acceptance('MDL-3', 'the models page shows size, wheels, lights and gear of each', { browser: true, samples: 34, timeoutMs: 200_000 }, async (check) => {
  const stage = await openStage(check, { sources: [fleet(PACK, () => []).source] }, { width: 640, height: 480 })
  const page = await openModels(stage.server, stage.browser), bundled = [...modelsIn(join(repositoryRoot, 'visuals/aircraft')).values()].filter((model) => model.priority === -100)
  assert.equal(bundled.length, 34)
  assert.equal(await page.page.locator('#models button[data-model]').count(), 34, 'all of them are offered')
  const number = (text: string | undefined, what: string): number => { const value = Number(text); assert.ok(text !== undefined && text !== '' && Number.isFinite(value), `${what}: "${text}" is a number`); return value }
  for (const model of bundled) {
    await page.choose(model.id)
    const button = page.page.locator(`#models button[data-model="${model.id}"]`)
    assert.equal(await button.getAttribute('data-state', { timeout: 5000 }), 'ready', model.id)
    assert.equal(await button.getAttribute('data-origin', { timeout: 5000 }), 'public')
    const size = await page.data('#modelSize'), exact = model.draws.find((use) => use.fit === 'exact'), row = OWN.find(([type]) => type === exact?.type), length = number(size.lengthM, `${model.id}: length`), span = number(size.spanM, `${model.id}: span`)
    if (exact) {
      assert.ok(row, `${exact.type} is one of the 23`)
      assert.ok(Math.abs(length / row[2] - 1) < 0.02 && Math.abs(span / row[3] - 1) < 0.02, `${model.id}: ${length} by ${span} m, a real ${row[0]} is ${row[2]} by ${row[3]}`)
      assert.ok(Math.abs(number(size.realLengthM, `${model.id}: real length`) - row[2]) < 0.06 && Math.abs(number(size.realSpanM, `${model.id}: real span`) - row[3]) < 0.06, `${model.id}: beside the real size`)
    } else assert.ok(Math.abs(length / model.sizeM!.length - 1) < 0.02, `${model.id}: length ${length}`)
    const triangles = number(size.triangles, `${model.id}: triangles`)
    assert.ok(triangles > 50 && triangles <= (model.farFile === undefined ? 10_000 : 40_000), `${model.id}: light enough, ${triangles}`)
    const uses = await page.page.locator('#modelUses li[data-type]').evaluateAll((all) => all.map((el) => `${el.getAttribute('data-type')} ${el.getAttribute('data-fit')}`))
    assert.deepEqual(uses.sort(), model.draws.map((use) => `${use.type} ${use.fit}`).sort(), `${model.id}: what it draws`)
    const points = await page.page.locator('#modelPoints li[data-point]').evaluateAll((all) => all.map((el) => ({ point: el.getAttribute('data-point'), at: (el.getAttribute('data-at') ?? '').split(',').map(Number) })))
    const wants = [...(model.wheels ?? []).map((w) => ({ point: w.main ? 'wheel-main' : 'wheel-nose', at: [...w.at] })), ...Object.entries(model.lights ?? {}).map(([point, at]) => ({ point, at: [...at] }))]
    assert.equal(points.length, wants.length, `${model.id}: a line for each wheel and light`)
    for (const want of wants) assert.ok(points.some((p) => p.point === want.point && p.at.length === 3 && p.at.every((v, i) => Math.abs(v - want.at[i]!) < 0.06)), `${model.id}: ${want.point} at ${want.at.join(', ')}`)
    // Told apart by whether the model has the part, not by a list of names.
    if (exact) assert.equal(await page.page.locator('#gearSwitch').isEnabled({ timeout: 5000 }), true, `${model.id}: its gear can be raised`)
    check.sample()
  }
  assert.deepEqual(page.opened.consoleErrors, [])
  assert.deepEqual(page.opened.blocked, [])
})

// C-142: at 200 to 250 px the two look alike, and between them it stays as it was, or it would change back and forth.
acceptance('MDL-3', 'a detailed model is drawn only from close by, and otherwise its light file', { browser: true, samples: 7 }, async (check) => {
  const craft: Craft = { aircraftId: craftId(1), callsign: 'NEAR1', typeCode: 'A320', category: 'A3', eastM: 2500, northM: -3500, heightM: 0, ground: true, speedKt: 0, trackDeg: 15 }
  assert.ok(bundledFor('A320').farFile, 'the A320 has both')
  const stage = await openStage(check, { sources: [fleet(PACK, () => [craft]).source] }, { width: 1000, height: 700 }), canvas = await canvasOf(stage.page)
  await stage.advance(3000, { drawEvery: 60 })
  for (const [px, file] of [[60, 'far'], [190, 'far'], [230, 'far'], [270, 'near'], [600, 'near'], [220, 'near'], [180, 'far']] as const) {
    const lens = lensPx(await stage.run((t) => t.camera()), canvas)
    await stage.look(craft.aircraftId, { headingDeg: 105, pitchDeg: -20, rangeM: (37.6 * lens) / px })
    await stage.advance(1500, { drawEvery: 10 })
    const model = await stage.run((t, id) => t.aircraft(id)?.model, craft.aircraftId)
    assert.equal(model?.file, file, `at ${px} px the ${file} file is drawn`)
    check.sample()
  }
  await stage.clean()
})
