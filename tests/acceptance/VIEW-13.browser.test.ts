// Day, dusk and night. The sun's height is held against an independent formula and published almanac times
// (tests/fixtures/sun.ts), the lights against the airport pack and the rules of js/night.js:75-170 (commit d10f0ca).
import assert from 'node:assert/strict'
import type { AircraftId, Flight } from '@msp-live/model'
import type { SceneReport } from '@msp-live/viewer'
import { acceptance, testPack } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { START, runwayOf } from '../fixtures/flying.ts'
import type { Ground } from '../fixtures/flying.ts'
import { ALMANAC, nightAt, referenceSunHeight } from '../fixtures/sun.ts'
import { canvasOf, craftId, flat, fleet, lightness, openStage, pictureOf, press, toLine } from '../fixtures/stage.ts'
import type { Craft, Stage } from '../fixtures/stage.ts'

const PACK = testPack('kmsp')
const NOON = Date.UTC(2026, 0, 15, 18, 30), MIDNIGHT = Date.UTC(2026, 0, 15, 6), GROUPS = ['edge', 'centre', 'threshold', 'approach', 'running', 'taxiway'] as const
const sky = async (stage: Stage, at: number): Promise<SceneReport> => {
  await stage.run((t, at) => t.clock.setSky(at), at)
  await stage.advance(100)
  return stage.run((t) => t.scene())
}
async function lighting(stage: Stage, mode: 'auto' | 'day' | 'night'): Promise<SceneReport> {
  // It is in the Layers group, which is folded at first, and a pop-up in a window this narrow. Esc closes that, so that it is
  // not in the pictures.
  const button = stage.page.locator('#btnNight'), group = stage.page.locator('#blk-layers')
  if (!await group.isVisible()) { await press(stage.page, '#rail .grp-h[data-open=layers]'); await stage.advance(100) }
  for (let i = 0; i < 3 && await button.getAttribute('data-mode', { timeout: 5000 }) !== mode; i++) { await press(stage.page, '#btnNight'); await stage.advance(100) }
  assert.equal(await button.getAttribute('data-mode', { timeout: 5000 }), mode, `the button reaches ${mode}`)
  await stage.page.keyboard.press('Escape')
  assert.equal(await group.isVisible(), false, 'the pop-up is closed')
  await stage.advance(100)
  return stage.run((t) => t.scene())
}

// ---------------------------------------------------------------- the sun

async function sunTest(check: Check, airport: 'kmsp' | 'testfield'): Promise<void> {
  const pack = testPack(airport), { lat, lon } = pack.center
  const stage = await openStage(check, { settings: { airport } }, { width: 640, height: 480 })
  // Noon to noon at both solstices, an equinox and a day between, so that a wrong sign or time zone cannot hide.
  for (const day of [Date.UTC(2026, 2, 20), Date.UTC(2026, 5, 21), Date.UTC(2026, 9, 30), Date.UTC(2026, 11, 21)]) for (let hour = 0; hour < 24; hour += 2.5) {
    const at = day + hour * 3_600_000, expected = referenceSunHeight(at, lat, lon), scene = await sky(stage, at), said = `${airport}, ${new Date(at).toISOString()}`
    assert.ok(Math.abs(scene.sunElevationDeg - expected) <= 0.5, `${said}: sun at ${scene.sunElevationDeg.toFixed(2)}, expected ${expected.toFixed(2)}`)
    assert.ok(Math.abs(scene.night - nightAt(expected)) <= 0.13, `${said}: night ${scene.night.toFixed(2)}, expected ${nightAt(expected).toFixed(2)}`)
    assert.ok(Math.abs(scene.night - nightAt(scene.sunElevationDeg)) <= 0.01, `${said}: night ${scene.night.toFixed(3)} follows from its own sun`)
    check.sample()
  }
  if (airport === 'kmsp') for (const [what, iso, height] of ALMANAC) {
    const { sunElevationDeg } = await sky(stage, Date.parse(iso))
    assert.ok(Math.abs(sunElevationDeg - height) <= 0.5, `published ${what}, ${iso}: sun at ${sunElevationDeg.toFixed(2)}, expected ${height}`)
    check.sample()
  }
  await stage.clean()
}
acceptance('VIEW-13', 'the sun stands where the almanac says, at both airports', { browser: true, samples: 84 }, async (check) => {
  await sunTest(check, 'kmsp')
  await sunTest(check, 'testfield')
})

// ---------------------------------------------------------------- the button and the look of the night

acceptance('VIEW-13', 'automatic, forced day and forced night', { browser: true, samples: 10 }, async (check) => {
  const crafts: Craft[] = [{ aircraftId: craftId(1), callsign: 'DUSK1', typeCode: 'A320', category: 'A3', eastM: 6000, northM: 6000, heightM: 900, speedKt: 150, trackDeg: 90 }]
  const stage = await openStage(check, { sources: [fleet(PACK, () => crafts).source] }, { width: 800, height: 600 })
  await stage.advance(3000, { drawEvery: 60 })
  await check.row('P-C21', async () => {
    let scene = await sky(stage, NOON)
    assert.equal(scene.lighting, 'auto', 'automatic at the start')
    assert.equal(scene.night, 0)
    // Through dusk: 0 at the horizon, 1 at 6 degrees below, and nothing but up in between.
    let before = 0
    for (let minute = -10; minute <= 45; minute += 5) {
      const at = Date.parse('2026-12-11T22:32:00Z') + minute * 60_000, height = referenceSunHeight(at, PACK.center.lat, PACK.center.lon)
      scene = await sky(stage, at)
      assert.ok(Math.abs(scene.night - nightAt(height)) <= 0.08, `${minute} min after sunset: night ${scene.night.toFixed(2)}, expected ${nightAt(height).toFixed(2)}`)
      assert.ok(scene.night >= before, 'it only gets darker')
      before = scene.night
      check.sample()
    }
    assert.equal(scene.night, 1, 'and night is full')

    // Forced, against the sun.
    await sky(stage, NOON)
    await stage.look({ lon: PACK.center.lon, lat: PACK.center.lat }, { headingDeg: 0, pitchDeg: -90, rangeM: 9000 })
    const canvas = await canvasOf(stage.page)
    // The middle of the map, away from the panels: the same places by day and by night.
    const brightness = async () => {
      const picture = await pictureOf(stage.page)
      let sum = 0, n = 0
      for (let i = -12; i <= 12; i++) for (let k = -8; k <= 8; k++) { sum += lightness(picture.at(canvas.x + canvas.width / 2 + i * 10, canvas.y + canvas.height / 2 + k * 10)); n++ }
      return sum / n
    }
    const label = async () => {
      await stage.look(crafts[0]!.aircraftId, { headingDeg: 0, pitchDeg: -40, rangeM: 2500 })
      await stage.advance(1000, { drawEvery: 10 })
      const label = await stage.run((t, id) => t.aircraft(id)?.label, crafts[0]!.aircraftId)
      assert.ok(label, 'the aircraft has a label')
      return lightness([1, 3, 5].map((i) => parseInt(label.colour.slice(i, i + 2), 16)) as [number, number, number])
    }
    const day = await brightness(), dayLabel = await label()
    scene = await lighting(stage, 'night')
    assert.equal(scene.lighting, 'night')
    assert.equal(scene.night, 1, 'forced night at noon')
    assert.ok(scene.sunElevationDeg > 20, 'while the sun is said to be where it is')
    const nightLabel = await label()
    await stage.look({ lon: PACK.center.lon, lat: PACK.center.lat }, { headingDeg: 0, pitchDeg: -90, rangeM: 9000 })
    const night = await brightness()
    // 0.26 of the brightness, then contrast and gamma, under a dimmer light.
    assert.ok(day > 15, `the map can be seen by day: ${day.toFixed(0)}`)
    assert.ok(night > 0.5 && night / day < 0.5, `it is much darker by night, not black: ${day.toFixed(1)} to ${night.toFixed(1)}`)
    assert.ok(Math.abs(nightLabel / dayLabel - 0.82) < 0.03, `label text is 0.82 as light: ${dayLabel.toFixed(0)} to ${nightLabel.toFixed(0)}`)
    await sky(stage, MIDNIGHT)
    scene = await lighting(stage, 'day')
    assert.equal(scene.lighting, 'day')
    assert.equal(scene.night, 0, 'forced day at midnight')
    assert.ok(GROUPS.every((group) => scene.airportLights[group].lit === 0), 'with every light off')
    assert.ok(Math.abs(await label() - dayLabel) < 2, 'and the label as light as by day')
    scene = await lighting(stage, 'auto')
    assert.equal(scene.night, 1, 'and back to the sun')
  })
  await stage.clean()
})

// ---------------------------------------------------------------- lights on the airport

/** All lights of a kind, for each runway end, in metres from its threshold. */
async function lightsOf(stage: Stage, kind: string): Promise<Map<string, Ground[]>> {
  const out = new Map<string, Ground[]>()
  for (const { name, at } of await stage.run((t, kind) => t.placed(kind), kind)) out.set(name, [...(out.get(name) ?? []), ...at.map(([lon, lat]) => runwayOf(PACK, name).where({ lat, lon }))])
  return out
}

acceptance('VIEW-13', 'runway and taxiway lights: how many, where, and when', { browser: true, samples: 4 * 6 + 8 }, async (check) => {
  const stage = await openStage(check, {}, { width: 800, height: 600 })
  await stage.look({ lon: PACK.center.lon, lat: PACK.center.lat }, { headingDeg: 0, pitchDeg: -60, rangeM: 6000 })
  await check.row('P-C22', async () => {
    const dusk = Date.parse('2026-12-11T22:32:00Z')
    // Off by day and until the night has come to 0.05, which is with the sun 0.8 degrees down.
    for (const [at, lit] of [[NOON, false], [dusk - 8 * 60_000, false], [dusk + 12 * 60_000, true], [MIDNIGHT, true]] as const) {
      const { airportLights, night } = await sky(stage, at)
      for (const group of GROUPS) {
        const { count, lit: on } = airportLights[group]
        if (lit) assert.ok(count > 0 && on === count, `${group}, night ${night.toFixed(2)}: all are lit, ${on} of ${count}`)
        else assert.equal(on, 0, `${group}, night ${night.toFixed(2)}: none is lit`)
        check.sample()
      }
    }
    const { airportLights } = await sky(stage, MIDNIGHT)
    let edge = 0, centre = 0, threshold = 0, approach = 0
    const kinds = { edge: await lightsOf(stage, 'light-edge'), centre: await lightsOf(stage, 'light-centre'), threshold: await lightsOf(stage, 'light-threshold'), approach: await lightsOf(stage, 'light-approach') }
    for (const end of PACK.runwayEnds) {
      const half = end.lengthM / 2, wide = PACK.geometry.runways.find((r) => r.ref === end.runway)!.widthM / 2
      const at = (kind: keyof typeof kinds): Ground[] => { const list = kinds[kind].get(end.name); assert.ok(list?.length, `${end.name} has ${kind} lights`); return list }
      const every = (list: Ground[], step: number, first: number, what: string) => {
        for (const p of list) assert.ok(Math.abs((Math.abs(p.alongM) - first) / step - Math.round((Math.abs(p.alongM) - first) / step)) * step <= 2, `${end.name}: ${what} every ${step} m, one at ${p.alongM.toFixed(1)}`)
      }
      const sides = at('edge'), middle = at('centre'), bar = at('threshold'), lead = at('approach')
      for (const side of [-1, 1]) {
        const row = sides.filter((p) => Math.sign(p.acrossM) === side)
        assert.ok(Math.abs(row.length - (Math.floor(half / 60) + 1)) <= 1, `${end.name}: ${row.length} edge lights on one side of its half`)
        // The old app kept every runway 48 m wide. At its true width the lights stand at the edge.
        for (const p of row) assert.ok(Math.abs(p.acrossM) >= Math.min(wide, 24) - 1 && Math.abs(p.acrossM) <= Math.max(wide, 24) + 3, `${end.name}: an edge light ${p.acrossM.toFixed(1)} m from the middle`)
      }
      for (const p of [...sides, ...middle]) assert.ok(p.alongM > -3 && p.alongM < half + 3, `${end.name}: lights its own half, one at ${p.alongM.toFixed(0)}`)
      every(sides, 60, 0, 'edge lights')
      assert.ok(Math.abs(middle.length - (Math.floor((half - 8) / 15) + 1)) <= 1 && middle.every((p) => Math.abs(p.acrossM) < 1), `${end.name}: ${middle.length} centre lights in the middle`)
      every(middle, 15, 8, 'centre lights')
      const across = bar.map((p) => p.acrossM).sort((a, b) => a - b)
      assert.ok(bar.length >= 11 && bar.every((p) => Math.abs(p.alongM + 2) <= 3) && across[0]! <= -20 && across.at(-1)! >= 20, `${end.name}: a green bar across the threshold, ${bar.length} lights from ${across[0]!.toFixed(0)} to ${across.at(-1)!.toFixed(0)}`)
      assert.equal(lead.length, 29 * 5 + 11, `${end.name}: approach lights with one cross bar`)
      every(lead, 30, 0, 'approach lights')
      assert.ok(lead.every((p) => p.alongM < -55 && p.alongM > -905 && Math.abs(p.acrossM) < 16), `${end.name}: before the threshold, out to 900 m`)
      assert.ok(lead.filter((p) => Math.abs(p.acrossM) > 7).every((p) => Math.abs(p.alongM + 300) < 3), `${end.name}: the wide bar is 300 m out`)
      edge += sides.length; centre += middle.length; threshold += bar.length; approach += lead.length
      check.sample()
    }
    assert.deepEqual([airportLights.edge.count, airportLights.centre.count, airportLights.threshold.count, airportLights.approach.count], [edge, centre, threshold, approach], 'the counts are those of the lights placed')
    assert.equal(airportLights.running.count, PACK.runwayEnds.length, 'one running light for each end')

    // It runs in to the threshold twice a second.
    const run: Map<string, Ground[]>[] = []
    for (let i = 0; i < 20; i++) { await stage.advance(50, { frameMs: 50, drawEvery: 1000 }); run.push(await lightsOf(stage, 'light-running')) }
    for (const { name } of PACK.runwayEnds) {
      const along = run.map((one) => one.get(name)?.[0]?.alongM ?? NaN)
      assert.ok(along.every((a) => a >= -905 && a <= -325), `${name}: the running light stays between 900 and 330 m out: ${along.map((a) => a.toFixed(0)).join(' ')}`)
      assert.ok(Math.max(...along) - Math.min(...along) > 400, `${name}: and runs`)
      const back = along.slice(1).filter((a, i) => a < along[i]! - 1).length
      assert.ok(back >= 1 && back <= 3, `${name}: always inward, starting again twice a second: ${back} times`)
      for (let i = 10; i < 20; i++) assert.ok(Math.abs(along[i]! - along[i - 10]!) <= 31, `${name}: the same again after half a second`)
    }

    const lines = PACK.geometry.taxiways.map((way) => way.coords.map((p) => flat(PACK, p)))
    const lengthM = lines.reduce((sum, line) => sum + line.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - line[i]!.x, p.y - line[i]!.y), 0), 0)
    const taxi = (await stage.run((t) => t.placed('light-taxiway'))).flatMap((one) => one.at.map((p) => flat(PACK, p)))
    assert.equal(airportLights.taxiway.count, taxi.length)
    // One every 30 m, and one more at the start of each line.
    assert.ok(taxi.length > lengthM / 30 - lines.length && taxi.length < (lengthM / 30 + lines.length) * 1.02, `${taxi.length} taxiway lights on ${(lengthM / 1000).toFixed(1)} km in ${lines.length} lines`)
    for (const p of taxi) { const off = Math.min(...lines.map((line) => toLine(p, line))); assert.ok(off <= 3, `a taxiway light ${off.toFixed(1)} m from every taxiway`) }
  })
  await stage.clean()
})

// ---------------------------------------------------------------- lights on aircraft


interface Lit { name: string; craft: Craft; rule: (flight: Flight) => boolean } // rule: does it show a landing light
const base = { typeCode: 'A320', category: 'A3' }
const LIT: Lit[] = [
  // Below 3,000 ft (914 m): sinking faster than 2 m/s (394 fpm), sinking slower, level.
  { name: 'sinking low', craft: { ...base, aircraftId: craftId(1), eastM: 9000, northM: 9000, heightM: 700, speedKt: 140, trackDeg: 45, climbFpm: -600 }, rule: () => true },
  { name: 'level low', craft: { ...base, aircraftId: craftId(2), eastM: -9000, northM: 12_000, heightM: 700, speedKt: 140, trackDeg: 320 }, rule: (f) => f.role.value === 'arriving' || f.role.value === 'departing' },
  { name: 'sinking high', craft: { ...base, aircraftId: craftId(3), eastM: 12_000, northM: -9000, heightM: 1500, speedKt: 160, trackDeg: 130, climbFpm: -500 }, rule: () => false },
  // On the ground: above and below 40 kt.
  { name: 'fast on the ground', craft: { ...base, aircraftId: craftId(4), eastM: -900, northM: 200, heightM: 0, ground: true, speedKt: 55, trackDeg: 300 }, rule: () => true },
  { name: 'slow on the ground', craft: { ...base, aircraftId: craftId(5), eastM: 900, northM: -400, heightM: 0, ground: true, speedKt: 25, trackDeg: 120 }, rule: () => false },
  { name: 'helicopter', craft: { typeCode: 'EC35', category: 'A7', aircraftId: craftId(6), eastM: -5000, northM: -5000, heightM: 500, speedKt: 80, trackDeg: 200, climbFpm: -500 }, rule: () => true },
  // Last, for the parts below take the others by their place.
  { name: 'sinking a little', craft: { ...base, typeCode: 'C172', category: 'A1', aircraftId: craftId(8), eastM: -15_000, northM: -6000, heightM: 700, speedKt: 100, trackDeg: 200, climbFpm: -200 }, rule: (f) => { assert.ok(!['arriving', 'departing'].includes(f.role.value), `it passes: ${f.role.value}`); return false } },
]
/** What is lit every 10 ms, and for how long. */
const flashes = (stage: Stage, id: AircraftId, ms: number) => stage.run(async (t, [id, ms]) => {
  const frames: { at: number; lights: string[]; model: boolean }[] = [], from = t.clock.now
  const stop = t.frames.each((s) => { const a = s.aircraft[0]; if (a) frames.push({ at: s.now - from, lights: a.lights, model: a.model !== undefined }) }, [id])
  await t.clock.advance(ms, { frameMs: 10, drawEvery: 1000 })
  stop()
  return frames
}, [id, ms] as const)
type Flash = Awaited<ReturnType<typeof flashes>>
const spells = (frames: Flash, light: string): { from: number; ms: number }[] => {
  const out: { from: number; ms: number }[] = []
  frames.forEach((f, i) => { if (f.lights.includes(light)) { if (i && frames[i - 1]!.lights.includes(light)) out.at(-1)!.ms += 10; else out.push({ from: f.at, ms: 10 }) } })
  return out.filter((s) => s.from > frames[0]!.at && s.from + s.ms < frames.at(-1)!.at) // whole ones only
}
const about = (value: number, expected: number, by: number, what: string) => assert.ok(Math.abs(value - expected) <= by, `${what}: ${value}, expected ${expected}`)

acceptance('VIEW-13', 'aircraft lights: which, when, and from where', { browser: true, samples: 6 * 3 + 4, timeoutMs: 180_000 }, async (check) => {
  const crafts = LIT.map(({ name, craft }) => ({ ...craft, callsign: name.toUpperCase().replaceAll(' ', '').slice(0, 8) }))
  const vehicle: Craft = { aircraftId: craftId(9), category: 'C2', eastM: 300, northM: 300, heightM: 0, ground: true, speedKt: 45, trackDeg: 10 }
  const stage = await openStage(check, { sources: [fleet(PACK, () => [...crafts, vehicle]).source], startMs: START }, { width: 640, height: 480 }), { page } = stage
  await stage.advance(6000, { drawEvery: 60 })
  if (!await page.locator('#f-veh').isVisible()) await press(page, '#rail .grp-h[data-open=filters]')
  await page.locator('#f-veh').setChecked(true, { timeout: 5000 })
  await page.keyboard.press('Escape')
  // Through a long lens from 600 m: near enough to be a model, and it does not fly past the camera in 3 s.
  const at = async (id: AircraftId, side: number, rangeM = 600, pitchDeg = -8) => { await stage.run((t) => t.setCamera({ fovDeg: 15 })); await stage.look(id, { headingDeg: side, pitchDeg, rangeM }) }

  await check.row('P-C23', async () => {
    await sky(stage, NOON)
    for (const { name, craft } of LIT.slice(0, 4)) {
      await at(craft.aircraftId, craft.trackDeg + 180)
      const frames = await flashes(stage, craft.aircraftId, 1500)
      assert.ok(frames.length > 100 && frames.every((f) => f.lights.length === 0), `${name}: no lights by day`)
      check.sample()
    }
    await sky(stage, MIDNIGHT)
    const { flights } = await (await fetch(new URL('/api/v1/flights', stage.server.url), { signal: AbortSignal.timeout(10_000) })).json() as { flights: Flight[] }
    for (const { name, craft, rule } of LIT) {
      const id = craft.aircraftId, flight = flights.find((f) => f.aircraftId === id)
      assert.ok(flight, `${name} is known`)
      const landing = rule(flight)
      // Looking back along its nose, from the side, and from behind.
      for (const [from, turn, ahead] of [['ahead', 180, true], ['the side', 90, false], ['behind', 0, false]] as const) {
        await at(id, craft.trackDeg + turn)
        const frames = await flashes(stage, id, 3000), said = `${name}, from ${from}`
        assert.ok(frames.length > 250 && frames.every((f) => f.model), `${said}: drawn as a model`)
        for (const steady of ['left', 'right', 'tail']) assert.ok(frames.every((f) => f.lights.includes(steady)), `${said}: its ${steady} light is always on`)
        const lit = landing && ahead
        assert.ok(frames.every((f) => f.lights.includes('landing') === lit), `${said}: ${lit ? 'a' : 'no'} landing light (${flight.role.value}, ${craft.climbFpm ?? 0} fpm, ${craft.speedKt} kt)`)

        const beacon = spells(frames, 'beacon')
        assert.ok(beacon.length >= 2, `${said}: the beacon flashes`)
        for (const flash of beacon) about(flash.ms, 110, 10, `${said}: beacon, ms lit`)
        for (const [i, flash] of beacon.slice(1).entries()) about(flash.from - beacon[i]!.from, 1000, 10, `${said}: beacon, ms from flash to flash`)
        const strobe = spells(frames, 'strobe')
        if (craft.ground) assert.ok(frames.every((f) => !f.lights.includes('strobe')), `${said}: no strobes on the ground`)
        else {
          assert.ok(strobe.length >= 3, `${said}: strobes in the air`)
          for (const flash of strobe) about(flash.ms, 60, 10, `${said}: strobe, ms lit`)
          for (const [i, flash] of strobe.slice(1).entries()) { const gap = flash.from - strobe[i]!.from; assert.ok(Math.abs(gap - 140) <= 10 || Math.abs(gap - 1160) <= 10, `${said}: two flashes 140 ms apart, every 1.3 s: ${gap}`) }
        }
        check.sample()
      }
    }
    // Far away it is an icon, and has a slow beacon only.
    for (const { name, craft } of [LIT[0]!, LIT[3]!]) {
      await at(craft.aircraftId, craft.trackDeg + 180, 6000, -30)
      const frames = await flashes(stage, craft.aircraftId, 6500)
      assert.ok(frames.every((f) => !f.model), `${name} is an icon at 6 km`)
      assert.ok(frames.every((f) => f.lights.every((light) => light === 'beacon')), `${name}: no other light on an icon`)
      const beacon = spells(frames, 'beacon')
      assert.ok(beacon.length >= 2, `${name}: a slow beacon`)
      // The old one also gave its short flash within the dark half, which nobody can see at that size: long ones are counted.
      const slow = beacon.filter((flash) => flash.ms > 300)
      for (const flash of slow) about(flash.ms, 900, 120, `${name}: slow beacon, ms lit`)
      for (const [i, flash] of slow.slice(1).entries()) about(flash.from - slow[i]!.from, 2000, 20, `${name}: slow beacon, ms from flash to flash`)
      check.sample()
    }
    await at(vehicle.aircraftId, 0)
    assert.ok((await flashes(stage, vehicle.aircraftId, 2000)).every((f) => f.lights.length === 0), 'a vehicle has none')
  })
  await stage.clean()
})

// The old app only stopped its page transitions for this setting (css, prefers-reduced-motion). The lights tell what is
// there, so the steady ones must not go out with it. What the flashing ones should do is not written down: not judged.
acceptance('VIEW-13', 'with reduced motion the lights are still on at night and off by day', { browser: true, samples: 14 }, async (check) => {
  const crafts = [{ ...LIT[0]!.craft, callsign: 'CALM1' }]
  const stage = await openStage(check, { sources: [fleet(PACK, () => crafts).source] }, { width: 640, height: 480, reducedMotion: true })
  await stage.advance(3000, { drawEvery: 60 })
  assert.equal(await stage.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true, 'the setting is on')
  await stage.look(crafts[0]!.aircraftId, { headingDeg: 200, pitchDeg: -10, rangeM: 150 })
  for (const [at, night] of [[NOON, false], [MIDNIGHT, true]] as const) {
    const { airportLights, sunElevationDeg } = await sky(stage, at), height = referenceSunHeight(at, PACK.center.lat, PACK.center.lon)
    assert.ok(Math.abs(sunElevationDeg - height) <= 0.5, `sun at ${sunElevationDeg.toFixed(1)}, expected ${height.toFixed(1)}`)
    for (const group of GROUPS) { assert.equal(airportLights[group].lit, night ? airportLights[group].count : 0, `${group}`); check.sample() }
    const { lights } = await stage.run((t, id) => t.aircraft(id)!, crafts[0]!.aircraftId)
    for (const steady of ['left', 'right', 'tail'] as const) assert.equal(lights.includes(steady), night, `${steady} light`)
    check.sample()
  }
  await stage.clean()
})
