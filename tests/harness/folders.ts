import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repositoryRoot: string = fileURLToPath(new URL('../../', import.meta.url))

// A new empty folder under test-results/tmp/, removed after the test file ends. It is inside the repository so that a
// plugin copied there can still import '@msp-live/source-kit'.
export const temporaryFolder = (name: string): string => {
  const parent = join(repositoryRoot, 'test-results', 'tmp')
  mkdirSync(parent, { recursive: true })
  const folder = mkdtempSync(join(parent, `${name}-`))
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }))
  return folder
}
// The viewer's own pages, built once for each test process.
let pages: Promise<string> | undefined
export const builtPages = (): Promise<string> => pages ??= (async () => {
  const { buildViewer } = await import('@msp-live/viewer/build'), folder = temporaryFolder('pages') // most tests need no bundler
  await buildViewer(folder)
  return folder
})()
