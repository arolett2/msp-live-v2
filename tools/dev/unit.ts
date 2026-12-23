// Runs every unit test: packages/*/test, sources/*/test and tools/test. Acceptance tests are run by tools/verify.ts.
import { globSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const files = globSync(['packages/*/test/**/*.test.ts', 'sources/*/test/**/*.test.ts', 'tools/test/**/*.test.ts'])
if (files.length === 0) console.log('no unit tests yet')
else process.exitCode = spawnSync(process.execPath, ['--test', '--test-reporter=dot', ...files], { stdio: 'inherit' }).status ?? 1
