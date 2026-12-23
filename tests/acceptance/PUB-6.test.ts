// PUB-6: "Tracked files and links. No node_modules, history, settings, private plugins or links out of the repository."
// Ports the old repo.offline.mjs. Its reason still stands: a link named node_modules was once committed because the
// ignore rule 'node_modules/' matches only a folder, and merging it replaced the real packages.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { acceptance, repositoryRoot, temporaryFolder } from '../harness/index.ts'

// The user's own git settings must not help: a personal ignore file would hide a gap in ours.
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, {
  cwd, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 20_000,
  env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', XDG_CONFIG_HOME: '/nonexistent', HOME: '/nonexistent' },
})

interface Entry { mode: string; path: string; target?: string } // target: where a link points, as written in it

const PRIVATE_IDS = ['msp-board', 'msp-datis', 'msp-audio', 'esri'] // SPEC.md, "Sources to build" and "Maps"
const FOLDERS = ['node_modules', 'plugins', 'data', 'dist', '.work', 'test-results']

// What is wrong with a list of tracked files; one line each.
function problems(entries: Entry[]): string[] {
  const found: string[] = []
  for (const { mode, path, target } of entries) {
    const parts = path.split('/'), name = parts.at(-1)!
    for (const folder of FOLDERS) if (parts.includes(folder)) found.push(`${path}: ${folder} is tracked`)
    for (const id of PRIVATE_IDS) if (parts.some((part) => part.replace(/\.\w+$/, '') === id)) found.push(`${path}: private plugin ${id} is tracked`)
    if (/^(config|owner\.config)\.json$/.test(name) || /^\.env/.test(name)) found.push(`${path}: settings are tracked`)
    // The three files the server writes, and their temporary files: docs/ARCHITECTURE.md, "What is on disk".
    if (/^(traffic-.*|engine-state\.json|request-counts\.json)(\.tmp)?$/.test(name) || /\.ndjson(\.gz)?(\.tmp)?$/.test(name)) found.push(`${path}: history is tracked`)
    if (mode === '160000') found.push(`${path}: another repository is tracked`)
    if (mode !== '120000') continue
    const to = target === undefined || posix.isAbsolute(target) ? undefined : posix.normalize(posix.join(posix.dirname(path), target))
    if (to === undefined || to === '..' || to.startsWith('../')) found.push(`${path}: link out of the repository`)
    else if (!entries.some((e) => e.path === to || e.path.startsWith(`${to.replace(/\/$/, '')}/`))) found.push(`${path}: link to something that is not tracked`)
  }
  return found
}

function tracked(): Entry[] {
  // The index, not the last commit: it is what the next commit will hold.
  return git(repositoryRoot, 'ls-files', '-s', '-z').split('\0').filter(Boolean).map((line) => {
    const [, mode, hash, path] = /^(\d+) (\w+) \d\t(.*)$/s.exec(line) ?? assert.fail(`cannot read ${line}`)
    return mode === '120000' ? { mode, path: path!, target: git(repositoryRoot, 'cat-file', 'blob', hash!) } : { mode: mode!, path: path! }
  })
}

acceptance('PUB-6', 'nothing private, installed or outside the repository is tracked', { samples: 100 }, (check) => {
  const entries = tracked()
  assert.ok(entries.some((e) => e.path === 'SPEC.md') && entries.some((e) => e.path === '.gitignore'), 'this is the repository')
  assert.deepEqual(problems(entries), [])
  check.sample(entries.length)
})

// The list above is clean today, so a check that finds nothing would look the same. These must all be found.
acceptance('PUB-6', 'the check finds each kind of file that must not be tracked', { samples: 22 }, (check) => {
  const file = (path: string): Entry => ({ mode: '100644', path })
  const link = (path: string, target: string): Entry => ({ mode: '120000', path, target })
  const wrong: Entry[] = [
    file('node_modules/cesium/package.json'), link('node_modules', '../elsewhere/node_modules'), file('packages/viewer/node_modules/x.js'),
    file('data/history/notes.txt'), file('docs/traffic-2026-01-15T18.ndjson.gz'), file('engine-state.json'), file('tests/request-counts.json.tmp'),
    file('config.json'), file('.env'), file('.env.local'), file('docs/owner.config.json'),
    file('plugins/private-patterns.txt'), file('sources/msp-board/index.ts'), file('sources/msp-datis.ts'), file('visuals/map/esri/map.json'),
    link('docs/spec', '/srv/spec'), link('docs/up', '../../other'), link('up', '..'), link('docs/packages', '../node_modules'),
    { mode: '160000', path: 'vendor/thing' }, file('dist/index.html'), file('test-results/verify.json'),
  ]
  for (const entry of wrong) {
    assert.ok(problems([file('SPEC.md'), entry]).length > 0, `${entry.path} is refused`)
    check.sample()
  }
  const right = [file('SPEC.md'), file('docs/a.md'), link('docs/spec.md', '../SPEC.md'), link('manual', 'docs'),
    file('packages/server/src/config.ts'), file('packages/server/src/history.ts'), file('packages/server/src/plugins.ts'), file('tsconfig.json')]
  assert.deepEqual(problems(right), [])
})

acceptance('PUB-6', 'git ignores packages, history, settings and private plugins, as folders and as links', { samples: 28 }, (check) => {
  const dir = temporaryFolder('pub-6'), root = join(dir, 'copy')
  mkdirSync(root)
  git(root, 'init', '-q')
  writeFileSync(join(root, '.gitignore'), readFileSync(join(repositoryRoot, '.gitignore')))
  const offered = (): string[] => git(root, 'status', '--porcelain', '-z', '--untracked-files=all').split('\0').filter(Boolean).map((line) => line.slice(3))
  const put = (path: string): void => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), 'x') }

  // These stay visible, or a new source file would silently be left out.
  const visible = ['SPEC.md', 'packages/server/src/config.ts', 'packages/server/src/plugins.ts', 'packages/server/src/history.ts', 'sources/metar/index.ts',
    'airports/testfield/pack.json', 'visuals/map/usgs/map.json', 'visuals/aircraft/a321/model.glb', 'tests/fixtures/readsb.json']
  for (const path of visible) put(path)
  assert.deepEqual(offered().sort(), ['.gitignore', ...visible].sort())
  check.sample(visible.length)

  const hidden = ['node_modules/cesium/package.json', 'packages/viewer/node_modules/x.js', 'plugins/msp-board/index.ts', 'plugins/owner.config.json',
    'plugins/private-patterns.txt', 'config.json', '.env', '.env.local', 'data/history/traffic-2026-01-15T18.ndjson.gz', 'data/history/engine-state.json',
    'dist/index.html', '.work/task/SPEC.md', 'test-results/verify.json']
  for (const path of hidden) {
    put(path)
    assert.ok(!offered().includes(path), `${path} is ignored`)
    check.sample()
  }

  const outside = join(dir, 'outside')
  mkdirSync(outside)
  for (const name of FOLDERS) {
    const path = `linked/${name}`
    mkdirSync(join(root, 'linked'), { recursive: true })
    symlinkSync(outside, join(root, path))
    assert.ok(lstatSync(join(root, path)).isSymbolicLink() && readlinkSync(join(root, path)) === outside)
    assert.ok(!offered().includes(path), `a link named ${name} is ignored`)
    check.sample()
  }
})
