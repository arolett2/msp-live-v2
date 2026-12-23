import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { notBuilt } from '@msp-live/model'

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
// The viewer's own pages, built once for each test process. From step 5.
export const builtPages = (): Promise<string> => notBuilt('builtPages')
