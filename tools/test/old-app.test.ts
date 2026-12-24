// The old app is not in this repository, so a small server of the same shape stands in for it.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { oldAppFile, startOldApp } from '../../tests/harness/old-app.ts'

const SERVER = `
import { createServer } from 'node:http'
import { existsSync, realpathSync } from 'node:fs'
import value from 'a-package'
const { PORT, BOARD, RECORD, FEED_URLS, HISTORY_DIR, HISTORY } = process.env
if (process.env.FEED_URLS.endsWith('/outside')) await fetch('http://provider.example/').catch(() => {})
createServer((_, reply) => reply.end(JSON.stringify({ PORT, BOARD, RECORD, FEED_URLS, HISTORY_DIR, HISTORY, value, cwd: process.cwd(), data: existsSync('data'), git: existsSync('.git') })))
  .listen(Number(PORT), '127.0.0.1', () => console.log('MSP Live: http://localhost:' + PORT))
`
const before = { OLD_APP: process.env['OLD_APP'], HISTORY: process.env['HISTORY'], MSP_RESULTS: process.env['MSP_RESULTS'] }
let original: string
beforeEach(() => {
  original = mkdtempSync(join(tmpdir(), 'old-app-original-'))
  for (const folder of ['data', '.git', 'node_modules/a-package']) mkdirSync(join(original, folder), { recursive: true })
  writeFileSync(join(original, 'data/recording'), 'private')
  writeFileSync(join(original, 'node_modules/a-package/package.json'), '{ "name": "a-package", "type": "module", "main": "index.js" }')
  writeFileSync(join(original, 'node_modules/a-package/index.js'), 'export default 7')
  writeFileSync(join(original, 'server.mjs'), SERVER)
  Object.assign(process.env, { OLD_APP: original, HISTORY: '0' })
})
afterEach(() => {
  for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
  rmSync(original, { recursive: true, force: true })
})

test('the old app runs from a copy without its data, on a port of its own, and leaves nothing behind', async () => {
  const kept = readdirSync(original), [one, two] = await Promise.all([startOldApp({ feedUrl: 'http://127.0.0.1:1/ac' }), startOldApp({ feedUrl: 'http://127.0.0.1:1/ac' })])
  const said = await (await fetch(one.url)).json() as Record<string, unknown>
  assert.notEqual(one.url, two.url)
  assert.ok(![5400, 5461, 5471, 5500].includes(Number(said['PORT'])))
  assert.deepEqual([said['BOARD'], said['RECORD'], said['FEED_URLS'], said['HISTORY'], said['value']], ['0', '0', 'http://127.0.0.1:1/ac', undefined, 7])
  assert.deepEqual([said['data'], said['git']], [false, false])
  for (const path of [said['cwd'], said['HISTORY_DIR']]) assert.ok(String(path).startsWith(`${one.folder}/`), `${path} is in the temporary folder`)
  await one.close()
  await two.close()
  await assert.rejects(fetch(one.url), 'it has ended')
  assert.ok(!existsSync(one.folder) && !existsSync(two.folder))
  assert.deepEqual(readdirSync(original), kept, 'the original is as it was')
  assert.ok(existsSync(join(original, 'node_modules/a-package/index.js')), 'and so are its packages, which the copy only links to')
})
test('an old app that asks the internet is found out, and one that cannot start says why', async () => {
  delete process.env['MSP_RESULTS'] // the attempt below is made on purpose, so verify must not count it as one of this test's own
  const app = await startOldApp({ feedUrl: 'http://127.0.0.1:1/outside' })
  await assert.rejects(app.close(), /blocked.*provider\.example/)
  writeFileSync(join(original, 'server.mjs'), "throw new Error('broken on purpose')")
  await assert.rejects(startOldApp({ feedUrl: 'http://127.0.0.1:1/ac' }), /does not start[^]*broken on purpose/)
  delete process.env['OLD_APP']
  assert.throws(() => oldAppFile('x'), /OLD_APP is not set/)
  await assert.rejects(startOldApp({ feedUrl: '' }), /OLD_APP is not set/)
})
