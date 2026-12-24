// PUB-1: "Scan files, built output and all git history for keys, home paths, private addresses, and the patterns in a private
// ignored file (names, email, host names). Nothing found. 127.0.0.1, localhost and the example raspberrypi.local are allowed."
//
// The private file is plugins/public-scan.json. Git ignores it, and it says what only the owner knows:
//
//   { "patterns": [{ "name": "owner's surname", "pattern": "\\bexample(?!2)\\b", "example": "Example" }] }
//
// `pattern` is a JavaScript regular expression; capitals make no difference. `example` is a text it must find, so that a
// pattern with a slip in it cannot pass for ever by finding nothing. The older plugins/private-patterns.txt of
// docs/ARCHITECTURE.md, one regular expression a line with capitals as written, is read as well when it is there.
// Both are looked for in this folder, else in the main checkout that this worktree belongs to. A public copy has neither:
// then only the general patterns below run, and the test says so in its name and its output. Where there is a plugins/
// folder there is an owner, and having neither file fails.
//
// What is found is reported by place and by the name of the pattern, never by its text: this output may be shown around.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { acceptance, builtPages, repositoryRoot, temporaryFolder } from '../harness/index.ts'

const git = (cwd: string, args: string[], more: { input?: string; env?: NodeJS.ProcessEnv } = {}): Buffer => execFileSync('git', args, {
  cwd, input: more.input, maxBuffer: 1 << 30, timeout: 60_000, stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...more.env },
})

// ---------------------------------------------------------------- what is looked for

interface Pattern { name: string; pattern: RegExp }
// Names that are reserved for examples (RFC 2606 and 6761), and the addresses for documentation (RFC 5737).
const EXAMPLE_HOST = /(?:^|[.@])(?:example\.(?:com|net|org)|[\w-]+\.(?:example|test|invalid)|localhost)(?::\d+)?$|^192\.0\.2\.\d+(?::\d+)?$/i
const PRIVATE_ZONE = '(?:local|lan|internal)'

const GENERAL: Pattern[] = [
  { name: 'private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY/g },
  { name: 'key of a known service', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_\w{30,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{20}|\bxox[abeoprs]-[\w-]{10,}|\bAIza[\w-]{35}|\bsk-[\w-]{20,}|\b[rs]k_live_\w{16,}|\bnpm_\w{36}\b/g },
  { name: 'signed token', pattern: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g },
  { name: 'secret in quotes', pattern: /(?:api[_-]?key|secret|token|passw(?:or)?d)["'`]?\s*[:=]\s*["'`](?=[\w+/=.-]*\d)[\w+/=.-]{16,}["'`]/gi },
  { name: 'bearer', pattern: /\bauthorization["'`]?\s*[:=,]\s*["'`](?:bearer|basic)\s+[\w+/=.-]{12,}/gi },
  { name: 'password in an address', pattern: /\/\/[^\s/:@'"`<>$]+:[^\s/@'"`<>$]+@[\w.-]+/g },
  { name: 'home folder', pattern: /(?<![\w.~])\/(?:Users|home)\/\w[\w.-]*|%2F(?:Users|home)%2F\w+|\b[A-Z]:[\\/]+Users[\\/]+\w+|(?<!\w)-Users-\w+/gi },
  { name: 'folder of one computer', pattern: /\/var\/folders\/\w+|\/private\/tmp\/\w+|(?<![\w.])\/Volumes\/\w+/g },
  // 10/8, 172.16/12, 192.168/16, link-local, and 100.64/10, which private networks such as a tailnet use.
  { name: 'private address', pattern: /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?!\.?\d)|(?<![\w:])(?:fe80|f[cd][0-9a-f]{2})::?[0-9a-f]{1,4}[0-9a-f:]*/gi },
  // A dot and `local` is also how code reads a property, so a bare name counts only when it looks like a computer's.
  { name: 'private host', pattern: new RegExp(`(?:(?<=[/@"'\`])[\\w-]+(?:\\.[\\w-]+)*|\\b\\w+(?:-\\w+)+(?:\\.[\\w-]+)*)\\.${PRIVATE_ZONE}\\b(?!\\.?\\w|-|\\()|\\b[\\w-]+(?:\\.[\\w-]+)*\\.(?:ts\\.net|home\\.arpa)\\b`, 'gi') },
  { name: 'email address', pattern: /(?<![\w.+:-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi },
]

// Not private: the names the spec allows, reserved example hosts, and the addresses that git commits here are signed with.
const isHarmless = (name: string, found: string): boolean => {
  if (name === 'private host') return found.toLowerCase() === 'raspberrypi.local'
  if (name === 'email address') return EXAMPLE_HOST.test(found) || /@users\.noreply\.github\.com$|^noreply@(?:anthropic|github)\.com$/i.test(found)
  if (name === 'password in an address') return EXAMPLE_HOST.test(found.slice(found.lastIndexOf('@') + 1))
  return false
}

// Invented values that tests need in order to see them refused. Each is exact and good for its own file only. They are put
// together here, so that this file does not hold them. A new one is a decision for the test's author, not for a builder.
const joined = (...parts: string[]): string => parts.join('')
const INVENTED: { file: RegExp; texts: string[] }[] = [
  { file: /^tests\/acceptance\/API-4\.test\.ts$/, texts: [joined('10.0.', '0.1'), joined('panel', '.local'), joined('sec', "ret: 'sk-invented-", "5f0c'")] },
  { file: /^packages\/model\/test\/validate\.test\.ts$/, texts: [joined('10.0.', '0.5')] },
  { file: /^packages\/server\/test\/scheduler\.test\.ts$/, texts: [joined('192.', '168.7.20'), joined('fe', '80::1c2:3'), joined('/Us', 'ers/someone')] },
]
const isInvented = (file: string, found: string): boolean => INVENTED.some((one) => one.file.test(file) && one.texts.includes(found))

// ---------------------------------------------------------------- the private file

const mainCheckout = join(git(repositoryRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']).toString().trim(), '..')
const PLUGINS = [join(repositoryRoot, 'plugins'), join(mainCheckout, 'plugins')]
const privateFile = (name: string): string | undefined => PLUGINS.map((folder) => join(folder, name)).filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8'))[0]
const ABSENT = 'plugins/public-scan.json is absent: names, email and host names were NOT looked for, only the general patterns'

// The patterns, and what is wrong with them, without saying what is in them.
interface Private { patterns: Pattern[]; problems: string[] }
function readPrivate(json: string): Private {
  const problems: string[] = [], patterns: Pattern[] = []
  let given: unknown
  try { given = (JSON.parse(json) as { patterns?: unknown } | null)?.patterns } catch { return { patterns, problems: ['it is not JSON'] } }
  if (!Array.isArray(given) || given.length === 0) return { patterns, problems: ['it has no patterns'] }
  for (const [i, one] of (given as Record<string, unknown>[]).entries()) {
    const { name, pattern: source, example } = one ?? {}
    if (typeof name !== 'string' || !name || typeof source !== 'string' || !source || typeof example !== 'string' || !example) { problems.push(`pattern ${i + 1} needs a name, a pattern and an example`); continue }
    let pattern: RegExp
    try { pattern = new RegExp(source, 'gi') } catch { problems.push(`pattern ${i + 1} is not a regular expression`); continue }
    if (''.match(pattern)) problems.push(`pattern ${i + 1} finds an empty text, so it would find everything`)
    else if (find('example', Buffer.from(example), [{ name, pattern }]).length === 0) problems.push(`pattern ${i + 1} does not find its own example`)
    else patterns.push({ name: `private pattern "${name}"`, pattern })
  }
  return { patterns, problems }
}
function readLines(text: string): Private {
  const problems: string[] = [], patterns: Pattern[] = []
  for (const [i, line] of text.split(/\r?\n/).entries()) if (line) {
    try { patterns.push({ name: `private pattern in line ${i + 1}`, pattern: new RegExp(line, 'g') }) } catch { problems.push(`line ${i + 1} is not a regular expression`) }
    if (patterns.at(-1) && ''.match(patterns.at(-1)!.pattern)) problems.push(`line ${i + 1} finds an empty text, so it would find everything`)
  }
  return { patterns, problems: patterns.length + problems.length === 0 ? ['it has no patterns'] : problems }
}
const [json, lines] = [privateFile('public-scan.json'), privateFile('private-patterns.txt')]
const PRIVATE: Private[] = [...(json === undefined ? [] : [readPrivate(json)]), ...(lines === undefined ? [] : [readLines(lines)])]
const isAbsent = PRIVATE.length === 0, ownPatterns = PRIVATE.flatMap(({ patterns }) => patterns)
const ALL = [...GENERAL, ...ownPatterns]

// ---------------------------------------------------------------- the scan

interface Found { place: string; name: string; text: string }
const report = (found: Found[]): string[] => [...new Set(found.map(({ place, name }) => `${place}: ${name}`))]

// `file`: the path that the invented values are bound to; `place`: how it is reported.
function find(file: string, content: Buffer, patterns: Pattern[], place = file): Found[] {
  const found: Found[] = [], bytes = content[0] === 0x1f && content[1] === 0x8b ? gunzipped(content) : withoutShape(content)
  // As UTF-8 and, for what is written with two bytes a letter, once more without the zero bytes.
  const texts = [bytes.toString('utf8'), ...(bytes.includes(0) ? [bytes.toString('latin1').replaceAll('\0', '')] : [])]
  for (const text of [file, ...texts]) for (const { name, pattern } of patterns) for (const match of text.matchAll(pattern)) {
    const [hit] = match
    if (isHarmless(name, hit) || isInvented(file, hit)) continue
    found.push({ place: text === file ? `${place} (its name)` : `${place}:${text.slice(0, match.index).split('\n').length}`, name, text: hit })
  }
  return found
}
// The corners and triangles of a 3D model are numbers, and some of them look like letters: the list 87, 65, 64, 86... reads
// "WA@V". Only what an accessor of a .glb points to is left out. Its JSON, its pictures and all other bytes are read.
function withoutShape(content: Buffer): Buffer {
  if (content.toString('latin1', 0, 4) !== 'glTF') return content
  try {
    const end = 20 + content.readUInt32LE(12), { accessors, bufferViews } = JSON.parse(content.toString('utf8', 20, end)) as { accessors: { bufferView: number }[]; bufferViews: { byteOffset?: number; byteLength: number }[] }
    const read = Buffer.from(content), shapes = new Set(accessors.map((one) => one.bufferView))
    for (const view of shapes) { const { byteOffset = 0, byteLength } = bufferViews[view]!; read.fill(0xff, end + 8 + byteOffset, end + 8 + byteOffset + byteLength) }
    return read
  } catch { return content }
}
const gunzipped = (content: Buffer): Buffer => { try { return gunzipSync(content) } catch { return content } }

// Every file that the next commit could hold, as it is now.
function scanFiles(root: string, patterns: Pattern[]): { files: string[]; found: Found[] } {
  const files = [...new Set(git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).toString().split('\0'))].filter((file) => file && lstatSync(join(root, file), { throwIfNoEntry: false }))
  return { files, found: files.flatMap((file) => {
    const path = join(root, file), about = lstatSync(path)
    return about.isSymbolicLink() ? find(file, Buffer.from(readlinkSync(path)), patterns) : about.isFile() ? find(file, readFileSync(path), patterns) : []
  }) }
}

// Every commit, tag, file name and content that any branch or tag leads to, and the names of those themselves.
function scanHistory(root: string, patterns: Pattern[]): { commits: number; blobs: number; found: Found[] } {
  const found = git(root, ['for-each-ref', '--format=%(refname)']).toString().split('\n').filter(Boolean).flatMap((ref) => find(ref, Buffer.alloc(0), patterns, `branch or tag ${ref}`))
  const paths = new Map<string, string>()
  for (const line of git(root, ['rev-list', '--all', 'HEAD', '--objects']).toString().split('\n').filter(Boolean)) paths.set(line.split(' ', 1)[0]!, line.slice(line.indexOf(' ') + 1 || line.length))
  const out = git(root, ['cat-file', '--batch'], { input: [...paths.keys()].map((hash) => `${hash}\n`).join('') })
  let commits = 0, blobs = 0
  for (let at = 0; at < out.length;) {
    const end = out.indexOf(10, at), [hash, kind, size] = out.subarray(at, end).toString().split(' ') as [string, string, string]
    assert.ok(/^\d+$/.test(size ?? ''), `git can read ${hash}: ${kind}`)
    const content = out.subarray(end + 1, end + 1 + Number(size)), path = paths.get(hash) ?? ''
    at = end + 2 + Number(size)
    if (kind === 'blob') { blobs++; found.push(...find(path, content, patterns, `${path} in history, blob ${hash.slice(0, 12)}`)) }
    else if (kind === 'commit' || kind === 'tag') { commits += Number(kind === 'commit'); found.push(...find('', content, patterns, `${kind} ${hash.slice(0, 12)}`)) }
  }
  return { commits, blobs, found }
}

const everyFile = (folder: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
function scanBuilt(folder: string, patterns: Pattern[]): { files: string[]; found: Found[] } {
  const files = everyFile(folder)
  return { files: files.map((file) => relative(folder, file)), found: files.flatMap((file) => find(relative(folder, file), readFileSync(file), patterns, `built ${relative(folder, file)}`)) }
}

// Cesium is bundled as its makers publish it, with a demonstration token of theirs and a path of their compiler inside. What
// stands word for word in the installed package is not ours and not secret. Nothing else gets this way out.
let cesium: string | undefined
const isCesiums = (text: string): boolean => (cesium ??= readFileSync(join(repositoryRoot, 'node_modules/cesium/Build/Cesium/index.js'), 'utf8')).includes(text)

// ---------------------------------------------------------------- the parts

const how = isAbsent ? ` (${ABSENT})` : ' and the private patterns'

acceptance('PUB-1', `no key, home path or private address in the files${how}`, { samples: 300 }, (check) => {
  const { files, found } = scanFiles(repositoryRoot, ALL)
  assert.ok(files.includes('SPEC.md') && files.includes('package.json'), 'this is the repository')
  assert.deepEqual(report(found), [])
  check.sample(files.length)
})

acceptance('PUB-1', 'nor anywhere in the history of any branch', { samples: 300, timeoutMs: 120_000 }, (check) => {
  assert.equal(git(repositoryRoot, ['rev-parse', '--is-shallow-repository']).toString().trim(), 'false', 'the whole history is here: a shallow clone hides what is in it')
  const { commits, blobs, found } = scanHistory(repositoryRoot, ALL)
  assert.ok(commits > 0 && blobs > 0, `${commits} commits, ${blobs} files`)
  assert.deepEqual(report(found), [])
  check.sample(commits + blobs)
})

acceptance('PUB-1', 'nor in the built pages, which do not name the folder they were built in either', { samples: 5, timeoutMs: 120_000 }, async (check) => {
  // The folder of this copy, whatever computer it is on.
  const here: Pattern = { name: 'folder of this copy', pattern: new RegExp(repositoryRoot.replace(/\/$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') }
  const { files, found } = scanBuilt(await builtPages(), [...ALL, here])
  assert.ok(files.includes('index.html') && files.some((file) => file.endsWith('.js')), 'the pages were built')
  assert.deepEqual(report(found.filter(({ text, name }) => name.startsWith('private pattern') || !isCesiums(text))), [])
  check.sample(files.length)
})

acceptance('PUB-1', 'the private patterns can be read and each finds its example', { samples: 1 }, (check) => {
  if (isAbsent) {
    assert.ok(!PLUGINS.some((folder) => existsSync(folder)), `there is a plugins/ folder, so this is the owner's copy, but ${ABSENT}`)
    console.warn(ABSENT)
  } else {
    assert.deepEqual(PRIVATE.flatMap(({ problems }) => problems), [], 'the private files')
    assert.ok(ownPatterns.length > 0)
    console.log(`${ownPatterns.length} private patterns were looked for too`)
  }
  check.sample()
})

// ---------------------------------------------------------------- the test of the scan. Nothing is found today, and a scan that
// sees nothing would look the same. Every planted text is put together here, for the scan reads this file too.

const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJpbnZlbnRlZCJ9', 'aW52ZW50ZWQtc2ln'].join('.')
const PLANTED: [name: string, text: string][] = [
  ['private key', joined('-----BEGIN ', 'OPENSSH PRIVATE KEY-----')], ['private key', joined('-----BEGIN ', 'PRIVATE KEY-----')],
  ['key of a known service', joined('AK', 'IA', 'ABCDEFGH', 'IJKLMNOP')], ['key of a known service', joined('gh', 'p_', 'a1'.repeat(18))], ['key of a known service', joined('AI', 'za', 'b2'.repeat(17), 'c')],
  ['key of a known service', joined('s', 'k-', 'invented-', 'd3'.repeat(12))], ['key of a known service', joined('xo', 'xb-', '1234567890', '-abc')],
  ['signed token', JWT], ['secret in quotes', joined('api', 'Key: "', 'e4'.repeat(10), '"')], ['secret in quotes', joined('"pass', 'word": "', 'correct-horse-9-battery', '"')],
  ['bearer', joined('Author', "ization: 'Bearer ", 'f5'.repeat(8), "'")], ['password in an address', joined('https://', 'me:letmein', '@feeds.somewhere.net/x')],
  ['home folder', joined('/Us', 'ers/somebody/src/app')], ['home folder', joined('file:///ho', 'me/somebody/app')], ['home folder', joined('C:\\\\Us', 'ers\\\\somebody')], ['home folder', joined('projects/-Us', 'ers-somebody-src')],
  ['folder of one computer', joined('/var/fol', 'ders/ab/c1')], ['folder of one computer', joined('/private/', 'tmp/x1')],
  ['private address', joined('http://192.', '168.1.50:8080')], ['private address', joined('10.', '1.2.3')], ['private address', joined('172.', '20.0.4')], ['private address', joined('100.', '101.102.103')], ['private address', joined('fe', '80::1c2d:3e4f')],
  ['private host', joined('http://receiver', '.local/data')], ['private host', joined('on Somebodys-Mac-mini', '.local it runs')], ['private host', joined('box.tail1234', '.ts', '.net')],
  ['email address', joined('somebody', '@', 'mailbox.org')], ['email address', joined('<first.last+x', '@', 'corp.co.uk>')],
]
const HARMLESS = ['http://127.0.0.1:5000/', 'http://localhost:5000/', 'http://raspberrypi.local/tar1090/data/aircraft.json', 'http://192.0.2.7/', '0.0.0.0', 'version 10.4.2', '110.0.0.1', '172.32.0.1', '192.169.1.1', '100.128.0.1',
  'https://user:pw@feed.example/x', 'user@example.com', '1+me@users.noreply.github.com', 'noreply@anthropic.com', 'import x from "@msp-live/model"', 'cesium@1.148.1', 'state.local.value', ' this.internal', 'if (options.local) {}', '.env.local', 'https://site.org/home/page', '~/src',
  "token: 'not-a-secret-at-all'", 'const token = readToken()', 'the token: "abc"', 'sk-short', '-----BEGIN CERTIFICATE-----', 'aircraft::fade']

acceptance('PUB-1', 'the scan finds each planted text, and nothing in harmless ones', { samples: PLANTED.length + HARMLESS.length + 10 }, (check) => {
  for (const [name, text] of PLANTED) {
    for (const content of [`before\nx = ${text} after`, text]) assert.ok(find('docs/a.md', Buffer.from(content), GENERAL).some((one) => one.name === name), `${name}, planted ${PLANTED.findIndex((one) => one[1] === text) + 1}`)
    check.sample()
  }
  for (const text of HARMLESS) { assert.deepEqual(find('docs/a.md', Buffer.from(`a ${text} b`), GENERAL).map(({ name }) => name), [], text); check.sample() }
  const [, path] = PLANTED.find(([name]) => name === 'home folder')!, others: [string, Buffer][] = [['gzip', gzipSync(path)], ['two bytes a letter', Buffer.from(path, 'utf16le')], ['among binary data', Buffer.concat([Buffer.from([0, 255, 1, 0]), Buffer.from(path), Buffer.from([0, 254])])]]
  for (const [what, content] of others) { assert.equal(find('a.bin', content, GENERAL)[0]?.name, 'home folder', what); check.sample() }
  // In a model: its text, a picture and bytes that nothing explains are read, and only the numbers of its shape are not.
  const model = (where: string): Buffer => {
    const wide = Buffer.from(path, 'utf16le'), part = (name: string): Buffer => (where === name ? wide : Buffer.alloc(wide.length, 1)), bytes = Buffer.concat([part('shape'), part('picture'), part('nowhere')])
    const text = Buffer.from(JSON.stringify({ asset: { version: '2.0', ...(where === 'text' ? { copyright: path } : {}) }, accessors: [{ bufferView: 0 }], images: [{ bufferView: 1 }], bufferViews: [0, 1].map((i) => ({ byteOffset: i * wide.length, byteLength: wide.length })) }))
    const head = Buffer.alloc(20), next = Buffer.alloc(8)
    head.write('glTF'); head.writeUInt32LE(text.length, 12); head.write('JSON', 16); next.writeUInt32LE(bytes.length); next.write('BIN', 4)
    return Buffer.concat([head, text, next, bytes])
  }
  for (const [where, hits] of [['text', true], ['picture', true], ['nowhere', true], ['shape', false]] as const) { assert.equal(find('a.glb', model(where), GENERAL).some(({ name }) => name === 'home folder'), hits, `in a model: ${where}`); check.sample() }
  assert.equal(find(`docs${path}`, Buffer.from(''), GENERAL).length > 0, false, 'a folder of ours named like that is no home folder')
  assert.deepEqual(report(find('docs/a.md', Buffer.from(`one\ntwo ${path}`), GENERAL)), ['docs/a.md:2: home folder'], 'the place is given and the text is not'); check.sample()
  // An invented value is good in its own file only.
  const [value, file] = [INVENTED[1]!.texts[0]!, 'packages/model/test/validate.test.ts']
  assert.deepEqual([find(file, Buffer.from(value), GENERAL).length, find('README.md', Buffer.from(value), GENERAL).length], [0, 1]); check.sample()
  const more = joined(value, '7')
  assert.equal(find(file, Buffer.from(more), GENERAL).length, 1, 'and only that very value'); check.sample()
})

acceptance('PUB-1', 'the scan sees what a later commit removed, side branches, messages, authors, tags and names', { samples: 9, timeoutMs: 60_000 }, (check) => {
  const root = join(temporaryFolder('pub-1'), 'copy')
  mkdirSync(root)
  const who = (email: string) => ({ GIT_AUTHOR_NAME: 'a', GIT_COMMITTER_NAME: 'a', GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: 'a@example.com', GIT_AUTHOR_DATE: '2026-01-15T18:00:00Z', GIT_COMMITTER_DATE: '2026-01-15T18:00:00Z' })
  const run = (args: string[], email = 'a@example.com') => git(root, args, { env: who(email) })
  const commit = (message: string, files: Record<string, string | Buffer>, email?: string): void => {
    for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), content) }
    run(['add', '-A']); run(['commit', '-q', '--allow-empty', '-m', message], email)
  }
  run(['init', '-q', '-b', 'main'])
  commit('start', { 'a.txt': 'nothing here' })
  assert.deepEqual([scanHistory(root, GENERAL).found, scanFiles(root, GENERAL).found], [[], []])
  const text = (name: string) => PLANTED.find((one) => one[0] === name)![1], names = () => scanHistory(root, GENERAL).found.map(({ place, name }) => `${name} in ${/^(\w+ or tag|commit|tag)/.exec(place)?.[1] ?? /^\S+/.exec(place)![0]}`)
  const sees = (what: string): void => { assert.ok(names().includes(what), `${what}: ${names().join('; ')}`); check.sample() }

  commit('add', { 'gone.txt': text('home folder'), 'data.gz': gzipSync(text('private address')) }); run(['rm', '-q', 'gone.txt', 'data.gz']); commit('remove', {})
  assert.deepEqual(scanFiles(root, GENERAL).found, [], 'the files are clean again')
  sees('home folder in gone.txt'); sees('private address in data.gz')
  run(['checkout', '-q', '-b', 'side']); commit('side', { 'side.txt': text('signed token') }); run(['checkout', '-q', 'main'])
  sees('signed token in side.txt')
  commit(`see ${text('private host')}`, {}); sees('private host in commit')
  commit('by', {}, joined('somebody', '@', 'mailbox.org')); sees('email address in commit')
  run(['tag', '-a', 'v1', '-m', `built in ${text('folder of one computer')}`]); sees('folder of one computer in tag')
  run(['branch', joined('from-Somebodys-Mac', '.local')]); assert.ok(scanHistory(root, GENERAL).found.some(({ place, name }) => name === 'private host' && place.startsWith('branch or tag')), 'the name of a branch'); check.sample()
  // Not committed yet, and in a name instead of a text.
  writeFileSync(join(root, 'new.txt'), text('private key')); writeFileSync(join(root, joined('by-', 'somebody', '@', 'mailbox.org')), '')
  assert.deepEqual(scanFiles(root, GENERAL).found.map(({ name }) => name).sort(), ['email address', 'private key']); check.sample(2)
})

acceptance('PUB-1', 'a private file with a slip in it is refused', { samples: 11 }, (check) => {
  const one = (pattern: string, example: string) => JSON.stringify({ patterns: [{ name: 'surname', pattern, example }] })
  for (const [json, problem] of [
    ['{', /not JSON/], ['null', /no patterns/], ['{}', /no patterns/], ['{"patterns":[]}', /no patterns/], ['{"patterns":["x"]}', /needs a name/],
    [one('(', '('), /not a regular/], [one('x*', 'xx'), /empty/], [one('Smithh', 'Smith'), /own example/],
  ] as const) { assert.match(readPrivate(json).problems.join(), problem, json); check.sample() }
  const good = readPrivate(one('\\bsurname(?!2)', 'SURNAME'))
  assert.deepEqual([good.problems, good.patterns.length], [[], 1])
  assert.deepEqual(report(find('a.md', Buffer.from('by Surname and surname2'), good.patterns)), ['a.md:1: private pattern "surname"'])
  for (const [text, problem] of [['', /no patterns/], ['ok\n(', /line 2 is not/], ['x*', /line 1 finds an empty/]] as const) { assert.match(readLines(text).problems.join(), problem, text); check.sample() }
  assert.deepEqual(report(find('a.md', Buffer.from('one\ntwo'), readLines('zero\n\ntwo\n').patterns)), ['a.md:2: private pattern in line 3'])
})
