import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { temporaryFolder } from '../../tests/harness/folders.ts'
import { runProgram, testEnvironment } from '../acceptance-run.ts'
import { makeCleanClone, newUser, readPlan } from '../clean-clone.ts'
import { smallRepository } from './small-repository.ts'

const block = (text: string): string => `# App\n\n\`\`\`\nnpm run model:add\n\`\`\`\n\n\`\`\`sh\n${text}\n\`\`\`\n`
const GOOD = 'git clone https://code.example/me/app.git\n$ cd app\nnpm ci   # once\n# then\nnpm start -- --simulate rush'

test('the README is followed only when it has just the commands that are needed', () => {
  assert.deepEqual(readPlan(block(GOOD)), { clone: 'git clone https://code.example/me/app.git', folder: 'app' })
  assert.equal(readPlan(block(GOOD.replace('app.git', 'x.git other').replace('cd app', 'cd other'))).folder, 'other')
  assert.equal(readPlan(block(GOOD.replace('https://code.example/me/app.git', 'git@code.example:app.git'))).folder, 'app')
  for (const [readme, problem] of [
    ['# App', /no block of commands with "npm ci"[^]*git clone <address>/],
    [block(GOOD.replace('npm ci', 'npm install')), /no block/],
    [block(GOOD.replace('npm ci', 'npm ci\nnpx playwright install')), /not the ones[^]*npx playwright install/],
    [block(GOOD.replace('--simulate rush', '')), /not the ones/],
    [block(GOOD.replace('cd app', 'cd ..')), /not the ones/],
    [block(GOOD.replace('cd app', 'cd other')), /clone into "app" and then go into "other"/],
  ] as const) assert.throws(() => readPlan(readme), problem)
})

test('the commands run in the shell of a new user', () => {
  const env = newUser({ PATH: '/repo/node_modules/.bin:/usr/bin', HOME: '/h', OLD_APP: '/old', PORT: '1', NODE_OPTIONS: '--x', GIT_DIR: '/g', npm_config_registry: 'x' })
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(env.HOME, '/h')
  assert.equal(env.npm_config_ignore_scripts, 'true')
  for (const name of ['OLD_APP', 'PORT', 'NODE_OPTIONS', 'GIT_DIR', 'npm_config_registry', 'LANG']) assert.ok(!(name in env), name)
})

// Without any package, so that npm asks nobody.
function repository(files: Record<string, string>): string {
  const root = temporaryFolder('clean-clone')
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text)
  commitAll(root)
  return root
}
function commitAll(root: string): void {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root })
  git('init', '--quiet'); git('add', '-A')
  git('-c', 'user.name=Nobody', '-c', 'user.email=nobody@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'all')
}
const LOCK = JSON.stringify({ name: 'app', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'app', version: '1.0.0' } } })
const PACKAGE = JSON.stringify({ name: 'app', version: '1.0.0', scripts: { postinstall: 'echo ran > ran.txt' } })

test('it clones the last commit alone into the empty folder, and installs it without scripts', async () => {
  const root = repository({ 'README.md': block(GOOD), 'package.json': PACKAGE, 'package-lock.json': LOCK }), parent = temporaryFolder('parent')
  writeFileSync(join(root, 'private.txt'), 'not in the commit')
  const { folder, steps } = await makeCleanClone(root, parent)
  assert.equal(folder, join(parent, 'app'))
  assert.deepEqual(readdirSync(parent), ['app'])
  assert.deepEqual(readdirSync(folder).filter((name) => name !== 'node_modules').sort(), ['.git', 'README.md', 'package-lock.json', 'package.json'])
  assert.deepEqual(steps.map(({ command, code }) => [command, code]), [['git clone https://code.example/me/app.git', 0], ['npm ci', 0]])
  assert.ok(steps.every(({ ms }) => ms > 0))
})

test('a step that fails is told with its output', async () => {
  const root = repository({ 'README.md': block(GOOD), 'package.json': PACKAGE })
  await assert.rejects(makeCleanClone(root, temporaryFolder('parent')), /"npm ci" ended with 1:[^]*lock/)
})

test('verify:install makes the clone, gives it to the test and takes it away, or says why there is none', async () => {
  const install = async (readme: string, ...more: string[]): Promise<{ code: number | null; output: string; root: string }> => {
    const root = smallRepository([{ id: 'AAA-1' }, { id: 'CCC-1', command: 'verify:install', step: 1 }], {
      'README.md': readme,
      'package.json': '{ "name": "app", "version": "1.0.0", "type": "module" }',
      'package-lock.json': LOCK,
      'tests/acceptance/CCC-1.test.ts': `import { existsSync, readFileSync } from 'node:fs'
        acceptance('CCC-1', 'looks at the clone', { samples: 1 }, (check) => {
          const { folder, steps } = JSON.parse(readFileSync(process.env.MSP_CLEAN_CLONE!, 'utf8')) as { folder: string; steps: unknown[] }
          assert.ok(existsSync(folder + '/SPEC.md')); assert.equal(steps.length, 2); check.sample() })`,
    })
    commitAll(root)
    const TMPDIR = temporaryFolder('tmp')
    const done = await runProgram(process.execPath, ['tools/verify.ts', '--command', 'verify:install', ...more], { cwd: root, env: testEnvironment(root, { TMPDIR }) })
    assert.deepEqual(readdirSync(TMPDIR).filter((name) => name.startsWith('msp-live-clone-')), [], 'the clone is gone')
    return { ...done, root }
  }
  const good = await install(block(GOOD))
  assert.match(good.output, /^PASS CCC-1  1 samples/m, good.output)
  assert.match(good.output, /^npm ci: \d+\.\d s$/m)
  assert.equal(good.code, 0)

  const none = await install('# App\n')
  assert.match(none.output, /^FAIL CCC-1  no clean clone: README\.md has no block of commands/m, none.output)
  assert.equal(none.code, 1)

  const early = await install('# App\n', '--through', '0')
  assert.match(early.output, /^not due CCC-1/m)
  assert.ok(!existsSync(join(early.root, 'test-results/verify:install/clean-clone.json')))
})
