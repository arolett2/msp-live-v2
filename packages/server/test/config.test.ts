import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CONFIG, StartupError, loadConfig } from '@msp-live/server'

const load = (file: unknown, env = {}) => loadConfig(JSON.stringify(file), env)
const refused = (file: unknown, message: RegExp) => assert.throws(() => load(file), (error) => error instanceof StartupError && message.test(error.message), String(message))

test('no file and no variables give the defaults, in an object of their own', () => {
  const { config, devMode } = loadConfig(undefined, {})
  assert.deepEqual(config, DEFAULT_CONFIG)
  assert.equal(devMode, false)
  config.server.allowedHosts.push('changed'); config.history.maxMb = 1; config.sources['x'] = {}
  assert.deepEqual(loadConfig(undefined, {}).config, DEFAULT_CONFIG)
  assert.deepEqual(DEFAULT_CONFIG.server.allowedHosts, [])
})

test('the file wins over the defaults, field by field', () => {
  const { config } = load({
    airport: 'testfield', server: { allowedHosts: ['tower.example'] }, history: { maxMb: 20 }, map: 'plain', merge: { holdMaxMs: 0 },
    sources: { a: { enabled: false, url: 'http://receiver.example/', every: 5 } }, priority: { positions: ['a'] },
  })
  assert.deepEqual(config, {
    airport: 'testfield', server: { port: 5500, bind: '127.0.0.1', allowedHosts: ['tower.example'] },
    history: { ...DEFAULT_CONFIG.history, maxMb: 20 }, map: 'plain', merge: { holdMaxMs: 0 },
    sources: { a: { enabled: false, url: 'http://receiver.example/', every: 5 } }, priority: { positions: ['a'] },
  })
})

test('each variable wins over the file', () => {
  const file = { server: { port: 1, bind: '::1', allowedHosts: ['file'] }, history: { enabled: true, dir: 'file', maxMb: 1, recordWhenIdle: true } }
  const { config, devMode } = load(file, {
    PORT: '0', BIND: '0.0.0.0', ALLOWED_HOSTS: 'one, two,', HISTORY: '0', HISTORY_DIR: 'variable', HISTORY_MAX_MB: '2.5', RECORD: '0', DEV_MODE: '1',
  })
  assert.deepEqual(config.server, { port: 0, bind: '0.0.0.0', allowedHosts: ['one', 'two'] })
  assert.deepEqual(config.history, { enabled: false, dir: 'variable', maxMb: 2.5, recordWhenIdle: false })
  assert.equal(devMode, true)
  assert.equal(load({ history: { enabled: false, recordWhenIdle: false } }, { HISTORY: '1', RECORD: '1' }).config.history.enabled, true)
  assert.deepEqual(load(file, { PORT: '', BIND: ' ', HISTORY: '' }).config.server, file.server)
})

test('a bad variable is named', () => {
  for (const [name, value] of [['PORT', 'http'], ['PORT', '65536'], ['PORT', '80.5'], ['PORT', '-1'], ['HISTORY', 'off'], ['RECORD', 'false'],
    ['DEV_MODE', 'yes'], ['HISTORY_MAX_MB', '0'], ['HISTORY_MAX_MB', 'big']] as const) {
    assert.throws(() => loadConfig(undefined, { [name]: value }), (error) => error instanceof StartupError && error.message.includes(name) && error.message.includes(value))
  }
})

test('an unknown setting is named by its path', () => {
  refused({ port: 1 }, /"port"/)
  refused({ server: { prot: 1 } }, /"server\.prot".*port, bind, allowedHosts/)
  refused({ merge: { x: 1 } }, /"merge\.x"/)
  refused({ priority: { position: [] } }, /"priority\.position"/)
  refused({ toString: 1 }, /"toString"/)
  assert.throws(() => loadConfig('{"__proto__": {"airport": "x"}}', {}), /__proto__/)
})

test('a wrong type is named by its path', () => {
  refused([], /settings file/)
  refused(null, /settings file/)
  refused({ server: null }, /"server"/)
  for (const port of ['5500', 1.5, -1, 65536, null]) refused({ server: { port } }, /"server\.port"/)
  refused({ server: { bind: '' } }, /"server\.bind"/)
  refused({ server: { allowedHosts: 'a' } }, /"server\.allowedHosts"/)
  refused({ history: { enabled: 0 } }, /"history\.enabled"/)
  refused({ history: { maxMb: 0 } }, /"history\.maxMb"/)
  refused({ merge: { holdMaxMs: -1 } }, /"merge\.holdMaxMs"/)
  refused({ priority: { route: [1] } }, /"priority\.route"/)
  refused({ sources: { a: true } }, /"sources\.a"/)
  refused({ sources: { a: { enabled: 'yes' } } }, /"sources\.a\.enabled"/)
  refused({ sources: { a: { url: null } } }, /"sources\.a\.url"/)
  refused({ sources: { a: { list: [] } } }, /"sources\.a\.list"/)
  for (const airport of ['../secret', '', 'a/b', '.']) refused({ airport }, /"airport"/)
  refused({ map: '..' }, /"map"/)
})

test('bad JSON is said plainly, and a byte order mark is accepted', () => {
  assert.throws(() => loadConfig('{ "airport": ', {}), (error) => error instanceof StartupError && /not valid JSON/.test(error.message))
  assert.throws(() => loadConfig('', {}), StartupError)
  assert.equal(loadConfig('\uFEFF{"airport":"testfield"}', {}).config.airport, 'testfield')
})
