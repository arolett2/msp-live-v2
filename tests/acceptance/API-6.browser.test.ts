// API-6, the page as a browser loads it: "First load at most 3.5 MB, repeat load at most 0.1 MB, without imagery"
// (SPEC.md section 8). Scripts, Cesium's workers and pictures, the models that are drawn, and every reply count; map
// tiles do not. The stream does not either: it is traffic, and goes on for as long as the page is open.
import assert from 'node:assert/strict'
import { acceptance } from '../harness/index.ts'
import { launchBrowser, openPage, startServer } from '../harness/browser.ts'
import { loadPage } from '../fixtures/page-load.ts'

acceptance('API-6', 'everything the browser asks for in a first and a repeat load', { browser: true, step: 5, samples: 2, timeoutMs: 180_000 }, async (check) => {
  const server = await startServer({ simulate: 'rush' })
  check.after(server.close)
  const browser = await launchBrowser()
  check.after(() => browser.close())
  const { page } = await openPage(browser, server.url), port = Number(new URL(server.url).port)
  // The harness answers tiles itself, and with that Chromium's own cache is off. So the browser says what is loaded, and
  // the sizes are measured beside it with a cache's rules.
  const asked = new Set<string>()
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.origin === new URL(server.url).origin && !url.pathname.endsWith('/stream')) asked.add(url.pathname + url.search)
  })
  await page.reload()
  await page.waitForFunction(() => 'viewerTest' in window, undefined, { timeout: 60_000 })
  let known = -1
  while (known !== asked.size) { known = asked.size; await page.waitForTimeout(5000) } // until 5 s bring nothing new
  const addresses = [...asked].filter((path) => path !== '/')
  assert.ok(addresses.some((path) => path.startsWith('/cesium/')) && addresses.some((path) => path.startsWith('/api/v1/')) && addresses.some((path) => path.endsWith('.js')), addresses.join(' '))
  const { first, again } = await loadPage(port, '/', addresses)
  assert.ok(first <= 3.5e6, `${first} bytes the first time: ${addresses.join(' ')}`); check.sample()
  assert.ok(again <= 0.1e6, `${again} bytes the second time`); check.sample()
})
