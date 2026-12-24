// Icon or model, and how large. The owner saw frames in which an aircraft was not drawn at all while the view closed in:
// this is the old scripts/lod-sweep.cjs and the sizes of scripts/qa-visual.cjs (commit d10f0ca), for every kind of model.
// The rule is js/lod.js:8-36, but for one change (C-140): an icon or a model, never both. Sizes are those of the old catalog (js/types.js). Distances and px are worked out here.
import assert from 'node:assert/strict'
import type { AircraftKind, AircraftId, Flight } from '@msp-live/model'
import type { DrawnAircraft } from '@msp-live/viewer'
import { acceptance, testPack } from '../harness/index.ts'
import { apart, canvasOf, craftId, earth, eyeOf, fleet, lensPx, openStage, press, seen, toward } from '../fixtures/stage.ts'
import type { Craft, Stage } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
// Type, category, length and span: 23 types with a model of their own, then one for each generic shape.
const TYPES: [type: string | undefined, category: string, lengthM?: number, spanM?: number][] = [
  ['A319', 'A3', 33.8, 35.8], ['A320', 'A3', 37.6, 35.8], ['A321', 'A3', 44.5, 35.8], ['A20N', 'A3', 37.6, 35.8], ['A21N', 'A3', 44.5, 35.8], ['B737', 'A3', 33.6, 35.8],
  ['B738', 'A3', 39.5, 35.8], ['B739', 'A3', 42.1, 35.8], ['B38M', 'A3', 39.5, 35.9], ['B39M', 'A3', 42.2, 35.9], ['BCS1', 'A3', 35, 35.1], ['BCS3', 'A3', 38.7, 35.1],
  ['CRJ7', 'A3', 32.5, 23.2], ['CRJ9', 'A3', 36.2, 24.9], ['E75S', 'A3', 31.7, 26], ['E75L', 'A3', 31.7, 28.7], ['B752', 'A4', 47.3, 38], ['B753', 'A4', 54.4, 38],
  ['A332', 'A5', 58.8, 60.3], ['A333', 'A5', 63.7, 60.3], ['A338', 'A5', 58.8, 64], ['A339', 'A5', 63.7, 64], ['B744', 'A5', 70.7, 64.4],
  ['A359', 'A5', 66.8, 64.8], ['MD11', 'A5', 61.2, 51.7], ['A343', 'A5', 63.7, 60.3], ['MD82', 'A3', 45.1, 32.9], ['GLF5', 'A2', 29.4, 28.5], ['DH8D', 'A3', 32.8, 28.4],
  ['C172', 'A1', 8.3, 11], ['EC35', 'A7', 12.2, 10.2], [undefined, 'A3'], [undefined, 'C2'],
]
// js/motion.js: how much smaller or larger the smallest icon is for a size category; vehicles come first.
const SMALLNESS: Record<string, number> = { A1: 0.7, A2: 0.85, A3: 1, A4: 1.1, A5: 1.25, A7: 0.8, C2: 0.55 }
const smallest = (onSurface: boolean, distanceM: number) => onSurface
  ? 22 - 11 * Math.min(1, Math.max(0, (distanceM - 3000) / 19_000)) : 28 - 8 * Math.min(1, Math.max(0, (distanceM - 3000) / 217_000))

/** One aircraft from 20 km to 100 m, or back, one frame at each distance. */
const sweep = (stage: Stage, id: AircraftId, steps: number, isBack = false) => stage.run(async (t, [id, steps, isBack]) => {
  const frames: { a: DrawnAircraft | undefined; camera: ReturnType<typeof t.camera> }[] = []
  for (let i = 0; i < steps; i++) {
    t.lookAt(id, { headingDeg: 120, pitchDeg: -30, rangeM: 20_000 * (100 / 20_000) ** ((isBack ? steps - 1 - i : i) / (steps - 1)) })
    await t.clock.advance(17)
    frames.push({ a: t.aircraft(id), camera: t.camera() })
  }
  return frames
}, [id, steps, isBack] as const, 90)

acceptance('VIEW-5', 'from 20 km to 100 m every kind of aircraft is drawn in every frame, at its true size', { browser: true, samples: 33 * 36, timeoutMs: 280_000 }, async (check) => {
  // Half stand on the ground, half fly past.
  const crafts: Craft[] = TYPES.map(([typeCode, category], i) => ({
    aircraftId: craftId(i), callsign: `SIZE${i}`, category, ...(typeCode ? { typeCode } : {}), eastM: (i % 6) * 900 - 12_000, northM: Math.floor(i / 6) * 900 - 2000, trackDeg: (i * 47) % 360,
    ...(i % 2 || category === 'C2' ? { ground: true, heightM: 0, speedKt: 0 } : { heightM: 900, speedKt: category === 'A7' || category === 'A1' ? 80 : 180 }),
  }))
  const stage = await openStage(check, { sources: [fleet(PACK, () => crafts).source] }, { width: 640, height: 480 }), { page } = stage
  await stage.advance(4000, { drawEvery: 60 })
  if (!await page.locator('#f-veh').isVisible()) await press(page, '#rail .grp-h[data-open=filters]')
  await page.locator('#f-veh').setChecked(true, { timeout: 5000 })
  await page.keyboard.press('Escape')
  await stage.advance(500, { drawEvery: 10 })
  const canvas = await canvasOf(page)

  // The first time the model is still on its way: until it is there the icon stays, whole.
  let waited = 0
  for (const craft of crafts) for (const [i, { a }] of (await sweep(stage, craft.aircraftId, 12)).entries()) {
    const said = `${craft.typeCode ?? craft.category}, first look, step ${i}`
    assert.ok(a && (a.icon || a.model), `${said}: something is drawn`)
    if (!a.model) assert.ok(a.icon!.opacity > 0.95, `${said}: with no model yet the icon is not faded: ${a.icon!.opacity.toFixed(2)}`)
    if (!a.model && a.trueSizePx > 40) waited++
    check.sample()
  }
  await stage.settled()
  await stage.advance(1000, { drawEvery: 20 })

  await check.row('P-C05', async () => {
    const seenIn = { icon: 0, model: 0, changes: 0 }
    for (const [n, craft] of crafts.entries()) {
      const [, category, realLength, realSpan] = TYPES[n]!, name = craft.typeCode ?? (category === 'C2' ? 'vehicle' : 'unknown jet')
      const isBack = n % 4 > 1, frames = await sweep(stage, craft.aircraftId, 24, isBack)
      if (n % 8 === 7) await stage.advance(1000, { drawEvery: 60 }) // reports come in again
      let before: boolean | undefined, changes = 0
      const last = frames.at(isBack ? 0 : -1)!.a?.model
      assert.ok(last, `${name}: at 100 m its model is drawn`)
      const longest = Math.max(last.lengthM, last.spanM)
      for (const { a, camera } of frames) {
        assert.ok(a, `${name} is there`)
        const distanceM = apart(earth(a, a.trackingHeightM), camera.worldPosition), truePx = (longest * lensPx(camera, canvas)) / distanceM, said = `${name} at ${distanceM.toFixed(0)} m, ${truePx.toFixed(1)} px`
        const near = (actual: number, expected: number, share: number, what: string) => assert.ok(Math.abs(actual / expected - 1) <= share, `${said}: ${what} ${actual.toFixed(2)}, expected ${expected.toFixed(2)}`)
        near(a.distanceM, distanceM, 0.01, 'distance')
        near(a.trueSizePx, truePx, 0.02, 'true size in px')
        assert.ok(a.icon || a.model, `${said}: icon or model is drawn`)
        assert.ok(!(a.icon && a.model), `${said}: icon and model at once`)

        // A hair to either side of a limit is not judged.
        const minimumPx = smallest(a.onSurface, distanceM) * SMALLNESS[category]!
        // It changes where both are equally large, and going away a little later, so that it does not flicker there.
        const changesAt = Math.max(26, minimumPx)
        if (distanceM < 11_900 && truePx > changesAt * 1.02) assert.ok(a.model, `${said}: the model is drawn from ${changesAt.toFixed(1)} px`)
        if (truePx < changesAt * (isBack ? 0.9 : 0.98)) assert.ok(!a.model, `${said}: no model under ${changesAt.toFixed(1)} px`)
        if (a.icon) assert.ok(a.icon.opacity > 0.95, `${said}: the icon is whole, not ${a.icon.opacity.toFixed(2)}`)
        if (before !== undefined && before !== (a.model !== undefined)) changes++
        before = a.model !== undefined
        if (a.icon) near(a.icon.sizePx, Math.max(minimumPx, truePx), 0.02, 'icon size')
        assert.ok(Math.max(a.icon?.sizePx ?? 0, a.model ? Math.max(truePx, 26) : 0) >= Math.min(26, minimumPx) - 0.5, `${said}: large enough to see`)

        if (a.model) {
          if (realLength) near(a.model.lengthM, realLength, 0.02, 'model length in metres')
          if (realSpan) near(a.model.spanM, realSpan, 0.02, 'model span in metres')
          near(a.model.minimumScale, Math.max(1, 26 / truePx), 0.02, 'enlargement to stay visible')
          // Nose and tail as the camera sees them. Up close the middle of the model, which is not told, matters too much.
          if (distanceM > 10 * longest) {
            const eye = eyeOf(camera), along = toward(a, a.model.headingDeg, a.model.pitchDeg), middle = earth(a, a.trackingHeightM), half = a.model.lengthM / 2
            const [nose, tail] = [half, -half].map((k) => seen(eye, [middle[0] + along[0] * k, middle[1] + along[1] * k, middle[2] + along[2] * k])) as [ReturnType<typeof seen>, ReturnType<typeof seen>]
            near(a.model.lengthPx, Math.hypot(nose.x - tail.x, nose.y - tail.y) * lensPx(camera, canvas) * a.model.minimumScale, 0.02, 'model length on the screen')
          }
          // Its light file may be drawn while the detailed one of the same model loads, C-142. Nothing else may be on its way.
          if (a.model.file !== 'far' || a.modelLoading !== a.model.id) assert.equal(a.modelLoading, undefined, `${said}: it is the loaded one`)
        }
        if (a.model) seenIn.model++
        else seenIn.icon++
        check.sample()
      }
      assert.equal(changes, 1, `${name}: it changes once on the way`)
      seenIn.changes++
    }
    assert.ok(seenIn.icon > 200 && seenIn.model > 200 && seenIn.changes === crafts.length, `every state was seen: ${JSON.stringify(seenIn)}`)
  })
  console.log(`frames in which a model was still loading: ${waited}`)

  // Past 12 km no model is drawn, however large it looks through a long lens.
  const jumbo = crafts[TYPES.findIndex(([type]) => type === 'B744')]!.aircraftId
  for (const [rangeM, model] of [[11_800, true], [12_200, false]] as const) {
    await stage.run((t) => t.setCamera({ fovDeg: 5 }))
    await stage.look(jumbo, { headingDeg: 120, pitchDeg: -30, rangeM })
    const a = await stage.run((t, id) => t.aircraft(id)!, jumbo)
    assert.ok(a.trueSizePx > 40, `${a.trueSizePx.toFixed(0)} px through the long lens`)
    assert.equal(a.model !== undefined, model, `at ${rangeM} m ${model ? 'a' : 'no'} model`)
    // No model means the icon must be whole, or nothing at all would be seen: the old app faded it here (js/lod.js:30-33).
    assert.ok(a.model || (a.icon && a.icon.opacity > 0.95), `at ${rangeM} m something is drawn`)
  }
  await stage.clean()
})

const COLOUR = { arriving: '#5fe08a', departing: '#ff7ad9', passing: '#9fc4e8', ground: '#ffb14a' } // js/config.js

acceptance('VIEW-5', 'status colours, outline and ring', { browser: true, samples: 8 }, async (check) => {
  const stage = await openStage(check, { simulate: 'rush' }, { width: 640, height: 480 })
  await stage.advance(6000, { drawEvery: 120 })
  const { flights } = await (await fetch(new URL('/api/v1/flights', stage.server.url), { signal: AbortSignal.timeout(10_000) })).json() as { flights: Flight[] }
  const planes = flights.filter((f) => f.kind === ('jet' satisfies AircraftKind) && f.position && !f.held)
  const look = async (id: AircraftId) => {
    await stage.look(id, { headingDeg: 40, pitchDeg: -35, rangeM: 180 })
    return stage.run((t, id) => t.aircraft(id)!, id)
  }
  const airborne: AircraftId[] = [], surface: AircraftId[] = []
  await check.row('P-C07', async () => {
    const roles = (['arriving', 'departing', 'passing', 'ground'] as const).filter((role) => planes.some((f) => f.role.value === role))
    assert.ok(roles.includes('arriving') && roles.includes('departing') && roles.includes('ground'), `a rush has arrivals, departures and ground traffic: ${roles.join(', ')}`)
    for (const role of roles) for (const { aircraftId: id } of planes.filter((f) => f.role.value === role).slice(0, 2)) {
      const before = await look(id), said = `${id}, ${role}`
      assert.ok(before.model, `${said} is drawn as a model at 180 m`)
      assert.equal(before.model.statusColour?.toLowerCase(), COLOUR[role], `${said}: its tail`)
      assert.equal(before.model.outline?.colour.toLowerCase(), COLOUR[role], `${said}: its outline`)
      assert.ok(before.model.outline!.widthPx >= 0.5 && before.model.outline!.widthPx <= 1.5, `${said}: a thin outline of about 1 px, ${before.model.outline!.widthPx}`)
      ;(before.onSurface ? surface : airborne).push(id)
      check.sample()
    }
    const id = airborne[0]!
    await look(id)
    const { x, y } = await stage.run((t, id) => t.aircraft(id)!.screen!, id)
    await stage.page.mouse.click(x, y)
    await stage.advance(500, { drawEvery: 10 })
    assert.equal(await stage.page.locator('#panel').getAttribute('data-id', { timeout: 5000 }), id, 'a click on a model selects it')
    const { outline } = (await stage.run((t, id) => t.aircraft(id)!, id)).model!
    assert.equal(outline?.colour.toLowerCase(), '#ffe04a', 'the selected one has a yellow outline')
    assert.ok(outline!.widthPx >= 2 && outline!.widthPx <= 3.5, `about 2.5 px thick: ${outline!.widthPx}`)
  })

  await check.row('P-C10', async () => {
    assert.ok(surface.length > 0 && airborne.length > 0, 'both kinds were seen')
    for (const id of surface) {
      const { model } = await look(id), rings = await stage.run(async (t, id) => {
        const out: { width: number | undefined; opacity: number | undefined }[] = []
        for (let i = 0; i < 80; i++) { await t.clock.advance(50, { frameMs: 50, drawEvery: 1000 }); const { ring } = t.aircraft(id)!; out.push({ width: ring?.widthM, opacity: ring?.opacity }) }
        return out
      }, id)
      const across = Math.max(8, 1.1 * Math.max(model!.lengthM, model!.spanM))
      for (const ring of rings) assert.ok(ring.width !== undefined && Math.abs(ring.width / across - 1) < 0.02, `${id}: its ring is ${ring.width} m across, expected ${across.toFixed(1)}`)
      const opacity = rings.map((ring) => ring.opacity!), top = Math.max(...opacity), low = Math.min(...opacity)
      assert.ok(Math.abs(top - 0.6) < 0.03 && Math.abs(low - 0.24) < 0.03, `${id}: it pulses between 0.24 and 0.6: ${low.toFixed(2)} to ${top.toFixed(2)}`)
      for (let i = 40; i < 80; i++) assert.ok(Math.abs(opacity[i]! - opacity[i - 40]!) < 0.03, `${id}: every 2 s`)
      assert.ok(Math.abs(opacity.indexOf(top) % 40 - opacity.indexOf(low) % 40) >= 18 && Math.abs(opacity.indexOf(top) % 40 - opacity.indexOf(low) % 40) <= 22, `${id}: faintest a second after it is strongest`)
      check.sample()
      await stage.look(id, { headingDeg: 40, pitchDeg: -35, rangeM: 9000 })
      const far = await stage.run((t, id) => t.aircraft(id)!, id)
      assert.ok(!far.model && !far.ring, `${id}: drawn as an icon it has no ring`)
    }
    for (const id of airborne) { assert.equal((await look(id)).ring, undefined, `${id}: no ring in the air`); check.sample() }
  })
  await stage.clean()
})
