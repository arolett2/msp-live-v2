// Belongs to `npm run verify:perf`: a visible window with a real graphics card, on an idle machine. Only the lead runs it.
// The commonest type of a rush gets a model at the limit of 100,000 triangles. Twelve may be drawn from it; the frame rate
// may fall by 2 at most.
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import type { Flight } from '@msp-live/model'
import { acceptance } from '../harness/index.ts'
import type { Check } from '../harness/index.ts'
import { launchBrowser, openPage, startServer } from '../harness/browser.ts'
import type { TestSurface } from '@msp-live/viewer'
import { makeGlb, triangleCount } from '../fixtures/made-glb.ts'
import { putModel } from '../fixtures/models.ts'

declare const window: { viewerTest: TestSurface }
interface Measured { fps: number; full: number; heavyDrawn: number; types: Map<string, number> }

/** The same rush, the same view, for 20 s of real time. */
async function measure(check: Check, heavyType?: string): Promise<Measured> {
  const server = await startServer({ simulate: 'rush', seed: 7 })
  check.after(server.close)
  if (heavyType) {
    const glb = makeGlb({ lengthM: 39.5, spanM: 35.8, triangles: 98_000 }), triangles = triangleCount(glb)
    assert.ok(triangles > 95_000 && triangles <= 100_000, `${triangles} triangles`)
    putModel(server.root, 'visuals', glb, { id: 'heavy', draws: [{ type: heavyType, fit: 'exact' }], licence: 'MIT' })
  }
  const browser = await launchBrowser()
  check.after(() => browser.close())
  const { page, consoleErrors } = await openPage(browser, server.url, { width: 1440, height: 900 })
  await page.waitForFunction(() => window.viewerTest !== undefined, undefined, { timeout: 30_000 })
  await page.evaluate(() => window.viewerTest.ready)
  if (await page.locator('#help').isVisible()) await page.locator('#helpOk').click({ timeout: 5000 })
  const { flights } = await (await fetch(new URL('/api/v1/flights', server.url))).json() as { flights: Flight[] }, types = new Map<string, number>()
  for (const { typeCode, kind } of flights) if (typeCode && kind === 'jet') types.set(typeCode.value, (types.get(typeCode.value) ?? 0) + 1)
  // Over the terminals, where most of the rush stands and taxis, all near enough to be models.
  await page.evaluate(() => { window.viewerTest.lookAt({ lon: -93.2065, lat: 44.883 }, { headingDeg: 30, pitchDeg: -52, rangeM: 900 }) })
  await pause(5000)
  await page.evaluate(() => window.viewerTest.settled())
  await pause(5000)
  const fps: number[] = []
  let full = 0, heavyDrawn = 0
  for (let i = 0; i < 20; i++) {
    await pause(1000)
    const now = await page.evaluate(() => { const t = window.viewerTest, c = t.counters(); return { fps: c.fps, full: c.modelsInFull, heavy: t.drawn().filter((id) => t.aircraft(id)?.model?.id === 'heavy').length } })
    fps.push(now.fps); full = Math.max(full, now.full); heavyDrawn = Math.max(heavyDrawn, now.heavy)
  }
  assert.deepEqual(consoleErrors, [])
  await browser.close(); await server.close()
  return { fps: fps.reduce((a, b) => a + b, 0) / fps.length, full, heavyDrawn, types }
}

acceptance('MDL-4', 'a rush with a 100,000-triangle model for its commonest type', { browser: true, samples: 40, timeoutMs: 300_000 }, async (check) => {
  const light = await measure(check), [commonest, count] = [...light.types].sort((a, b) => b[1] - a[1])[0]!
  check.sample(20)
  assert.ok(count > 12, `${count} aircraft are ${commonest}: more than may be drawn in full`)
  const heavy = await measure(check, commonest)
  check.sample(20)
  assert.equal(light.full, 0, 'the bundled models are all light')
  assert.ok(heavy.full >= 1 && heavy.heavyDrawn >= 1, 'the heavy model is in use')
  assert.ok(heavy.full <= 12, `${heavy.full} drawn in full, at most 12`)
  assert.ok(heavy.heavyDrawn <= 12, `${heavy.heavyDrawn} drawn with the heavy model, which has no simple version, at most 12`)
  assert.ok(light.fps > 5, `the page draws: ${light.fps.toFixed(1)} a second`)
  assert.ok(heavy.fps >= light.fps - 2, `${heavy.fps.toFixed(1)} frames a second with it, ${light.fps.toFixed(1)} without: at most 2 fewer`)
})
