// What the scene draws besides aircraft: the airport's surface, its signs and lines, the rings, the glow and the sky.
// Places are held against the pack itself. What shows when is the table in docs/ARCHITECTURE-viewer.md section 6, whose
// numbers are the old app's (js/airport.js:11-71, js/runways.js:87-114, js/labels.js:11-17, js/scene.js:42-117).
import assert from 'node:assert/strict'
import type { Placed, SceneReport } from '@msp-live/viewer'
import { acceptance, testPack } from '../harness/index.ts'
import { DEG, runwayOf } from '../fixtures/flying.ts'
import { between, canvasOf, fleet, flat, inside, openStage, pictureOf, press, toLine } from '../fixtures/stage.ts'
import type { Flat, Picture, Stage } from '../fixtures/stage.ts'

const PACK = testPack('kmsp'), { runways, taxiways, terminals, gates } = PACK.geometry, NM = 1852
const FILLED = ['runway', 'runway-marking', 'taxiway', 'terminal'] as const
const empty = { sources: [fleet(PACK, () => []).source], settings: { map: 'usgs' } } // the map on which the airport is drawn
/** Straight down on the middle of the field. */
const above = (stage: Stage, heightM: number) => stage.place({ ...PACK.center, heightM, headingDeg: 0, pitchDeg: -90, rollDeg: 0 })
const placed = (stage: Stage, kind: string): Promise<Placed[]> => stage.run((t, kind) => t.placed(kind), kind)
const shape = (one: Placed): Flat[] => one.at.map((p) => flat(PACK, p))
const middleOf = (points: Flat[]): Flat => ({ x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length })
const apart = (a: Flat, b: Flat) => Math.hypot(a.x - b.x, a.y - b.y)
const report = (stage: Stage): Promise<SceneReport> => stage.run((t) => t.scene())
const shown = (list: Placed[]) => list.filter((one) => one.shown)
const all = (list: Placed[], is: boolean, what: string) => {
  assert.ok(list.length > 0, `${what}: there are some`)
  assert.equal(shown(list).length, is ? list.length : 0, `${what}: ${is ? 'all shown' : 'none shown'}`)
}

acceptance('VIEW-16', 'close to the ground the airport is drawn from the pack, within 3 m', { browser: true, samples: 4 + 8 + 100 + 13 + 121 }, async (check) => {
  const stage = await openStage(check, empty, { width: 1000, height: 800 })
  assert.equal((await report(stage)).map.id, 'usgs')
  // Drawn with the camera under 3 km, and not over it.
  await above(stage, 3150)
  assert.equal((await report(stage)).map.drawnSurface, false)
  for (const kind of FILLED) assert.equal(shown(await placed(stage, kind)).length, 0, `no ${kind} from 3,150 m`)
  await above(stage, 2850)
  assert.equal((await report(stage)).map.drawnSurface, true)
  const [strips, marks, ways, houses] = await Promise.all(FILLED.map((kind) => placed(stage, kind))) as [Placed[], Placed[], Placed[], Placed[]]
  for (const [i, list] of [strips, marks, ways, houses].entries()) all(list, true, `${FILLED[i]} from 2,850 m`)

  // Runways: a strip from threshold to threshold at its true width.
  assert.deepEqual([...new Set(strips.map((one) => one.name))].sort(), runways.map((r) => r.ref).sort())
  for (const { ref, widthM } of runways) {
    const end = PACK.runwayEnds.find((e) => e.runway === ref)!, { where } = runwayOf(PACK, end.name), half = widthM / 2
    const points = strips.filter((one) => one.name === ref).flatMap((one) => one.at).map(([lon, lat]) => where({ lat, lon }))
    for (const [alongM, side] of [[0, -1], [0, 1], [end.lengthM, -1], [end.lengthM, 1]] as const)
      assert.ok(points.some((p) => Math.hypot(p.alongM - alongM, p.acrossM - side * half) <= 3), `${ref}: a corner ${side * half} m from the middle at ${alongM} m along`)
    for (const p of points) {
      assert.ok(p.alongM >= -3 && p.alongM <= end.lengthM + 3 && Math.abs(p.acrossM) <= half + 3, `${ref}: nothing outside it: ${p.alongM.toFixed(0)}, ${p.acrossM.toFixed(1)}`)
      assert.ok(Math.abs(p.acrossM) >= half - 3 || p.alongM <= 3 || p.alongM >= end.lengthM - 3, `${ref}: true width all along: ${p.acrossM.toFixed(1)} m at ${p.alongM.toFixed(0)}`)
    }
    check.sample()
  }
  assert.deepEqual([...new Set(marks.map((one) => one.name))].sort(), PACK.runwayEnds.map((e) => e.name).sort(), 'markings for each end')
  for (const { name, runway } of PACK.runwayEnds) {
    const half = runways.find((r) => r.ref === runway)!.widthM / 2
    for (const [lon, lat] of marks.filter((one) => one.name === name).flatMap((one) => one.at)) {
      const p = runwayOf(PACK, name).where({ lat, lon })
      assert.ok(p.alongM > -3 && p.alongM < 600 && Math.abs(p.acrossM) <= half + 1, `${name}: its markings lie on its own beginning: ${p.alongM.toFixed(0)}, ${p.acrossM.toFixed(1)}`)
    }
    check.sample()
  }

  // Taxiways: filled the same way to both sides of the pack's line. Judged in the middle of every straight piece over 60 m.
  const outlines = ways.map(shape)
  assert.deepEqual([...new Set(ways.map((one) => one.name).filter(Boolean))].filter((name) => taxiways.some((w) => w.ref === name)).sort(), [...new Set(taxiways.flatMap((w) => w.ref ?? []))].sort(), 'every named taxiway')
  let pieces = 0
  for (const way of taxiways) {
    const line = way.coords.map((p) => flat(PACK, p))
    // Two of the pack's lines turn right back on themselves. The very tip of such a hairpin is not judged.
    const tip = (i: number) => { const a = line[i - 1], b = line[i]!, c = line[i + 1]; return a !== undefined && c !== undefined && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0 }
    for (const [i, p] of line.entries()) if (!tip(i)) assert.ok(outlines.some((ring) => inside(p, ring) || toLine(p, ring, true) <= 3), `taxiway ${way.ref ?? '(no name)'}: filled along its whole line`)
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!, b = line[i]!, len = apart(a, b)
      if (len < 60) continue
      const m = middleOf([a, b]), nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len
      const off = outlines.filter((ring) => inside(m, ring)).map((ring) => {
        const reach = (side: number) => { let d = 0; while (d < 60 && inside({ x: m.x + nx * d * side, y: m.y + ny * d * side }, ring)) d += 0.25; return d }
        const left = reach(-1), right = reach(1)
        return { offM: Math.abs(left - right) / 2, wideM: left + right }
      })
      const best = off.sort((p, q) => p.offM - q.offM)[0]
      assert.ok(best && best.offM <= 3, `taxiway ${way.ref ?? '(no name)'}: its fill is ${best?.offM.toFixed(1)} m off its line`)
      assert.ok(best.wideM >= 7 && best.wideM <= 60, `taxiway ${way.ref ?? '(no name)'}: ${best.wideM.toFixed(0)} m wide`)
      pieces++
    }
  }
  assert.ok(pieces >= 100, `${pieces} straight pieces`)
  check.sample(pieces)

  // Terminals: the pack's outlines, and no others.
  assert.equal(houses.length, terminals.length)
  const left = [...houses]
  for (const { name, coords } of terminals) {
    const outline = coords.map((p) => flat(PACK, p)), at = left.findIndex((one) => one.name === name && outline.every((p) => toLine(p, shape(one), true) <= 3) && shape(one).every((p) => toLine(p, outline, true) <= 3))
    assert.ok(at >= 0, `${name}: drawn along its outline`)
    left.splice(at, 1)
    check.sample()
  }

  // Gates: a name at each, on the spot.
  const names = await placed(stage, 'gate')
  assert.equal(names.length, gates.length)
  for (const { ref, at } of gates) {
    const near = names.filter((one) => one.name === ref).map((one) => apart(middleOf(shape(one)), flat(PACK, at)))
    assert.ok(near.length > 0 && Math.min(...near) <= 3, `gate ${ref}: ${near.map((m) => m.toFixed(1)).join(', ')} m from its place`)
    check.sample()
  }
  await stage.clean()
})

// "Placed" is what the page says. This is what it paints: the surfaces are looked for in the picture itself.
acceptance('VIEW-16', 'the airport can be seen in the picture', { browser: true, samples: 60 }, async (check) => {
  const stage = await openStage(check, { ...empty, settings: { map: 'plain' } }, { width: 1200, height: 900 }), canvas = await canvasOf(stage.page)
  await above(stage, 2600)
  assert.equal((await report(stage)).map.drawnSurface, true, 'the plain map always shows it')
  const box = await stage.run((t) => t.freeArea())
  const strips = runways.map((r) => { const e = PACK.runwayEnds.find((one) => one.runway === r.ref)!; return { ...runwayOf(PACK, e.name), lengthM: e.lengthM, widthM: r.widthM } })
  const lines = [...runways, ...taxiways].map((w) => w.coords.map((p) => flat(PACK, p))), blocks = terminals.map((h) => h.coords.map((p) => flat(PACK, p)))
  const lonLat = (p: Flat): [number, number] => [PACK.center.lon + p.x / (111320 * Math.cos(PACK.center.lat * DEG)), PACK.center.lat + p.y / 111320]
  const clear = (p: Flat) => lines.every((line) => toLine(p, line) > 60) && blocks.every((ring) => !inside(p, ring) && toLine(p, ring, true) > 40)
  const pixels = (points: Flat[]) => stage.run((t, points) => points.map((p) => t.project(p)), points.map(lonLat)).then((all) => all.filter((p) => p !== undefined && p.x > box.x + 5 && p.y > box.y + 5 && p.x < box.x + box.width - 5 && p.y < box.y + box.height - 5))
  const colour = (picture: Picture, at: { x: number; y: number }[]) => [0, 1, 2].map((i) => at.map((p) => picture.at(p.x, p.y)[i]!).sort((a, b) => a - b)[Math.floor(at.length / 2)]!) as [number, number, number]

  const grass: Flat[] = [], tarmac: Flat[] = [], taxi: Flat[] = [], roof: Flat[] = []
  for (let x = -1800; x <= 1800; x += 90) for (let y = -1400; y <= 1400; y += 90) {
    if (clear({ x, y })) grass.push({ x, y })
  }
  for (let x = -1800; x <= 1800; x += 25) for (let y = -1400; y <= 1400; y += 25) if (blocks.some((ring) => inside({ x, y }, ring) && toLine({ x, y }, ring, true) > 10)) roof.push({ x, y })
  // Beside the middle line, away from its paint and from the markings at the ends.
  for (const strip of strips) for (let along = 700; along < strip.lengthM - 700; along += 60) { const { lat, lon } = strip.at({ alongM: along, acrossM: strip.widthM / 4 }); tarmac.push(flat(PACK, [lon, lat])) }
  for (const way of taxiways) { const line = way.coords.map((p) => flat(PACK, p)); for (let i = 1; i < line.length; i++) if (apart(line[i - 1]!, line[i]!) > 80) taxi.push(middleOf([line[i - 1]!, line[i]!])) }
  const [onGrass, onTarmac, onTaxi, onRoof] = await Promise.all([grass, tarmac, taxi, roof].map(pixels)) as [{ x: number; y: number }[], { x: number; y: number }[], { x: number; y: number }[], { x: number; y: number }[]]
  for (const [what, list] of [['grass', onGrass], ['runway', onTarmac], ['taxiway', onTaxi], ['terminal', onRoof]] as const) { assert.ok(list.length >= 10, `${list.length} places on ${what} in view`); check.sample(list.length) }
  const picture = await pictureOf(stage.page), ground = colour(picture, onGrass)
  for (const [what, list] of [['runway', onTarmac], ['taxiway', onTaxi], ['terminal', onRoof]] as const) {
    const own = colour(picture, list), off = Math.max(...own.map((v, i) => Math.abs(v - ground[i]!)))
    assert.ok(off >= 8, `a ${what} can be told from the ground: rgb ${own.join(' ')} on ${ground.join(' ')}`)
  }
  await stage.clean()
})

acceptance('VIEW-16', 'light, haze and grading, and shadows close up', { browser: true, samples: 6 }, async (check) => {
  const stage = await openStage(check, empty, { width: 640, height: 480 })
  await check.row('P-C03', async () => {
    // Always the same spring afternoon by day, whatever the hour.
    for (const [hour, heightM] of [[18, 2900], [18, 3100], [21, 1000], [16, 60_000]] as const) {
      await stage.run((t, at) => t.clock.setSky(at), Date.UTC(2026, 4, 15, hour))
      await above(stage, heightM)
      const { sunlight, shadows, haze, grading } = await report(stage)
      assert.ok(between(sunlight.azimuthDeg, 225) < 1 && Math.abs(sunlight.elevationDeg - 32) < 1, `light from 225 degrees, 32 high: ${JSON.stringify(sunlight)}`)
      assert.equal(sunlight.warm, false)
      assert.equal(shadows, heightM < 3000, `shadows from ${heightM} m`)
      assert.equal(haze, true, 'haze'); assert.equal(grading, true, 'grading')
      check.sample()
    }
    all(await placed(stage, 'haze'), true, 'haze')
    check.sample(2)
  })
  await stage.clean()
})

/** A camera this far from a place on the ground, looking at it. */
const from = (stage: Stage, [lon, lat]: readonly [number, number], rangeM: number, pitchDeg = -60) => stage.look({ lon, lat }, { headingDeg: 0, pitchDeg, rangeM })
/** Labels wait before they show or go. */
const wait = (stage: Stage) => stage.advance(4000, { drawEvery: 30 })
const eyeTo = async (stage: Stage, one: Placed): Promise<number> => {
  const camera = await stage.run((t) => t.camera()), p = middleOf(shape(one)), q = flat(PACK, [camera.lon, camera.lat])
  return Math.hypot(p.x - q.x, p.y - q.y, camera.heightM - one.heightM)
}

acceptance('VIEW-16', 'taxi lines and signs, near and far', { browser: true, samples: 363 + 60, timeoutMs: 200_000 }, async (check) => {
  const stage = await openStage(check, empty, { width: 1280, height: 900 }), { page } = stage
  await check.row('P-C15', async () => {
    await above(stage, 1000) // the farthest line is then 2.6 km away
    const lines = await placed(stage, 'taxi-line'), left = lines.map((one) => ({ name: one.name, line: shape(one) }))
    assert.equal(lines.length, taxiways.length, 'a line for every taxiway')
    for (const { ref, coords } of taxiways) {
      const line = coords.map((p) => flat(PACK, p)), at = left.findIndex((one) => (ref === undefined || one.name === ref) && line.every((p) => toLine(p, one.line) <= 3) && one.line.every((p) => toLine(p, line) <= 3))
      assert.ok(at >= 0, `taxiway ${ref ?? '(no name)'}: a line along it`)
      left.splice(at, 1)
      check.sample()
    }
    all(lines, true, 'taxi lines from 1,000 m')
    await above(stage, 3400)
    all(await placed(stage, 'taxi-line'), false, 'taxi lines from 3,400 m')

    // One sign for each named taxiway with a piece over 60 m from end to end: at the middle point of the longest.
    const longest = new Map<string, { lengthM: number; at: Flat }>()
    for (const { ref, coords } of taxiways) if (ref !== undefined) {
      const line = coords.map((p) => flat(PACK, p)), lengthM = apart(line[0]!, line.at(-1)!)
      if (lengthM > (longest.get(ref)?.lengthM ?? 60)) longest.set(ref, { lengthM, at: line[Math.floor(line.length / 2)]! })
    }
    const signs = await placed(stage, 'sign-taxiway')
    assert.deepEqual(signs.map((one) => one.name).sort(), [...longest.keys()].sort(), 'taxiway signs')
    for (const one of signs) { const off = apart(middleOf(shape(one)), longest.get(one.name)!.at); assert.ok(off <= 3, `sign ${one.name}: ${off.toFixed(1)} m from its place`); check.sample() }
    const ends = await placed(stage, 'sign-runway')
    assert.deepEqual(ends.map((one) => one.name).sort(), PACK.runwayEnds.map((e) => e.name).sort(), 'runway signs')
    for (const one of ends) { const off = apart(middleOf(shape(one)), flat(PACK, PACK.runwayEnds.find((e) => e.name === one.name)!.threshold)); assert.ok(off <= 3, `sign ${one.name}: ${off.toFixed(1)} m from its threshold`); check.sample() }

    // Shown only within reach, and there some always are. Which of them give way to others is VIEW-6's matter.
    const middle = [PACK.center.lon, PACK.center.lat] as const, gate = gates[Math.floor(gates.length / 2)]!.at
    for (const [kind, reachM, target] of [['gate', 900, gate], ['sign-taxiway', 1800, gate], ['sign-runway', 25_000, middle]] as const) {
      for (const rangeM of [0.5 * reachM, 0.9 * reachM]) {
        await from(stage, target, rangeM); await wait(stage)
        const seen = shown(await placed(stage, kind))
        assert.ok(seen.length >= 1, `${kind} from ${rangeM} m: some are shown`)
        for (const one of seen) { const farM = await eyeTo(stage, one); assert.ok(farM <= reachM * 1.01, `${kind} ${one.name} shown from ${farM.toFixed(0)} m, reach ${reachM}`) }
        // What is placed as shown is what the labels say.
        const texts = (await stage.run((t) => t.labels())).filter((label) => label.opacity > 0 && label.kind === (kind === 'gate' ? 'gate' : kind === 'sign-taxiway' ? 'taxiway' : 'runway')).map((label) => label.text)
        for (const one of seen) assert.ok(texts.includes(one.name), `${kind} ${one.name} reads so: ${texts.join(' ')}`)
      }
      // From straight above, so that none is nearer than the camera is high.
      await from(stage, target, reachM * 1.1, -90); await wait(stage)
      all(await placed(stage, kind), false, `${kind} from ${reachM * 1.1} m`)
      check.sample(3)
    }
  })

  // The switch takes lines and signs; the drawn surface stays. So does hiding the HUD.
  await from(stage, gates[0]!.at, 600); await wait(stage)
  const counts = async () => Promise.all(['taxi-line', 'gate', 'sign-taxiway', 'sign-runway', 'runway', 'taxiway'].map(async (kind) => shown(await placed(stage, kind)).length))
  const before = await counts()
  assert.ok(before[0]! > 0 && before[1]! > 0 && before[4]! > 0, `lines, gates and the surface at 600 m: ${before.join(', ')}`)
  const flip = async (on: boolean) => {
    if (!await page.locator('#lyTaxi').isVisible()) await press(page, '#rail .grp-h[data-open=layers]')
    await page.locator('#lyTaxi').setChecked(on, { timeout: 5000 })
    await page.keyboard.press('Escape')
    await wait(stage)
  }
  await flip(false)
  assert.deepEqual(await counts(), [0, 0, 0, 0, before[4], before[5]], 'switched off')
  await flip(true)
  assert.ok((await counts())[0]! === before[0] && (await counts())[1]! > 0, 'and on')
  await press(page, '#hideHud'); await wait(stage)
  assert.deepEqual(await counts(), [0, 0, 0, 0, before[4], before[5]], 'with the HUD hidden')
  check.sample(3)
  await stage.clean()
})

acceptance('VIEW-16', 'range rings and centrelines', { browser: true, samples: 4 + 8 + 5 }, async (check) => {
  const stage = await openStage(check, empty, { width: 1280, height: 900 }), { page } = stage
  // From the south, looking north over the field, so that the 5 nm label is in view.
  const south = (heightM: number) => stage.place({ lat: PACK.center.lat - 0.1, lon: PACK.center.lon, heightM, headingDeg: 0, pitchDeg: -38, rollDeg: 0 })
  await check.row('P-C16', async () => {
    await south(15_000)
    const rings = await placed(stage, 'ring')
    assert.deepEqual(rings.map((one) => one.name).sort(), ['10', '20', '40', '5'])
    for (const one of rings) {
      const radius = Number(one.name) * NM, points = shape(one)
      assert.ok(points.length >= 60, `${one.name} nm: round, ${points.length} points`)
      for (const p of points) assert.ok(Math.abs(Math.hypot(p.x, p.y) / radius - 1) < 0.008, `${one.name} nm: a point ${(Math.hypot(p.x, p.y) / NM).toFixed(3)} nm out`)
      assert.ok(new Set(points.map((p) => Math.floor((Math.atan2(p.x, p.y) / DEG + 360) % 360 / 30))).size === 12, `${one.name} nm: all the way round`)
      check.sample()
    }
    const lines = await placed(stage, 'centreline')
    assert.deepEqual([...new Set(lines.map((one) => one.name))].sort(), PACK.runwayEnds.map((e) => e.name).sort())
    for (const { name } of PACK.runwayEnds) {
      const points = lines.filter((one) => one.name === name).flatMap((one) => one.at).map(([lon, lat]) => runwayOf(PACK, name).where({ lat, lon })), along = points.map((p) => p.alongM)
      assert.ok(Math.abs(Math.max(...along)) <= 3, `${name}: from its threshold`)
      assert.ok(Math.abs(Math.min(...along) / (-10 * NM) - 1) < 0.008, `${name}: 10 nm out, where aircraft come in: ${(Math.min(...along) / NM).toFixed(2)} nm`)
      for (const p of points) assert.ok(Math.abs(p.acrossM) <= 3 + 0.008 * Math.abs(p.alongM), `${name}: straight out, ${p.acrossM.toFixed(0)} m aside at ${p.alongM.toFixed(0)}`)
      check.sample()
    }
    const ringLabels = async () => { await wait(stage); return (await stage.run((t) => t.labels())).filter((label) => label.kind === 'ring' && label.opacity > 0).length }
    all(rings, true, 'rings from 15 km'); all(lines, true, 'centrelines from 15 km')
    assert.ok(await ringLabels() > 0, 'their labels from 15 km')
    await south(13_000)
    all(await placed(stage, 'ring'), false, 'rings from 13 km')
    assert.ok(await ringLabels() > 0, 'labels from 13 km')
    await south(11_000)
    assert.equal(await ringLabels(), 0, 'no labels from 11 km')
    all(await placed(stage, 'centreline'), true, 'centrelines from 11 km')
    check.sample(3)
  })
  await south(15_000)
  await press(page, '#hideHud'); await stage.advance(500, { drawEvery: 10 })
  for (const kind of ['ring', 'centreline']) { all(await placed(stage, kind), false, `${kind}s with the HUD hidden`); check.sample() }
  await stage.clean()
})

acceptance('VIEW-16', 'a glow along the runways in use', { browser: true, samples: 6, timeoutMs: 150_000 }, async (check) => {
  const stage = await openStage(check, { simulate: 'rush' }, { width: 1000, height: 700 })
  await above(stage, 30_000)
  // Runways come into use as arrivals line up with them.
  for (let i = 0; i < 12 && !await stage.page.locator('#rwyUse').isVisible(); i++) await stage.advance(10_000, { drawEvery: 600 })
  await check.row('P-C17', async () => {
    assert.ok(await stage.page.locator('#rwyUse').isVisible(), 'the page names runways in use')
    await stage.advance(1000, { drawEvery: 60 })
    const inUse = /Landing (.+)/.exec(await stage.page.locator('#rwyUse').innerText({ timeout: 5000 }))![1]!.trim().split('/').sort()
    const glows = await placed(stage, 'glow')
    assert.deepEqual([...new Set(shown(glows).map((one) => one.name))].sort(), inUse, 'on the runways in use and no others')
    assert.ok(inUse.length < PACK.runwayEnds.length)
    for (const name of inUse) {
      const end = PACK.runwayEnds.find((e) => e.name === name)!, points = glows.filter((one) => one.name === name).flatMap((one) => one.at).map(([lon, lat]) => runwayOf(PACK, name).where({ lat, lon })), along = points.map((p) => p.alongM)
      assert.ok(Math.abs(Math.min(...along) / (-8 * NM) - 1) < 0.008, `${name}: begins 8 nm out: ${(Math.min(...along) / NM).toFixed(2)}`)
      assert.ok(Math.abs(Math.max(...along) - end.lengthM) <= 5, `${name}: ends at the far end: ${Math.max(...along).toFixed(0)} of ${end.lengthM} m`)
      for (const p of points) assert.ok(Math.abs(p.acrossM) <= 3 + 0.008 * Math.abs(p.alongM), `${name}: along the centreline, ${p.acrossM.toFixed(0)} m aside`)
      check.sample()
    }
    for (const [heightM, on] of [[470, true], [430, false], [30_000, true]] as const) {
      await above(stage, heightM)
      assert.equal(shown(await placed(stage, 'glow')).length > 0, on, `glow with the camera ${heightM} m up`)
      check.sample(2)
    }
  })
  await stage.clean()
})
