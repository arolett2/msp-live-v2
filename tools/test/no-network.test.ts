import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repositoryRoot, temporaryFolder } from '../../tests/harness/folders.ts'
import { readResults, runProgram, testEnvironment } from '../acceptance-run.ts'

// 192.0.2.0/24 and .invalid belong to nobody, so nothing is reached even if the wall fails.
const CASES: Record<string, string> = {
  fetch: `await fetch('http://192.0.2.1/')`,
  'fetch by name': `await fetch('https://nowhere.invalid/')`,
  socket: `net.connect(80, '192.0.2.1')`,
  'socket with options': `net.connect({ host: '192.0.2.1', port: 80 })`,
  tls: `tls.connect(443, '192.0.2.1')`,
  http: `http.get('http://192.0.2.1/')`,
  http2: `http2.connect('http://192.0.2.1/')`,
  udp: `dgram.createSocket('udp4').send('x', 9, '192.0.2.1')`,
  'udp connected': `dgram.createSocket('udp4').connect(9, '192.0.2.1')`,
  lookup: `lookup('nowhere.invalid', () => {})`,
  'promised lookup': `await dns.promises.lookup('nowhere.invalid')`,
  resolve: `dns.resolve4('nowhere.invalid', () => {})`,
  'name of a number': `dns.lookupService('192.0.2.1', 80, () => {})`,
  resolver: `new dns.Resolver().resolve4('nowhere.invalid', () => {})`,
  'promised resolver': `await new dns.promises.Resolver().resolve4('nowhere.invalid')`,
  'child with its own environment': `spawnSync(process.execPath, ['-e', CHILD], { env: {} }); throw new Error('blocked, by its exit code')`,
  'child, not waited for': `await new Promise((done) => spawn(process.execPath, ['-e', CHILD], { env: {} }).on('exit', done)); throw new Error('blocked, by its exit code')`,
  worker: `await new Promise((done) => new Worker(new URL('./worker.mjs', import.meta.url), { execArgv: [] }).on('exit', done)); throw new Error('blocked, in its thread')`,
}

test('nothing leaves this computer, from children and workers neither, and every attempt is on record', async () => {
  const folder = temporaryFolder('network')
  const results = join(folder, 'results.jsonl')
  const child = `fetch('http://192.0.2.1/').catch(() => {})`
  writeFileSync(join(folder, 'worker.mjs'), child)
  writeFileSync(join(folder, 'main.mjs'), `
import { spawn, spawnSync } from 'node:child_process'
import dgram from 'node:dgram'
import dns, { lookup } from 'node:dns'
import http from 'node:http'
import http2 from 'node:http2'
import net from 'node:net'
import tls from 'node:tls'
import { Worker } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
const CHILD = ${JSON.stringify(child)}
const count = () => { try { return readFileSync(process.env.MSP_RESULTS, 'utf8').split('\\n').length - 1 } catch { return 0 } }
const say = []
async function attempt(name, run) {
  const before = count()
  let message = 'NOT BLOCKED'
  try { await run() } catch (error) { message = error.cause?.message ?? error.message }
  say.push([name, /blocked/.test(message) && count() === before + 1])
}
${Object.entries(CASES).map(([name, code]) => `await attempt(${JSON.stringify(name)}, async () => { ${code} })`).join('\n')}
const server = http.createServer((_, reply) => reply.end('here')).listen(0, '127.0.0.1')
await new Promise((done) => server.on('listening', done))
for (const host of ['127.0.0.1', 'localhost']) say.push([host, await (await fetch(\`http://\${host}:\${server.address().port}/\`)).text() === 'here'])
const refused = await new Promise((done) => net.createServer().on('error', done).listen(0, '192.0.2.1'))
say.push(['listening on a number', refused.code === 'EADDRNOTAVAIL'])
console.log('SAID' + JSON.stringify(say))
process.exit(0)`)
  const { code, output } = await runProgram(process.execPath, [join(folder, 'main.mjs')], { cwd: repositoryRoot, env: testEnvironment(repositoryRoot, { MSP_RESULTS: results }) })
  const said = JSON.parse(/^SAID(.*)$/m.exec(output)?.[1] ?? assert.fail(output)) as [string, boolean][]
  assert.deepEqual(said.filter(([, right]) => !right), [])
  assert.equal(said.length, Object.keys(CASES).length + 3)
  assert.equal(readResults(results).blocked.length, Object.keys(CASES).length)
  assert.equal(code, 1, 'an attempt that was caught still fails the process')
})
