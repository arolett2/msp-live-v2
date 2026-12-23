// What the tests of aircraft models share: the two tools, run as a user runs them; the models page; and folders by content.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { Browser, Page } from 'playwright'
import type { AircraftModel, VisualsReply } from '@msp-live/model'
import { repositoryRoot } from '../harness/index.ts'
import { openPage } from '../harness/browser.ts'
import type { TestPage, TestServer } from '../harness/browser.ts'
import type { Stage } from './stage.ts'

export interface Ran { code: number; said: string }
export function tool(file: 'model-add' | 'model-check', args: string[], root: string): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(repositoryRoot, `tools/${file}.ts`), ...args, '--root', root], { cwd: repositoryRoot, timeout: 60_000 }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, said: `${stdout}\n${stderr}` }))
      .stdin?.end() // a tool that asks a question gets no answer, and must not wait for one
  })
}
/** Words for a person: no stack, no code, nothing left out. */
export function plain(said: string, what: string): void {
  assert.ok(said.trim().length > 0, `${what}: something is said`)
  assert.doesNotMatch(said, /\n\s+at |node:internal|\bundefined\b|\bNaN\b|\[object |TypeError|RangeError/, `${what}: in plain words`)
}

export const visualsOf = async (server: TestServer): Promise<VisualsReply> => {
  const reply = await fetch(new URL('/api/v1/visuals', server.url), { signal: AbortSignal.timeout(10_000) })
  assert.equal(reply.status, 200)
  return await reply.json() as VisualsReply
}
/** The bundled model with this use, from the folders in the repository. */
export function bundledFor(type: string): AircraftModel {
  const dir = join(repositoryRoot, 'visuals/aircraft')
  const found = readdirSync(dir).filter((id) => existsSync(join(dir, id, 'model.json'))).map((id) => JSON.parse(readFileSync(join(dir, id, 'model.json'), 'utf8')) as AircraftModel).filter((model) => model.draws.some((use) => use.type === type))
  assert.equal(found.length, 1, `one bundled model draws ${type}`)
  return found[0]!
}
export function putModel(root: string, folder: 'visuals' | 'plugins/visuals', glb: Buffer, model: Partial<AircraftModel> & { id: string }): string {
  const dir = join(root, folder, 'aircraft', model.id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'model.glb'), glb)
  writeFileSync(join(dir, 'model.json'), JSON.stringify({ modelVersion: 1, kind: 'aircraft', name: `Test ${model.id}`, file: 'model.glb', credit: 'Made by a test', ...model }))
  return dir
}
/** Every file under a folder, by its content. */
export function filesIn(dir: string, under = ''): Record<string, string> {
  if (!existsSync(join(dir, under))) return {}
  return Object.assign({}, ...readdirSync(join(dir, under), { withFileTypes: true }).map((entry) => {
    const path = join(under, entry.name)
    return entry.isDirectory() ? filesIn(dir, path) : entry.isFile() ? { [path]: createHash('sha256').update(readFileSync(join(dir, path))).digest('hex') } : {}
  })) as Record<string, string>
}

/** The server looks at the folders every second, and the page asks again when it says so: up to 30 s of the held clock. */
export async function until(stage: Stage, what: string, is: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 30; i++) {
    if (await is()) return
    await stage.advance(1000, { drawEvery: 30 })
    await stage.settled()
    await pause(100) // reading files is real work, which the held clock does not wait for
  }
  assert.fail(`${what}: not within 30 s`)
}

export interface ModelsPage { page: Page; opened: TestPage; choose(id: string): Promise<void>; advance(ms: number): Promise<void>; data(selector: string): Promise<Record<string, string>> }
export async function openModels(server: TestServer, browser: Browser): Promise<ModelsPage> {
  const opened = await openPage(browser, server.url, { width: 1000, height: 700, path: '/models.html' }), { page } = opened
  const act = async <T>(work: Promise<T>, what: string): Promise<T> => { try { return await work } catch (error) { assert.fail(`models page, ${what}: ${String(error).split('\n')[0]}`) } }
  await act(page.waitForFunction(() => window.viewerTest !== undefined, undefined, { timeout: 30_000 }), 'opens')
  await act(page.evaluate(() => Promise.race([window.viewerTest!.ready, new Promise((_, no) => setTimeout(() => no(new Error('not ready in 40 s')), 40_000))]).then(() => undefined)), 'gets ready')
  const advance = (ms: number) => act(page.evaluate((ms) => window.viewerTest!.clock.advance(ms, { drawEvery: 30 }), ms), 'draws')
  return {
    page, opened, advance,
    async choose(id) {
      const button = page.locator(`#models button[data-model="${id}"]`)
      await act(button.click({ timeout: 10_000 }), `choosing ${id}`)
      for (let i = 0; i < 100 && await button.getAttribute('data-state', { timeout: 5000 }) === 'loading'; i++) { await advance(100); await pause(50) }
      await advance(100)
    },
    data: (selector) => act(page.locator(selector).evaluate((el) => ({ ...(el as HTMLElement).dataset }) as Record<string, string>, undefined, { timeout: 5000 }), selector),
  }
}
