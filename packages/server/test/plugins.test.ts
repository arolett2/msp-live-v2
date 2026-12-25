import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { PollSource, Source } from '@msp-live/model'
import { StartupError, configureSources, findSources, isMadeUp, loadConfig, whyOff } from '@msp-live/server'
import type { ConfiguredSource, Env } from '@msp-live/server'

const dir = mkdtempSync(join(tmpdir(), 'msp-plugins-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let made = 0
// A new folder each time: Node keeps a module it has loaded for as long as it runs.
function plugins(files: Record<string, string>): string {
  const place = join(dir, String(made++))
  mkdirSync(place)
  for (const [name, code] of Object.entries(files)) { mkdirSync(join(place, name)); writeFileSync(join(place, name, 'index.ts'), code) }
  return place
}
const refused = (error: unknown, ...words: string[]): true => {
  assert.ok(error instanceof StartupError, String(error))
  for (const word of words) assert.ok(error.message.includes(word), `"${error.message}" names ${word}`)
  return true
}

const declared = {
  interfaceVersion: 1, id: 'one', name: 'One', provides: ['positions'], mode: 'poll', intervalMs: 1000,
  limits: { minRequestGapMs: 0, maxConcurrent: 1, timeoutMs: 1000 }, terms: { attribution: '', use: 'any', mayRecord: true, mayRedistribute: true },
}
const code = (change: object, call = 'poll: async () => ({})'): string => `export default { ...${JSON.stringify({ ...declared, ...change })}, ${call} }`

test('findSources reads each folder with an index.ts, in order, and takes createScenario along', async () => {
  const first = plugins({ b: code({ id: 'b' }), a: `${code({ id: 'a' })}\nexport const createScenario = () => 'made'` })
  mkdirSync(join(first, 'visuals')); writeFileSync(join(first, 'notes.json'), '{}')
  const second = plugins({ c: code({ id: 'c' }) }), found = await findSources([first, join(dir, 'none'), second])
  assert.deepEqual(found.map((f) => [f.folder, f.source.id, typeof f.createScenario]), [[join(first, 'a'), 'a', 'function'], [join(first, 'b'), 'b', 'undefined'], [join(second, 'c'), 'c', 'undefined']])
})

test('a declaration that would misbehave later is refused at the start, with the folder and the field', async () => {
  const { limits, terms } = declared
  const wrong: [object, string, string?][] = [
    [{ id: 'Not_An_Id' }, '"id"'], [{ name: '' }, '"name"'], [{ provides: [] }, '"provides"'], [{ provides: ['toString'] }, '"provides"'], [{ provides: 'positions' }, '"provides"'],
    [{ limits: { ...limits, timeoutMs: undefined } }, '"limits"'], [{ limits: { ...limits, minRequestGapMs: '5' } }, '"limits"'], [{ limits: { ...limits, maxConcurrent: 0 } }, '"limits"'], [{ limits: { ...limits, perDay: 'x' } }, '"limits"'],
    [{ terms: { ...terms, mayRecord: undefined } }, '"terms"'], [{ terms: { ...terms, use: 'free' } }, '"terms"'],
    [{ config: { a: { type: 'text' } } }, '"a"'], [{ config: { a: { type: 'secret' } } }, '"a"'], [{ config: 1 }, '"config"'],
    [{ mode: 'pull' }, '"mode"'], [{ intervalMs: 0 }, 'intervalMs'], [{}, 'poll()', 'fetch: 1'], [{ mode: 'stream' }, 'stream()'], [{ mode: 'lookup', cache: { foundMs: 1 } }, 'cache', 'lookup: async () => ({})'],
  ]
  for (const [change, word, call] of wrong) {
    const place = plugins({ broken: code(change, call) })
    await assert.rejects(findSources([place]), (error) => refused(error, join(place, 'broken'), word))
  }
  await assert.rejects(findSources([plugins({ thrower: 'throw new Error("at once")' })]), (error) => refused(error, 'thrower', 'at once'))
  for (const [change, call] of [[{ mode: 'stream' }, 'stream: async () => {}'], [{ mode: 'lookup', provides: ['route'], cache: { foundMs: 1, unknownMs: 1, errorMs: 0 } }, 'lookup: async () => ({})']] as const) {
    assert.equal((await findSources([plugins({ good: code(change, call) })])).length, 1)
  }
  // Another version may look different: configureSources names the version.
  const old = await findSources([plugins({ old: 'export default { id: "old", interfaceVersion: 0 }' })])
  assert.throws(() => configureSources(old, loadConfig(undefined, {}).config, {}), (error) => refused(error, 'old', 'version 0'))
})

const source = (id: string, change: Partial<PollSource> = {}): Source => ({ ...declared, id, poll: async () => ({}), ...change } as PollSource)
const configure = (sources: Source[], settings: object = {}, env: Env = {}): ConfiguredSource[] =>
  configureSources(sources.map((s) => ({ folder: `folder/${s.id}`, source: s })), loadConfig(JSON.stringify(settings), {}).config, env)
const needy = source('needy', { config: {
  address: { type: 'url', required: true }, every: { type: 'number', default: 0 }, loud: { type: 'boolean', default: false }, word: { type: 'string' }, key: { type: 'secret', env: 'NEEDY_KEY', required: true },
} })

test('settings, defaults and secrets are joined; what is missing is absent', () => {
  const [full] = configure([needy], { sources: { needy: { address: 'http://192.0.2.1:8080/data', loud: true, standby: true } } }, { NEEDY_KEY: ' k-1\n' })
  assert.deepEqual([full!.enabled, full!.standby, full!.partial, full!.config, full!.secrets], [true, true, false, { address: 'http://192.0.2.1:8080/data', every: 0, loud: true, key: 'k-1' }, ['k-1']])
  const [bare] = configure([needy], {}, { NEEDY_KEY: '  ' })
  assert.deepEqual([bare!.enabled, bare!.config, bare!.secrets], [false, { every: 0, loud: false }, []])
})

test('a wrong setting is refused by its path, and its value is never repeated', () => {
  const env = { NEEDY_KEY: 'k' }
  for (const [name, value] of [['address', 'ftp://192.0.2.1/x-value'], ['address', 'http://me:x-value@192.0.2.1/'], ['address', 5], ['every', 'x-value'], ['loud', 'x-value'], ['word', ''], ['key', 'x-value'], ['toString', 'x-value']] as const) {
    assert.throws(() => configure([needy], { sources: { needy: { [name]: value } } }, env), (error) => refused(error, `sources.needy.${name}`) && !(error as Error).message.includes('x-value'))
  }
  assert.throws(() => configure([needy], { sources: { needy: { enabled: true } } }), (error) => refused(error, '"address"', 'NEEDY_KEY'))
  assert.throws(() => configure([source('real')], { sources: { toString: {} } }), (error) => refused(error, 'toString', 'real'))
  assert.throws(() => configure([source('real')], { priority: { weather: ['ghost'] } }), (error) => refused(error, 'priority.weather', 'ghost'))
  assert.throws(() => configureSources([{ folder: 'x/a', source: source('twin') }, { folder: 'y/b', source: source('twin') }], loadConfig(undefined, {}).config, {}), (error) => refused(error, 'x/a', 'y/b'))
})

test('a source with a "perDay" setting of its own can be given another daily limit', () => {
  const limits = { ...declared.limits, perDay: 500 }, made = source('counted', { limits, config: { perDay: { type: 'number' }, key: { type: 'secret', env: 'COUNTED_KEY' } } })
  const perDay = (settings: object, env: Env = { COUNTED_KEY: 'k' }): unknown => configure([made], { sources: { counted: settings } }, env)[0]!.source.limits.perDay
  assert.deepEqual([perDay({}), perDay({ perDay: 1000 }), perDay({ perDay: 1 })], [500, 1000, 1])
  assert.equal(made.limits.perDay, 500, 'the plugin itself is left as it was')
  for (const wrong of [0, -5, 2.5]) assert.throws(() => perDay({ perDay: wrong }), (error) => refused(error, 'sources.counted.perDay', 'whole number'))
  // The key is given at each start and the number stands in a file, so the key is the one that gets forgotten.
  assert.deepEqual([perDay({ perDay: 500 }, {}), perDay({ perDay: 9 }, {}), perDay({ perDay: 501, enabled: false }, {})], [500, 9, 501])
  assert.throws(() => perDay({ perDay: 501 }, { COUNTED_KEY: ' ' }), (error) => refused(error, 'sources.counted.perDay', '500', 'COUNTED_KEY'))
  // Without that field it is a setting that nobody knows, as before.
  assert.throws(() => configure([source('plain', { limits })], { sources: { plain: { perDay: 9 } } }), (error) => refused(error, 'sources.plain.perDay'))
})

test('made-up positions run alone; other kinds may run beside them', () => {
  const madeUp = source('madeup', { simulated: true }), real = source('real'), weather = source('weather', { provides: ['weather'] })
  const on = { madeup: { enabled: true } }
  assert.throws(() => configure([madeUp, real, weather], { sources: on }), (error) => refused(error, 'madeup', 'real') && !(error as Error).message.includes('weather'))
  assert.equal(isMadeUp(configure([madeUp, real, weather], { sources: { ...on, real: { enabled: false } } })), true)
  assert.equal(isMadeUp(configure([madeUp, real])), false)
})

test('whyOff gives the one thing that keeps a source off', () => {
  const why = (one: Source, settings: Record<string, boolean | string> = {}) => { const sources = { [one.id]: settings }; return whyOff(configure([one], { sources })[0]!, sources) }
  assert.equal(why(source('plain')), undefined)
  assert.match(why(source('plain'), { enabled: false })!, /settings/)
  assert.match(why(needy)!, /address.*NEEDY_KEY/)
  assert.match(why(needy, { address: 'http://192.0.2.1/' })!, /^it has no "key"/)
  assert.match(why(source('madeup', { simulated: true }))!, /--simulate/)
  assert.match(why(source('doubtful', { terms: { ...declared.terms, use: 'unconfirmed' } }))!, /terms/)
})
