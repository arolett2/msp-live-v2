// A small repository with the real harness and tools and invented tests, to see what the tools say about them.
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { repositoryRoot, temporaryFolder } from '../../tests/harness/folders.ts'
import { runProgram, testEnvironment } from '../acceptance-run.ts'

export interface SmallTest { id: string; step?: number; command?: string; browser?: boolean }

export function smallRepository(
  tests: SmallTest[], files: Record<string, string>, { rows = '', pageRows = {} }: { rows?: string; pageRows?: Record<string, number> } = {},
): string {
  const root = temporaryFolder('repository')
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  for (const path of ['tools/dev', 'tools/verify.ts', 'tools/verify-rules.ts', 'tools/mutants.ts', 'tools/acceptance-run.ts', 'tools/clean-clone.ts',
    'tests/harness/acceptance.ts', 'tests/harness/no-network.ts', 'tsconfig.json', '.gitignore']) {
    cpSync(join(repositoryRoot, path), join(root, path), { recursive: true })
  }
  symlinkSync(join(repositoryRoot, 'node_modules'), join(root, 'node_modules'))
  write('package.json', '{ "type": "module" }')
  const all = [...tests, { id: 'PAR-2P', step: 8, command: 'verify:private', browser: true }]
    .map(({ id, step = 0, command = 'verify', browser = false }) => ({ id, step, command, browser }))
  write('SPEC.md', `## 12. Acceptance tests\n${all.map(({ id }) => `| ${id} | what | when |\n`).join('')}\n## 13. More\n| OLD-1 | not a test |\n`)
  write('spec/PARITY.md', rows || '| P-A01 | what | where | AAA-1 | |\n')
  write('tests/registry.ts', `export type Command = 'verify' | 'verify:private' | 'verify:perf' | 'verify:install'
export const LAST_STEP = 9
export interface TestEntry { id: string; step: number; command: Command; browser: boolean }
export const TESTS: TestEntry[] = ${JSON.stringify(all)}
export const PAGE_ROWS: Record<string, number> = ${JSON.stringify(pageRows)}
export const LATE_ROWS: Record<string, number> = {}
export const NO_MUTANT: string[] = []
`)
  // Something for the unit test run to find.
  write('tools/test/one.test.ts', `import { test } from 'node:test'\ntest('one', () => {})\n`)
  for (const [path, text] of Object.entries(files)) {
    write(path, path.startsWith('tests/') && path.endsWith('.test.ts') ? `import assert from 'node:assert/strict'\nimport { acceptance } from '../harness/acceptance.ts'\n${text}\n` : text)
  }
  return root
}

export const runTool = (root: string, ...args: string[]): Promise<{ code: number | null; output: string }> =>
  runProgram(process.execPath, args, { cwd: root, env: testEnvironment(root, {}) })
