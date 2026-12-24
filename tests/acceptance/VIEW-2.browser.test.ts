// Which way aircraft point on the screen. The owner saw icons 30 to 90 degrees off their path when the camera looked
// south, and icon and model a few degrees apart in a tilted view: checks A and B of the old scripts/qa-direction.cjs
// (commit d10f0ca), with its limits. The expected direction is worked out here from the camera's own place, not taken from the page.
import assert from 'node:assert/strict'
import type { DrawnAircraft } from '@msp-live/viewer'
import { acceptance, testPack } from '../harness/index.ts'
import { bearing, between, canvasOf, craftId, earth, eyeOf, fleet, lensOf, lensPx, noseOnScreen, openStage, placeAt, press } from '../fixtures/stage.ts'
import type { Craft, Eye, Stage } from '../fixtures/stage.ts'

const HEADINGS = [0, 120, 215, 300]
const onScreen = (a: DrawnAircraft, width: number, height: number) => a.screen !== undefined && a.screen.x > 0 && a.screen.y > 0 && a.screen.x < width && a.screen.y < height
const everyone = (stage: Stage) => stage.run((t) => ({ camera: t.camera(), aircraft: t.drawn().map((id) => t.aircraft(id)!) }))

/** How far a direction on screen is from the aircraft's own. On the surface it lies level, except at take-off and
 * landing speed: on its main wheels it may be 8 degrees nose up (js/pose.js:45-52). In the air the nose is raised by an attitude that only
 * a model tells; without one, any that motion may draw (-6 to 16 degrees, js/pose.js:50) will do, and the 12 degrees of the next check hold it to the path. */
function offNose(eye: Eye, a: DrawnAircraft, deg: number): number {
  const pitches = a.onSurface ? (a.groundSpeedKt < 60 ? [0] : a.model ? [a.model.pitchDeg] : Array.from({ length: 17 }, (_, i) => i / 2)) : a.model ? [a.model.pitchDeg] : Array.from({ length: 45 }, (_, i) => i / 2 - 6)
  return Math.min(...pitches.map((pitch) => between(deg, noseOnScreen(eye, a, a.trackingHeightM, a.headingDeg, pitch))))
}

acceptance('VIEW-2', 'on a rush, icons point where the aircraft point and go, from four sides', { browser: true, samples: 4 * 40, timeoutMs: 260_000 }, async (check) => {
  const width = 1024, height = 768
  const stage = await openStage(check, { simulate: 'rush' }, { width, height }), pack = testPack('kmsp'), canvas = await canvasOf(stage.page)
  await stage.advance(5000, { drawEvery: 100 })
  const seenMoving = new Set<string>()
  let southward = 0
  for (const headingDeg of HEADINGS) for (const [far, up, pitchDeg] of [[4000, 3200, -40], [38_000, 30_000, -40]] as const) {
    // Back from the field along the view, as the old check stood.
    const back = placeAt(pack, -far * Math.sin((headingDeg * Math.PI) / 180), -far * Math.cos((headingDeg * Math.PI) / 180))
    await stage.place({ ...back, heightM: up, headingDeg, pitchDeg, rollDeg: 0 })
    // Far out the "Back to" chip comes, and the middle of the picture moves down below it. The camera's, not the aircraft's.
    await stage.advance(1500, { drawEvery: 20 })
    const first = await everyone(stage)
    await stage.advance(6000, { drawEvery: 60 })
    const second = await everyone(stage), eye = eyeOf(first.camera), where = `camera at ${up} m looking ${headingDeg}`
    assert.ok(between(first.camera.headingDeg, headingDeg) < 0.1 && Math.abs(first.camera.pitchDeg - pitchDeg) < 0.1 && Math.abs(first.camera.heightM - up) < 1, `${where}: the camera is there, ${JSON.stringify(first.camera)}`)
    assert.ok(Math.abs(second.camera.lat - first.camera.lat) < 1e-7 && Math.abs(second.camera.lon - first.camera.lon) < 1e-7, 'and stayed there')
    assert.ok(Math.hypot(second.camera.pictureCentre.x - first.camera.pictureCentre.x, second.camera.pictureCentre.y - first.camera.pictureCentre.y) < 0.1, `${where}: the middle of the picture stayed too`)

    // The places on the screen are true ones: one lens, the camera's own, fits them all.
    const visible = first.aircraft.filter((a) => onScreen(a, width, height)), lens = lensOf(eye, visible.map((a) => ({ at: earth(a, a.trackingHeightM), screen: a.screen! })))
    assert.ok(lens.worstPx < 1.5, `${where}: every aircraft is on the screen where it is in the world, the worst ${lens.worstPx.toFixed(2)} px off`)
    assert.ok(Math.abs(lens.px / lensPx(first.camera, canvas) - 1) < 0.01, `${where}: seen through the camera's lens, ${lens.px.toFixed(0)} px`)
    assert.ok(Math.hypot(lens.x - first.camera.pictureCentre.x, lens.y - first.camera.pictureCentre.y) < 1.5, `${where}: with the middle where it is said to be`)

    let moving = 0, moved = 0
    for (const a of visible) {
      if (a.groundSpeedKt < 5 || !a.icon) continue
      const said = `${where}: ${a.aircraftId}, heading ${a.headingDeg.toFixed(0)}${a.onSurface ? ' on the ground' : ''}`
      const off = offNose(eye, a, a.icon.noseDeg)
      assert.ok(off <= 2, `${said}: its icon points ${a.icon.noseDeg.toFixed(1)}, ${off.toFixed(1)} degrees off its heading as seen`)
      assert.ok(a.projectedNoseDeg !== undefined && offNose(eye, a, a.projectedNoseDeg) <= 2, `${said}: and the page's own sum agrees`)
      if (a.model) assert.ok(between(a.icon.noseDeg, a.model.noseDeg) <= 2, `${said}: icon ${a.icon.noseDeg.toFixed(1)}, model ${a.model.noseDeg.toFixed(1)}`)
      check.sample(); moving++
      seenMoving.add(a.aircraftId)
      if (headingDeg === 215) southward++
      const later = second.aircraft.find((b) => b.aircraftId === a.aircraftId)
      if (!later?.screen || between(later.headingDeg, a.headingDeg) > 3) continue
      const dx = later.screen.x - a.screen!.x, dy = later.screen.y - a.screen!.y
      if (Math.hypot(dx, dy) < 10) continue
      const drift = between(a.icon.noseDeg, bearing(dx, dy))
      assert.ok(drift <= 12, `${said}: its icon points ${a.icon.noseDeg.toFixed(0)} and it moves ${bearing(dx, dy).toFixed(0)} on the screen`)
      check.sample(); moved++
    }
    assert.ok(moving >= 12, `${where}: ${moving} moving aircraft seen`)
    if (up < 10_000) assert.ok(moved >= 4, `${where}: ${moved} of them went far enough to tell`)
  }
  assert.ok(seenMoving.size >= 20, `${seenMoving.size} different moving aircraft`)
  assert.ok(southward >= 12, 'and enough of them looking south, where the fault was')
  await stage.clean()
})

// The icon gives way to the model at 26 to 28 px (C-140). Seen from the same side, the last of one and the first of the other point alike.
acceptance('VIEW-2', 'icon and model point the same way where one gives way to the other', { browser: true, samples: 60 }, async (check) => {
  const pack = testPack('kmsp')
  // Eight ways to go, on the ground and in the air: level, climbing and coming down.
  const crafts: Craft[] = [0, 45, 90, 135, 180, 225, 270, 315].flatMap((trackDeg, i) => [
    { heightM: 0, speedKt: 12, ground: true, eastM: -9000 }, { heightM: 1200, speedKt: 160, climbFpm: 2200, eastM: 9000 }, { heightM: 1500, speedKt: 150, climbFpm: -900, eastM: 14_000 },
  ].map((kind, k) => ({ ...kind, aircraftId: craftId(i * 3 + k), callsign: `TST${i}${k}`, typeCode: 'A320', category: 'A3', northM: i * 1500 - 6000, trackDeg })))
  const stage = await openStage(check, { sources: [fleet(pack, () => crafts).source] })
  await stage.advance(6000, { drawEvery: 100 })
  const canvas = await canvasOf(stage.page)
  let pitched = 0
  for (const craft of crafts) for (const [headingDeg, pitchDeg] of [[200, -40], [75, -25], [330, -70]] as const) {
    const lens = lensPx(await stage.run((t) => t.camera()), canvas), said = `${craft.callsign} on ${craft.trackDeg}, seen from ${headingDeg}/${pitchDeg}`
    const at = async (px: number) => {
      await stage.look(craft.aircraftId, { headingDeg, pitchDeg, rangeM: (37.6 * lens) / px })
      return stage.run((t, id) => ({ a: t.aircraft(id)!, camera: t.camera() }), craft.aircraftId)
    }
    const { a: { icon } } = await at(23), { a, camera } = await at(30)
    assert.ok(icon, `${said}: an icon at 23 px`)
    assert.ok(a.model, `${said}: a model at 30 px`)
    assert.ok(between(icon.noseDeg, a.model.noseDeg) <= 2, `${said}: icon ${icon.noseDeg.toFixed(1)}, model ${a.model.noseDeg.toFixed(1)}, body pitch ${a.model.pitchDeg.toFixed(1)}`)
    assert.ok(between(a.model.headingDeg, craft.trackDeg) <= 1, `${said}: the model heads ${a.model.headingDeg.toFixed(1)}`)
    const own = noseOnScreen(eyeOf(camera), a, a.trackingHeightM, craft.trackDeg, a.model.pitchDeg)
    assert.ok(between(a.model.noseDeg, own) <= 2, `${said}: the model's nose is seen at ${a.model.noseDeg.toFixed(1)}, expected ${own.toFixed(1)}`)
    if (Math.abs(a.model.pitchDeg) > 3) pitched++
    check.sample()
  }
  assert.ok(pitched >= 10, `enough of them were pitched: ${pitched}`)
  await stage.clean()
})

// js/icons.js: four outlines. js/motion.js:277-280: from the projected heading, 1.2 times as large when selected.
acceptance('VIEW-2', 'an icon for each kind, turned on the screen, larger when selected', { browser: true, samples: 16 }, async (check) => {
  const pack = testPack('kmsp'), width = 1280, height = 800
  const KINDS = [['jet', 'A3', 'A320'], ['light', 'A1', 'C172'], ['heli', 'A7', 'EC35'], ['vehicle', 'C2', undefined]] as const
  const crafts: Craft[] = KINDS.map(([kind, category, typeCode], i) => ({
    aircraftId: craftId(i), callsign: `KIND${i}`, category, ...(typeCode ? { typeCode } : {}), eastM: 3000 * i - 4500, northM: 6000, trackDeg: 40 + 80 * i,
    ...(kind === 'vehicle' ? { ground: true, heightM: 0, speedKt: 15 } : { heightM: 600, speedKt: 90 }),
  }))
  const stage = await openStage(check, { sources: [fleet(pack, () => crafts).source] }, { width, height }), { page } = stage
  await stage.advance(4000, { drawEvery: 60 })
  assert.equal(await page.locator('#f-veh').isChecked(), false, 'vehicles are off at the start')
  await stage.run((t, id) => t.lookAt(id, { headingDeg: 0, pitchDeg: -60, rangeM: 7000 }), crafts[3]!.aircraftId)
  await stage.advance(200)
  assert.equal(await stage.run((t, id) => t.aircraft(id)?.icon, crafts[3]!.aircraftId), undefined, 'and not drawn')
  if (!await page.locator('#f-veh').isVisible()) await press(page, '#rail .grp-h[data-open=filters]')
  await page.locator('#f-veh').setChecked(true, { timeout: 5000 })
  await page.keyboard.press('Escape')
  await stage.advance(500)

  await check.row('P-C04', async () => {
    for (const [i, [glyph]] of KINDS.entries()) {
      const id = crafts[i]!.aircraftId, sizes: number[] = []
      for (const headingDeg of [0, 215]) {
        await stage.look(id, { headingDeg, pitchDeg: -45, rangeM: 7000 })
        const { a, camera } = await stage.run((t, id) => ({ a: t.aircraft(id)!, camera: t.camera() }), id), own = noseOnScreen(eyeOf(camera), a, a.trackingHeightM, crafts[i]!.trackDeg, 0)
        assert.equal(a.icon?.glyph, glyph)
        assert.ok(!a.model, `a ${glyph} at 7 km is an icon`)
        // 5 degrees of nose-up show as up to 4 on the screen, seen from the side.
        assert.ok(between(a.icon!.noseDeg, own) <= (glyph === 'heli' || glyph === 'vehicle' ? 2 : 6), `the ${glyph} heading ${crafts[i]!.trackDeg} points ${a.icon!.noseDeg.toFixed(1)}, expected ${own.toFixed(1)}`)
        sizes.push(a.icon!.sizePx)
        check.sample()
      }
      // A click on the map selects, and moves nothing.
      const at = await stage.run((t, id) => t.aircraft(id)!.screen!, id)
      await page.mouse.click(at.x, at.y)
      await stage.advance(1000, { drawEvery: 10 })
      assert.equal(await page.locator('#panel').getAttribute('data-id', { timeout: 5000 }), id, `a click on the ${glyph} selects it`)
      const chosen = await stage.run((t, id) => t.aircraft(id)!, id)
      assert.ok(Math.abs(chosen.icon!.sizePx / sizes[1]! - 1.2) < 0.02, `the selected ${glyph} is 1.2 times as large: ${sizes[1]!.toFixed(1)} to ${chosen.icon!.sizePx.toFixed(1)} px`)
      assert.equal(chosen.icon!.colour.toLowerCase(), '#ffe04a', 'and yellow')
      check.sample()
      const other = await stage.run((t, id) => t.aircraft(id)!, crafts[(i + 1) % 4]!.aircraftId)
      assert.notEqual(other.icon?.colour.toLowerCase(), '#ffe04a', 'only the selected one')
      check.sample()
    }
  })
  await stage.clean()
})
