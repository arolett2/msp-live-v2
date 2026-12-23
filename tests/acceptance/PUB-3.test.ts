// PUB-3: the package rules in SPEC.md section 5, and the two that docs/ARCHITECTURE.md ("The virtual clock") and
// docs/ARCHITECTURE-viewer.md ("A frame") leave to this test. It reads the code with the TypeScript compiler, so that
// `fetch` the parameter is not taken for `fetch` the network, and a word in a comment is not taken for code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, posix } from 'node:path'
import ts from 'typescript'
import { acceptance, repositoryRoot } from '../harness/index.ts'

const root = repositoryRoot.replace(/\/$/, '')

// ---------------------------------------------------------------- who may import what

const CONTRACTS = 'spec/contracts.ts'
// Workspace packages and others that each area may import, types included. Everything downwards only.
const MAY_IMPORT: Record<string, string[]> = {
  'packages/model': [],
  'packages/source-kit': ['@msp-live/model'],
  'packages/engine': ['@msp-live/model'],
  'packages/motion': ['@msp-live/model'],
  'packages/server': ['@msp-live/model', '@msp-live/source-kit', '@msp-live/engine', 'node:'],
  'packages/viewer': ['@msp-live/model', '@msp-live/motion', '@msp-live/engine/shared', 'cesium'],
  sources: ['@msp-live/model', '@msp-live/source-kit'],
}
// The two files that need more: main.ts hands the page builder to start(), and the builder runs esbuild.
const ALSO: Record<string, string[]> = {
  'packages/server/src/main.ts': ['@msp-live/viewer/build'],
  'packages/viewer/build.ts': ['esbuild', 'node:'],
}
const SHARED = ['./src/catalog.ts', './src/type-filter.ts', './src/size-sort.ts', './src/flight-search.ts']

const PURE = ['packages/model', 'packages/engine', 'packages/motion']

// ---------------------------------------------------------------- names from outside the language

// Of what browsers and Node add to the language, these do no input or output and read no clock.
const HARMLESS = new Set(['URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'structuredClone', 'queueMicrotask', 'atob', 'btoa',
  'AbortController', 'AbortSignal', 'DOMException', 'Event', 'EventTarget', 'Response', 'Request', 'Headers'])
const NETWORK = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'RTCPeerConnection', 'Worker', 'SharedWorker', 'importScripts'])
const TIMERS = new Set(['setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback', 'performance'])
const FLIGHTS = new Set(['flyTo', 'flyToBoundingSphere', 'zoomTo', 'flyHome'])
const WRITES = /^(writeFile|appendFile|rename|rm|rmdir|unlink|mkdir|mkdtemp|copyFile|cp|truncate|symlink|link|write|createWriteStream)(Sync)?$/
const SLOW_ZLIB = /^(gzip|gunzip|deflate|inflate|deflateRaw|inflateRaw|unzip|brotliCompress|brotliDecompress|zstdCompress|zstdDecompress)$|^create[A-Z]/

const CLOCK_FILES = ['packages/server/src/clock.ts', 'packages/server/src/http.ts', 'packages/server/src/main.ts']

// ---------------------------------------------------------------- values that belong to one place

// From the old app's js/config.js and js/classify.js:38-46, and Appendix values in SPEC.md section 11. A runway name of
// any airport is refused, not only MSP's.
const AIRPORT_WORDS = /\bK?MSP\b(?!_)|\bkmsp\b|Minneapolis|St\.? Paul|Twin Cities|America\/Chicago|\b\d{2}[LRC]\b|\bTerminal [12]\b|\b44\.\d+\s*,\s*-?93\.\d+/
const AIRPORT_WHOLE = /^(K?(STP|FCM|ANE|MIC|LVN|SGS)|K?21D|\d{2}\/\d{2})$/
const AIRPORT_NUMBERS = new Set([841, 229, 256.3, 256.34]) // the field's height in feet, above the ellipsoid, and in metres
const nearAirport = (n: number, text: string): boolean => /\.\d{2,}$/.test(text) && ((n > 44 && n < 46) || (n > 92 && n < 95))

// Ids named in SPEC.md; the folders that exist are added. Three of them are ordinary words too, and count only as a
// whole string: the pack has a field `simulator`. 'plain' is also the name of an empty scene layer, so it counts only
// where something about a map is compared with it.
const KNOWN_IDS = ['simulator', 'adsb-fi', 'adsb-lol', 'readsb-local', 'metar', 'adsbdb', 'msp-board', 'msp-datis', 'msp-audio', 'usgs', 'plain', 'esri']
const ORDINARY = new Set(['simulator', 'plain', 'metar'])
const folders = (path: string): string[] => existsSync(join(root, path)) ? readdirSync(join(root, path), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []
const IDS = [...new Set([...KNOWN_IDS, ...folders('sources'), ...folders('visuals/map')])]
const idIn = (text: string): string | undefined => IDS.find((id) =>
  text === id || (!ORDINARY.has(id) && new RegExp(`(^|[^A-Za-z0-9-])${id.replace(/[-]/g, '[-]')}($|[^A-Za-z0-9-])`).test(text)))

// ---------------------------------------------------------------- the check

interface Finding { file: string; rule: string; what: string }
const areaOf = (file: string): string => /^(sources|tools)\//.test(file) ? file.split('/')[0]! : file.split('/').slice(0, 2).join('/')

function checkCode(program: ts.Program, files: string[]): Finding[] {
  const checker = program.getTypeChecker(), found: Finding[] = []
  for (const file of files) {
    const source = program.getSourceFile(join(root, file)) ?? assert.fail(`${file} is not in the program`)
    const area = areaOf(file), pure = PURE.includes(area), viewer = area === 'packages/viewer'
    const add = (rule: string, node: ts.Node, what = node.getText(source)): void => {
      found.push({ file: `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`, rule, what: what.slice(0, 100) })
    }

    const checkImport = (name: string, node: ts.Node, names: string[]): void => {
      if (name.startsWith('.')) {
        const to = posix.normalize(posix.join(posix.dirname(file), name))
        const home = area === 'sources' ? file.split('/').slice(0, 2).join('/') : area
        if (!to.startsWith(`${home}/`) && !(area === 'packages/model' && to === CONTRACTS)) add('imports', node)
        return
      }
      const builtin = name.startsWith('node:') || builtinModules.includes(name)
      const allowed = [...MAY_IMPORT[area] ?? [], ...ALSO[file] ?? []]
      if (!(builtin ? allowed.includes('node:') : allowed.includes(name))) add('imports', node)
      if (!builtin || area !== 'packages/server') return
      const module = name.replace(/^node:/, '')
      if (!CLOCK_FILES.includes(file)) {
        if (/^(fs\/promises|timers(\/promises)?|perf_hooks)$/.test(module) || (module === 'fs' && names.includes('promises'))) add('real clock', node)
        if (module === 'zlib' && names.some((n) => SLOW_ZLIB.test(n))) add('real clock', node)
      }
      if (/^(http|https|http2|net|tls|dgram|dns)(\/|$)/.test(module) && file !== 'packages/server/src/http.ts') add('network', node)
      if (module === 'fs' && names.some((n) => WRITES.test(n)) && file !== 'packages/server/src/storage.ts') add('disk', node)
    }

    // Tools may use anything, but must work for any airport.
    const visitTool = (node: ts.Node): void => { checkText(node); ts.forEachChild(node, visitTool) }
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause
          const names = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) ? bindings.elements.map((e) => (e.propertyName ?? e.name).text) : []
          checkImport(node.moduleSpecifier.text, node, names)
        }
        return // its names are not uses
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const what = node.arguments[0]
        if (what && ts.isStringLiteralLike(what)) checkImport(what.text, node, [])
        // Only the server loads modules whose names it finds out.
        else if (area !== 'packages/server') add('imports', node)
      }
      for (const [object, name] of membersRead(node)) {
        // Members of the module objects: fs.promises, fs.writeFileSync, zlib.gzip.
        const from = area === 'packages/server' ? moduleOf(object) : undefined
        if (from) checkMember(from, name, node)
        if (!CLOCK_FILES.includes(file) && !viewer) {
          if (name === 'now' && isGlobal(object, 'Date')) add('real clock', node)
          if (/^(hrtime|uptime)$/.test(name) && isGlobal(object, 'process')) add('real clock', node)
        }
        if (pure && name === 'random' && isGlobal(object, 'Math')) add('randomness', node)
        if (viewer && name === 'sendBeacon') add('network', node)
      }
      if (viewer && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && FLIGHTS.has(node.text)) add('no Cesium flights', node)

      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) { visitType(node); return } // types are gone when it runs, but may not name what the area may not know
      if (ts.isIdentifier(node)) checkGlobal(node)
      if (ts.isPropertyAccessExpression(node) && node.expression.getText(source) === 'AbortSignal' && node.name.text === 'timeout' && !CLOCK_FILES.includes(file) && !viewer) add('real clock', node)
      if (!CLOCK_FILES.includes(file) && !viewer) {
        if (ts.isNewExpression(node) && isGlobal(node.expression, 'Date') && !node.arguments?.length) add('real clock', node)
        if (ts.isCallExpression(node) && isGlobal(node.expression, 'Date')) add('real clock', node)
      }
      checkText(node)
      ts.forEachChild(node, visit)
    }

    const visitType = (node: ts.Node): void => {
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) checkImport(node.argument.literal.text, node, [])
      checkText(node)
      ts.forEachChild(node, visitType)
    }
    // a.b, a['b'] and const { b } = a, as [a, 'b'].
    const membersRead = (node: ts.Node): [object: ts.Node, name: string][] => {
      if (ts.isPropertyAccessExpression(node)) return [[node.expression, node.name.text]]
      if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return [[node.expression, node.argumentExpression.text]]
      if (!ts.isVariableDeclaration(node) || !node.initializer || !ts.isObjectBindingPattern(node.name)) return []
      const from = node.initializer
      return node.name.elements.map((e) => [from, (e.propertyName ?? e.name).getText(source)])
    }

    const moduleOf = (node: ts.Node): string | undefined => {
      if (!ts.isIdentifier(node)) return undefined
      const declared = checker.getSymbolAtLocation(node)?.declarations?.[0]
      if (!declared || !(ts.isNamespaceImport(declared) || ts.isImportClause(declared))) return undefined
      const clause = ts.isNamespaceImport(declared) ? declared.parent : declared
      const from = ts.isImportDeclaration(clause.parent) && ts.isStringLiteral(clause.parent.moduleSpecifier) ? clause.parent.moduleSpecifier.text : ''
      return from.replace(/^node:/, '')
    }
    const checkMember = (from: string, name: string, node: ts.Node): void => {
      if (from === 'fs' && name === 'promises' && !CLOCK_FILES.includes(file)) add('real clock', node)
      if (from === 'zlib' && SLOW_ZLIB.test(name) && !CLOCK_FILES.includes(file)) add('real clock', node)
      if (from === 'fs' && WRITES.test(name) && file !== 'packages/server/src/storage.ts') add('disk', node)
    }

    const declaredIn = (node: ts.Identifier): string[] => {
      const symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
      return (symbol?.declarations ?? []).map((d) => d.getSourceFile().fileName)
    }
    const isGlobal = (node: ts.Node, name: string): boolean =>
      (ts.isIdentifier(node) && node.text === name && declaredIn(node).some((f) => /\/typescript\/lib\/lib\.|\/@types\/node\//.test(f)))
      || (ts.isPropertyAccessExpression(node) && node.name.text === name && /^(globalThis|window|self|global)$/.test(node.expression.getText(source)))

    const checkGlobal = (node: ts.Identifier): void => {
      const parent = node.parent
      // The name after a dot, a key and a declaration are not uses of a global, but globalThis.fetch is one.
      const member = ts.isPropertyAccessExpression(parent) && parent.name === node
      if (member && !/^(globalThis|window|self|global)$/.test(parent.expression.getText(source))) return
      if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name === node) return
      if (ts.isBindingElement(parent) && parent.propertyName === node) return
      const from = declaredIn(node), name = node.text
      if (!member && name !== 'globalThis') {
        if (from.length === 0) return
        // Added by the browser or by Node, and not part of the language itself.
        if (!from.every((f) => /\/typescript\/lib\/lib\.(dom|webworker|scripthost)/.test(f) || /\/@types\/node\//.test(f))) return
      }
      if (name === 'globalThis') { if (pure || area === 'sources') add('outside world', parent); return }
      if (pure && !HARMLESS.has(name)) add('outside world', node)
      if (viewer && NETWORK.has(name) && !mayConnect(file, name)) add('network', node)
      if (!viewer && !pure && NETWORK.has(name) && file !== 'packages/server/src/main.ts') add('network', node)
      if (!viewer && !pure && TIMERS.has(name) && !CLOCK_FILES.includes(file)) {
        // The conformance test has a clock of its own, which must let promises run between its steps.
        if (!(name === 'setImmediate' && file === 'packages/source-kit/src/conformance.ts')) add('real clock', node)
      }
      if (area === 'sources' && !HARMLESS.has(name) && !NETWORK.has(name) && !TIMERS.has(name)) add('outside world', node)
    }

    const checkText = (node: ts.Node): void => {
      if (ts.isNumericLiteral(node)) {
        const n = Number(node.text)
        if (AIRPORT_NUMBERS.has(n) || nearAirport(n, node.getText(source))) add('airport value', node)
      }
      const text = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node) || ts.isRegularExpressionLiteral(node) ? node.text : undefined
      if (text !== undefined) {
        // The one setting that names an airport: which pack to load when nobody says.
        const setting = file === 'packages/server/src/config.ts' && text === 'kmsp'
        if (!setting && (AIRPORT_WORDS.test(text) || AIRPORT_WHOLE.test(text))) add('airport value', node)
        if (viewer && /\b(https?|wss?):\/\/[\w[]|^\/\/[\w-]+\./.test(text) && !text.startsWith('http://www.w3.org/')) add('network', node)
      }
      if (area === 'sources' || area === 'tools' || area === 'packages/source-kit') return
      const id = text !== undefined ? idIn(text) : ts.isIdentifier(node) && !ORDINARY.has(node.text) && IDS.includes(node.text) ? node.text : undefined
      if (id !== undefined && (id !== 'plain' || comparedWithMap(node))) add('source or map id', node)
    }
    const comparedWithMap = ({ parent }: ts.Node): boolean =>
      ts.isBinaryExpression(parent) ? /map/i.test(parent.getText(source))
        : ts.isCaseClause(parent) && /map/i.test(parent.parent.parent.expression.getText(source))
    ts.forEachChild(source, area === 'tools' ? visitTool : visit)
  }
  return found
}

// One file makes the requests and one holds the stream. The three entry files hand the browser's own functions to them.
const mayConnect = (file: string, name: string): boolean =>
  /^packages\/viewer\/src\/main(-\w+)?\.ts$/.test(file) ? name === 'fetch' || name === 'EventSource'
    : file === 'packages/viewer/src/api.ts' ? name === 'fetch'
      : file === 'packages/viewer/src/state/stream.ts' && name === 'EventSource'

// Pages and style sheets: nothing may be loaded from elsewhere, and no script may hide from the check above.
function checkPage(file: string, raw: string): Finding[] {
  const text = raw.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, ''), found: Finding[] = []
  const add = (rule: string, what: string): void => { found.push({ file, rule, what: what.slice(0, 100) }) }
  for (const m of text.matchAll(/<(script|link|img|iframe|source|video|audio|object|embed)\b[^>]*?\b(?:src|href|data|srcset)\s*=\s*["']?\s*(?:https?:)?\/\/[^>]*/gi)) add('network', m[0])
  for (const m of text.matchAll(/(?:url\(\s*|@import\s+)["']?\s*(?:https?:)?\/\/[^)\s]*/gi)) add('network', m[0])
  for (const m of text.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>|\son\w+\s*=\s*["']/gi)) add('inline script', m[0])
  const words = AIRPORT_WORDS.exec(text)
  if (words) add('airport value', words[0])
  for (const id of IDS) if (!ORDINARY.has(id) && new RegExp(`(^|[^A-Za-z0-9-])${id}($|[^A-Za-z0-9-])`).test(text)) add('source or map id', id)
  return found
}

// Data files that are not an airport's: package files, maps, models.
const checkData = (file: string, text: string): Finding[] => {
  const words = AIRPORT_WORDS.exec(text)
  return words ? [{ file, rule: 'airport value', what: words[0] }] : []
}

const options: ts.CompilerOptions = {
  strict: true, noEmit: true, target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
  allowImportingTsExtensions: true, skipLibCheck: true, allowJs: true, lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: ['node'],
}

// `invented`: files that exist only in this test, by path in the repository.
function programFor(files: string[], invented: Record<string, string> = {}): ts.Program {
  const host = ts.createCompilerHost(options, true), real = { fileExists: host.fileExists.bind(host), readFile: host.readFile.bind(host) }
  const text = (path: string): string | undefined => invented[path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path]
  host.getCurrentDirectory = () => root
  host.fileExists = (path) => text(path) !== undefined || real.fileExists(path)
  host.readFile = (path) => text(path) ?? real.readFile(path)
  host.getSourceFile = (path, languageVersion) => {
    const content = host.readFile(path)
    return content === undefined ? undefined : ts.createSourceFile(path, content, languageVersion, true)
  }
  return ts.createProgram({ rootNames: files.map((f) => join(root, f)), options, host })
}

const lines = (found: Finding[]): string[] => found.map((f) => `${f.file}: ${f.rule}: ${f.what}`)

// Everything git would commit, whether or not it has been added yet.
const repositoryFiles = (): string[] => [...new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 20_000 })
  .split('\0').filter((f) => f && existsSync(join(root, f))))]
// Unit tests beside the code, and not a folder called test inside it.
const isTest = (file: string): boolean => /^((packages|sources)\/[^/]+|tools)\/test\//.test(file)

// ---------------------------------------------------------------- the parts

acceptance('PUB-3', 'packages, sources and pages keep the rules of section 5', { samples: 80, timeoutMs: 180_000 }, (check) => {
  // Code in a new place fails below: the rules must say what it may import.
  const files = repositoryFiles().filter((f) => !/^(airports|plugins|tests|docs|spec)\//.test(f) && !isTest(f))
  const code = files.filter((f) => /\.([cm]?[jt]s|[jt]sx)$/.test(f)), pages = files.filter((f) => /\.(html|css|svg)$/.test(f))
  const data = files.filter((f) => /\.(json|webmanifest|txt)$/.test(f) && f.includes('/')) // the root holds configuration
  for (const name of ['model', 'source-kit', 'engine', 'motion', 'server', 'viewer']) assert.ok(code.some((f) => f.startsWith(`packages/${name}/src/`)), `${name} was read`)
  assert.ok(code.some((f) => f.startsWith('sources/')), 'sources were read')
  for (const file of code) assert.ok(areaOf(file) === 'tools' || MAY_IMPORT[areaOf(file)], `${file} is in a package the rules know`)
  const found = [...checkCode(programFor(code), code), ...pages.flatMap((f) => checkPage(f, readFileSync(join(root, f), 'utf8'))), ...data.flatMap((f) => checkData(f, readFileSync(join(root, f), 'utf8')))]
  assert.deepEqual(lines(found), [])
  check.sample(code.length + pages.length + data.length)
})

acceptance('PUB-3', 'the viewer gets only the pure helpers from the engine', { samples: 9 }, (check) => {
  const manifest = JSON.parse(readFileSync(join(root, 'packages/engine/package.json'), 'utf8')) as { exports: Record<string, string> }
  assert.deepEqual(manifest.exports, { '.': './src/index.ts', './shared': './shared.ts' })
  const source = ts.createSourceFile('shared.ts', readFileSync(join(root, 'packages/engine/shared.ts'), 'utf8'), ts.ScriptTarget.ES2024, true)
  for (const statement of source.statements) {
    assert.ok(ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier), `only passes things on: ${statement.getText(source)}`)
    const from = statement.moduleSpecifier.text, names = statement.exportClause && ts.isNamedExports(statement.exportClause) ? statement.exportClause.elements.map((e) => e.getText(source)) : undefined
    // The name of an airline decides nothing: docs/ARCHITECTURE.md gives it to the viewer too.
    assert.ok(SHARED.includes(from) || (from === './src/airlines.ts' && names?.join() === 'airlineOf'), `${from} is not a pure helper`)
    check.sample()
  }
  // A helper that passes on a rule from the file next to it would let the viewer decide a status after all.
  for (const path of SHARED) {
    const helper = ts.createSourceFile(path, readFileSync(join(root, 'packages/engine', path), 'utf8'), ts.ScriptTarget.ES2024, true)
    const passedOn = helper.statements.filter((s) => ts.isExportDeclaration(s) && s.moduleSpecifier && !s.isTypeOnly)
    assert.deepEqual(passedOn.map((s) => s.getText(helper)), [], `${path} exports only what is written in it`)
    check.sample()
  }
})

acceptance('PUB-3', 'no dependency beyond those in section 5', { samples: 8 }, (check) => {
  const files = repositoryFiles().filter((f) => /(^|\/)package\.json$/.test(f) && !f.startsWith('tests/'))
  const development = ['typescript', 'esbuild', 'playwright', 'ajv', 'ts-json-schema-generator', '@types/node']
  for (const file of files) {
    const manifest = JSON.parse(readFileSync(join(root, file), 'utf8')) as Record<string, Record<string, string> | undefined>
    const needs = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies }
    for (const [name, version] of Object.entries(needs)) {
      check.sample()
      if (name === 'cesium') assert.equal(version, '1.148.1', `${file}: cesium is exactly 1.148.1`)
      else assert.match(name, /^@msp-live\//, `${file} needs ${name}`)
    }
    for (const [name, version] of Object.entries(manifest.devDependencies ?? {})) {
      check.sample()
      assert.ok(development.includes(name), `${file} needs ${name}`)
      assert.match(version, /^\d+\.\d+\.\d+$/, `${file}: ${name} has a fixed version`)
      if (name === 'playwright') assert.equal(version, '1.66.0')
    }
  }
})

// The code is clean while this is written, so a check that sees nothing would pass as well. Each line here breaks one rule.
const WRONG: [file: string, rule: string, code: string][] = [
  ['sources/zz-a/index.ts', 'imports', "import { createEngine } from '@msp-live/engine'; export default createEngine"],
  ['sources/zz-b/index.ts', 'imports', "import { readFileSync } from 'node:fs'; export default readFileSync"],
  ['sources/zz-c/index.ts', 'imports', "import { readReadsb } from '../../packages/source-kit/src/index.ts'; export default readReadsb"],
  ['sources/zz-d/index.ts', 'imports', "export { default } from '../zz-c/index.ts'"],
  ['sources/zz-e/index.ts', 'network', "export default { poll: async () => (await fetch('/x')).json() }"],
  ['sources/zz-f/index.ts', 'real clock', 'export default { poll: () => new Promise((done) => setTimeout(done, 5)) }'],
  ['sources/zz-g/index.ts', 'real clock', 'export default { poll: () => Date.now() }'],
  ['sources/zz-h/index.ts', 'outside world', 'export default process.env.KEY'],
  ['packages/engine/src/zz-a.ts', 'imports', "import { readFileSync } from 'fs'; export const a = readFileSync"],
  ['packages/engine/src/zz-b.ts', 'imports', "import type { App } from '@msp-live/server'; export type A = App"],
  ['packages/engine/src/zz-c.ts', 'imports', "export const a = () => import('cesium')"],
  ['packages/engine/src/zz-d.ts', 'imports', "export type A = import('@msp-live/source-kit').Scenario"],
  ['packages/engine/src/zz-e.ts', 'real clock', 'export const a = () => Date.now()'],
  ['packages/engine/src/zz-f.ts', 'real clock', 'export const a = () => new Date().getHours()'],
  ['packages/engine/src/zz-g.ts', 'outside world', 'export const a = () => performance.now()'],
  ['packages/engine/src/zz-h.ts', 'outside world', 'export const a = () => globalThis.fetch'],
  ['packages/engine/src/zz-i.ts', 'airport value', 'export const field = { elevationFt: 841 }'],
  ['packages/engine/src/zz-j.ts', 'airport value', 'export const field = { lat: 44.8848, lon: -93.2223 }'],
  ['packages/engine/src/zz-k.ts', 'airport value', "export const isOurs = (runway: string) => runway === '30L'"],
  ['packages/engine/src/zz-l.ts', 'airport value', "export const nearby = ['STP']"],
  ['packages/engine/src/zz-m.ts', 'source or map id', "export const trusted = (source: string) => source === 'msp-board'"],
  ['packages/motion/src/zz-a.ts', 'imports', "import { createEngine } from '@msp-live/engine'; export const a = createEngine"],
  ['packages/motion/src/zz-b.ts', 'outside world', 'export const a = () => document.title'],
  ['packages/motion/src/zz-c.ts', 'outside world', 'export const a = (fn: () => void) => setTimeout(fn, 1)'],
  ['packages/motion/src/zz-d.ts', 'randomness', 'export const a = () => Math.random()'],
  ['packages/model/src/zz-a.ts', 'imports', "import type { Track } from '@msp-live/engine'; export type A = Track"],
  ['packages/model/src/zz-b.ts', 'outside world', 'export const a = () => localStorage.length'],
  ['packages/model/src/zz-c.ts', 'imports', "export * from '../../../spec/contracts.examples.ts'"],
  ['packages/server/src/zz-a.ts', 'imports', "import { createStore } from '@msp-live/viewer'; export const a = createStore"],
  ['packages/server/src/zz-b.ts', 'imports', "import source from '../../../sources/simulator/index.ts'; export const a = source"],
  ['packages/server/src/zz-c.ts', 'real clock', "import { readFile } from 'node:fs/promises'; export const a = readFile"],
  ['packages/server/src/zz-d.ts', 'real clock', "import { promises } from 'node:fs'; export const a = promises"],
  ['packages/server/src/zz-e.ts', 'real clock', "import * as fs from 'node:fs'; export const a = fs.promises.readFile"],
  ['packages/server/src/zz-f.ts', 'real clock', "import { gzip } from 'node:zlib'; export const a = gzip"],
  ['packages/server/src/zz-g.ts', 'real clock', 'export const a = (fn: () => void) => { setTimeout(fn, 1) }'],
  ['packages/server/src/zz-h.ts', 'real clock', 'export const a = () => AbortSignal.timeout(3000)'],
  ['packages/server/src/zz-i.ts', 'network', "export const a = () => fetch('http://127.0.0.1')"],
  ['packages/server/src/zz-j.ts', 'network', "import { createServer } from 'node:http'; export const a = createServer"],
  ['packages/server/src/zz-k.ts', 'disk', "import { writeFileSync } from 'node:fs'; export const a = writeFileSync"],
  ['packages/server/src/zz-l.ts', 'source or map id', "export const a = (id: string) => id === 'adsb-lol'"],
  ['packages/server/src/zz-m.ts', 'source or map id', "export const a = (map: { id: string }) => map.id === 'plain'"],
  ['packages/viewer/src/zz-l.ts', 'source or map id', "export const a = (mapId: string) => { switch (mapId) { case 'plain': return 1; default: return 0 } }"],
  ['packages/server/src/zz-n.ts', 'airport value', "export const zone = 'America/Chicago'"],
  ['packages/viewer/src/zz-a.ts', 'imports', "import { createApp } from '@msp-live/server'; export const a = createApp"],
  ['packages/viewer/src/zz-b.ts', 'imports', "import { createEngine } from '@msp-live/engine'; export const a = createEngine"],
  ['packages/viewer/src/zz-c.ts', 'imports', "import { createEngine } from '../../engine/src/index.ts'; export const a = createEngine"],
  ['packages/viewer/src/zz-d.ts', 'network', "export const a = () => fetch('/api/v1/flights')"],
  ['packages/viewer/src/zz-e.ts', 'network', "export const a = 'https://datis.example/api/'"],
  ['packages/viewer/src/zz-f.ts', 'network', "export const a = () => new WebSocket('/x')"],
  ['packages/viewer/src/zz-g.ts', 'no Cesium flights', 'export const a = (camera: { flyTo(): void }) => camera.flyTo()'],
  ['packages/viewer/src/zz-h.ts', 'no Cesium flights', "export const a = (viewer: Record<string, () => void>) => viewer['zoomTo']?.()"],
  ['packages/viewer/src/zz-i.ts', 'source or map id', 'export const tint = { esri: 0.8 }'],
  ['packages/viewer/src/zz-j.ts', 'airport value', 'export const title = (n: number) => `MSP Live (${n})`'],
  ['tools/zz-a.ts', 'airport value', "import 'node:fs'; export const a = 'KMSP'"],
  ['packages/viewer/src/zz-k.js', 'imports', "import x from '@msp-live/server'; export default x"],
  // Found by trying faults that the first version of this check let through.
  ['packages/engine/src/zz-n.ts', 'imports', "export type A = Array<import('@msp-live/server').App>"],
  ['packages/engine/src/zz-o.ts', 'imports', "export const a = (x: { b?: typeof import('node:fs') }) => x"],
  ['packages/engine/src/zz-p.ts', 'source or map id', "export type Trusted = 'adsb-fi' | 'other'"],
  ['packages/engine/src/zz-q.ts', 'real clock', 'export const a = () => { const { now } = Date; return now() }'],
  ['packages/engine/src/zz-r.ts', 'real clock', "export const a = () => Date['now']()"],
  ['packages/engine/src/zz-s.ts', 'randomness', 'export const a = () => { const { random } = Math; return random() }'],
  ['packages/engine/src/zz-t.ts', 'airport value', 'export const fieldM = 256.3'],
  ['packages/engine/src/zz-u.ts', 'airport value', "export const a = 'Landing on 30L'"],
  ['packages/engine/src/zz-v.ts', 'airport value', "export const a = '44.88,-93.22'"],
  ['packages/engine/src/zz-w.ts', 'airport value', "export const a = 'Gates at Terminal 1'"],
  ['packages/engine/src/zz-x.ts', 'real clock', 'export const a = (d = new Date) => d'],
  ['packages/server/src/zz-o.ts', 'disk', "import * as fs from 'node:fs'; export const a = () => { const { writeFileSync } = fs; return writeFileSync }"],
  ['packages/server/src/zz-p.ts', 'disk', "import fs from 'node:fs'; export const a = fs['rmSync']"],
  ['packages/server/src/zz-q.ts', 'real clock', 'export const a = () => process.hrtime.bigint()'],
  ['packages/server/src/zz-r.ts', 'real clock', "import { setTimeout as wait } from 'node:timers/promises'; export const a = wait"],
  ['packages/viewer/src/zz-m.ts', 'network', "export const a = () => navigator.sendBeacon('/x')"],
  ['packages/viewer/src/zz-n.ts', 'network', "export const a = '//cdn.example/x.js'"],
  ['packages/viewer/src/zz-o.ts', 'imports', "export type A = Partial<import('@msp-live/engine').Track>"],
]
const RIGHT: [file: string, code: string][] = [
  ['sources/zz-ok/index.ts', "import { defineSource } from '@msp-live/source-kit'\nimport type { Batch, SourceContext } from '@msp-live/model'\nimport { path } from './path.ts'\n"
    + 'export default { a: defineSource, async poll({ fetch, now }: SourceContext): Promise<Batch> { await fetch(new URL(path).href); return { readAt: now() } } }'],
  ['sources/zz-ok/path.ts', "export const path = 'https://provider.example/v2'"],
  ['packages/engine/src/zz-ok.ts', '// MSP, 30L and adsb-fi in a comment say where a number comes from. Date.now() too.\n'
    + 'export const a = (now: number) => new Date(now).toISOString()\nexport const b = (timer: { setTimeout: number }) => timer.setTimeout\n'
    + 'export const c = (pack: { simulator: number }, fetch: () => number) => pack.simulator + fetch()\nexport const d = [84.1, 2290, 45, 93.5]'],
  ['packages/viewer/src/zz-ok.ts', "import { airlineOf } from '@msp-live/engine/shared'\nexport const a = [airlineOf, document, 'http://www.w3.org/2000/svg', 'text/plain', 'Departure', 'https://']"],
  ['packages/server/src/zz-ok.ts', "import { gzipSync } from 'node:zlib'\nimport { readFileSync } from 'node:fs'\nexport const a = [gzipSync, readFileSync, process.platform]\nexport const b = (path: string) => import(path)"],
]

acceptance('PUB-3', 'the check finds one invented violation of each rule, and nothing in good code', { samples: WRONG.length + RIGHT.length, timeoutMs: 180_000 }, (check) => {
  const invented = Object.fromEntries([...WRONG.map(([file, , code]) => [file, code]), ...RIGHT])
  const files = Object.keys(invented), found = checkCode(programFor(files, invented), files)
  for (const [file, rule] of WRONG) {
    assert.ok(found.some((f) => f.file.startsWith(`${file}:`) && f.rule === rule), `${rule} in ${file}: ${invented[file]}`)
    check.sample()
  }
  for (const [file] of RIGHT) {
    assert.deepEqual(lines(found.filter((f) => f.file.startsWith(`${file}:`))), [])
    check.sample()
  }
})

acceptance('PUB-3', 'the check reads pages and style sheets', { samples: 8 }, (check) => {
  const wrong: [rule: string, text: string][] = [
    ['network', '<script src="https://cdn.example/x.js"></script>'], ['network', '<link rel="stylesheet" href="//cdn.example/x.css">'],
    ['network', "body { background: url('https://img.example/a.png') }"], ['network', '@import "https://fonts.example/a.css";'],
    ['inline script', '<script>go()</script>'], ['airport value', '<title>MSP Live</title>'], ['source or map id', '<body class="usgs">'],
  ]
  for (const [rule, text] of wrong) { assert.ok(checkPage('x.html', text).some((f) => f.rule === rule), text); check.sample() }
  assert.equal(checkData('x.json', '{ "place": "Minneapolis" }').length, 1)
  assert.deepEqual(checkData('x.json', '{ "name": "@msp-live/model" }'), [])
  assert.deepEqual(checkPage('x.html', '<!-- MSP --><script type="module" src="/main.js"></script><a href="https://www.openstreetmap.org/copyright">Map</a>'), [])
  check.sample()
})
