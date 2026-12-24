import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import { connect } from 'node:net'
import { after, test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { brotliDecompressSync, createGunzip, gunzipSync } from 'node:zlib'
import { StartupError, listen } from '@msp-live/server'
import type { ApiRequest, ApiResponse, Handle, StreamSink } from '@msp-live/server'

const cleanups: (() => Promise<void>)[] = []
after(async () => { for (const cleanup of cleanups) await cleanup() })
async function serve(handle: Handle) {
  const server = await listen(handle, { port: 0, bind: '127.0.0.1' })
  cleanups.push(() => server.close())
  return server
}
interface Reply { status: number; headers: IncomingHttpHeaders; body: Buffer }
const ask = (port: number, options: { path?: string; method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<Reply>((resolve, reject) => {
  const request = httpRequest({ host: '127.0.0.1', port, path: options.path ?? '/', method: options.method ?? 'GET', headers: options.headers ?? {}, agent: false }, (response) => {
    const chunks: Buffer[] = []
    response.on('data', (chunk: Buffer) => chunks.push(chunk)).on('error', reject)
    response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }))
  })
  request.on('error', reject)
  request.end(options.body)
})
async function until(what: string, done: () => boolean): Promise<void> {
  for (let i = 0; i < 1000; i++) { if (done()) return; await new Promise((resolve) => setTimeout(resolve, 10)) }
  assert.fail(`never happened: ${what}`)
}

test('passes the request on exactly as sent, and sends the reply', async () => {
  const seen: ApiRequest[] = []
  const { port, url } = await serve(async (request) => { seen.push(request); return { status: 201, headers: { 'x-test': 'yes', 'cache-control': 'no-store' }, body: 'made' } })
  const reply = await ask(port, { path: '/a/%2e%2e/../b?x=%00', method: 'POST', headers: { 'X-Mixed': 'Case' }, body: 'text é' })
  assert.deepEqual([reply.status, reply.headers['x-test'], reply.body.toString()], [201, 'yes', 'made'])
  assert.deepEqual([seen[0]!.method, seen[0]!.target, seen[0]!.headers['x-mixed'], seen[0]!.body], ['POST', '/a/%2e%2e/../b?x=%00', 'Case', 'text é'])
  await ask(port)
  assert.equal('body' in seen[1]!, false)
  assert.equal(url, `http://localhost:${port}`)
})

test('refuses headers over 8 KB and a body over 4 KB, and takes what is just under', async () => {
  let calls = 0
  const { port } = await serve(async () => { calls++; return { status: 200, headers: { 'cache-control': 'no-store' }, body: 'ok' } })
  const errorCode = (reply: Reply): unknown => (JSON.parse(reply.body.toString()) as { error: { code: unknown } }).error.code
  assert.equal((await ask(port, { method: 'POST', body: 'x'.repeat(4096) })).status, 200)
  assert.equal((await ask(port, { headers: { 'x-long': 'x'.repeat(8000) } })).status, 200)
  assert.equal(calls, 2)
  for (const length of [4097, 3_000_000]) {
    const large = await ask(port, { method: 'POST', body: 'x'.repeat(length) })
    assert.deepEqual([large.status, errorCode(large)], [413, 'too-large'])
  }
  const headers = await ask(port, { headers: { 'x-long': 'x'.repeat(8192) } })
  assert.deepEqual([headers.status, errorCode(headers)], [431, 'too-large'])
  assert.equal((await ask(port, { headers: { 'x-long': 'x'.repeat(50_000) } })).status, 431)
  assert.equal(calls, 2)
})

test('a client that is still sending when Node refuses its request gets the reply, not a broken connection', async () => {
  const { port } = await serve(async () => ({ status: 200, headers: {}, body: 'ok' }))
  for (const [start, status] of [[`GET / HTTP/1.1\r\nhost: localhost\r\nx-long: ${'x'.repeat(50_000)}`, 431], ['nonsense\r\n\r\n', 400]] as const) {
    const said = await new Promise<string>((resolve, reject) => {
      let text = ''
      const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true })
      socket.on('error', reject).on('close', () => resolve(text)).pause()
      socket.write(start)
      setTimeout(() => {               // the server has long refused it
        socket.write('x'.repeat(200_000))
        setTimeout(() => { socket.on('data', (chunk) => { text += chunk }).resume().end() }, 100)
      }, 100)
    })
    assert.match(said, new RegExp(`^HTTP/1\\.1 ${status} `))
    assert.match(said, /"error":\{"code":"/)
  }
})

test('compresses text and models, not small or packed files, and obeys what the client accepts', async () => {
  const text = 'a line of text\n'.repeat(1000)
  const types: Record<string, string> = { '/page': 'text/html; charset=utf-8', '/model': 'model/gltf-binary', '/picture': 'image/jpeg', '/small': 'text/css', '/data': 'application/json' }
  const { port } = await serve(async ({ target }) => ({
    status: 200, headers: { 'content-type': types[target]!, 'cache-control': target === '/data' ? 'no-store' : 'no-cache' }, body: target === '/small' ? 'a{}' : text,
  }))
  const get = (path: string, encoding: string) => ask(port, { path, headers: { 'accept-encoding': encoding } })
  const page = await get('/page', 'gzip, deflate, br')
  assert.equal(page.headers['content-encoding'], 'br')
  assert.equal(brotliDecompressSync(page.body).toString(), text)
  assert.equal(Number(page.headers['content-length']), page.body.length)
  const again = await get('/page', 'br')
  assert.deepEqual(again.body, page.body)
  const zipped = await get('/model', 'gzip')
  assert.equal(zipped.headers['content-encoding'], 'gzip')
  assert.equal(gunzipSync(zipped.body).toString(), text)
  assert.equal((await get('/data', 'br, gzip')).headers['content-encoding'], 'gzip')
  for (const [path, encoding] of [['/picture', 'br, gzip'], ['/small', 'br, gzip'], ['/page', 'br;q=0, gzip;q=0.0'], ['/page', 'identity']] as const) {
    const plain = await get(path, encoding)
    assert.equal(plain.headers['content-encoding'], undefined, `${path} ${encoding}`)
    assert.equal(plain.body.toString(), path === '/small' ? 'a{}' : text)
  }
  const head = await ask(port, { path: '/page', method: 'HEAD', headers: { 'accept-encoding': 'br' } })
  assert.deepEqual([head.body.length, head.headers['content-length']], [0, page.headers['content-length']])
})

test('a file has an ETag, a repeat costs no body, and a changed file has another', async () => {
  let body = 'x'.repeat(2000), status = 200, cache = 'no-cache'
  const { port } = await serve(async () => ({ status, headers: { 'content-type': 'text/css', 'cache-control': cache }, body }))
  const etag = (await ask(port)).headers.etag!
  assert.ok(etag)
  for (const known of [etag, `"other", ${etag}`, etag.replace('W/', ''), '*']) {
    const repeat = await ask(port, { headers: { 'if-none-match': known, 'accept-encoding': 'br' } })
    assert.deepEqual([repeat.status, repeat.body.length, repeat.headers.etag, repeat.headers['cache-control']], [304, 0, etag, 'no-cache'], known)
  }
  body += 'y'
  const changed = await ask(port, { headers: { 'if-none-match': etag } })
  assert.deepEqual([changed.status, changed.body.length], [200, 2001])
  assert.notEqual(changed.headers.etag, etag)
  status = 404
  assert.equal((await ask(port)).headers.etag, undefined)
  status = 200; cache = 'no-store'
  assert.equal((await ask(port, { headers: { 'if-none-match': '*' } })).status, 200)
})

const streaming = (onOpen: (sink: StreamSink) => () => void): Handle => async (): Promise<ApiResponse> => ({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }, stream: onOpen })

for (const encoding of ['identity', 'gzip']) {
  test(`a stream delivers each message at once (${encoding}), and tells when the client leaves`, async () => {
    let sink: StreamSink | undefined, ended = 0
    const { port } = await serve(streaming((opened) => { sink = opened; opened.send('first\n'); return () => { ended++ } }))
    let text = ''
    const request = httpRequest({ host: '127.0.0.1', port, agent: false, headers: { 'accept-encoding': encoding } }, (response) => {
      assert.equal(response.headers['content-encoding'], encoding === 'gzip' ? 'gzip' : undefined)
      const plain = encoding === 'gzip' ? response.pipe(createGunzip()) : response
      plain.on('data', (chunk: Buffer) => { text += chunk })
      response.on('error', () => {})
    })
    request.on('error', () => {})
    request.end()
    await until('first', () => text === 'first\n')
    sink!.send('second\n')
    await until('second', () => text === 'first\nsecond\n')
    await until('nothing left behind', () => sink!.behindBytes() === 0)
    request.destroy()
    await until('the end', () => ended === 1)
    sink!.send('to nobody')
    sink!.close()
    assert.equal(ended, 1)
  })

  test(`a client that stops reading is seen to fall behind and can be cut off (${encoding})`, async () => {
    let sink: StreamSink | undefined, ended = 0
    const { port } = await serve(streaming((opened) => { sink = opened; return () => { ended++ } }))
    const socket = connect(port, '127.0.0.1')
    socket.on('error', () => {})
    socket.pause()
    socket.write(`GET / HTTP/1.1\r\nHost: localhost\r\nAccept-Encoding: ${encoding}\r\n\r\n`)
    await until('open', () => sink !== undefined)
    // Text that does not compress, or the client would never fall behind.
    for (let i = 0; i < 400 && sink!.behindBytes() < 2 ** 21; i++) {
      sink!.send(Buffer.from(crypto.getRandomValues(new Uint8Array(49_152))).toString('base64'))
      await new Promise((resolve) => setImmediate(resolve))
    }
    assert.ok(sink!.behindBytes() >= 2 ** 21)
    sink!.close()
    await until('cut off', () => ended === 1)
    socket.destroy()
  })
}

// Sends `text` and takes nothing of what comes back.
const silent = async (port: number, text: string) => {
  const socket = connect(port, '127.0.0.1')
  socket.on('error', () => {}).pause()
  await new Promise<void>((resolve) => { socket.write(text, () => resolve()) })
  return socket
}
const GET = 'GET / HTTP/1.1\r\nHost: localhost\r\n\r\n'
// More than the system takes by itself for a client that does not read.
const LARGE = Buffer.alloc(16 * 1024 * 1024, 1)

test('one connection has one reply under way, however much it asks for, and gets them in order', async () => {
  let asked = 0
  const { port } = await serve(async ({ target }) => { asked++; return { status: 200, headers: { 'cache-control': 'no-store' }, body: target === '/' ? LARGE : target } })
  const socket = await silent(port, GET.repeat(10))
  await until('asked', () => asked === 1)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(asked, 1)
  let bytes = 0
  socket.on('data', (chunk: Buffer) => { bytes += chunk.length }).resume()
  await until('all ten', () => bytes >= 10 * LARGE.length)
  assert.equal(asked, 10)
  socket.destroy()

  const short = connect(port, '127.0.0.1')
  let text = ''
  short.on('data', (chunk: Buffer) => { text += chunk }).write(['/a', '/b', '/c'].map((path) => GET.replace('/', path)).join(''))
  await until('three', () => text.includes('/c'))
  assert.deepEqual(text.match(/\/[abc]/g), ['/a', '/b', '/c'])
  short.destroy()

  const flood = await silent(port, GET.repeat(40))
  await new Promise<void>((resolve) => { flood.resume().on('close', () => resolve()) })
})

test('a reply that is not taken is given up; a slow client, a silent stream and an idle connection are not', async () => {
  const stalledMs = 2000                // a busy computer may take nothing for some tenths of a second
  const { port, close } = await listen(async ({ target }) => target === '/stream'
    ? { status: 200, headers: { 'cache-control': 'no-store' }, stream: (sink) => { sink.send('x'); return () => {} } }
    : { status: 200, headers: { 'cache-control': 'no-store' }, body: LARGE }, { port: 0, bind: '127.0.0.1', stalledMs })
  cleanups.push(close)
  const stuck = await silent(port, GET)
  let gone = 0
  const stream = await silent(port, GET + GET.replace('/', '/stream'))
  let bytes = 0
  const began = performance.now()
  stream.on('close', () => { gone++ }).on('data', (chunk: Buffer) => {
    bytes += chunk.length
    if (bytes < LARGE.length) { stream.pause(); setTimeout(() => stream.resume(), 15) }
  }).resume()
  await until('the whole reply and the stream after it', () => bytes > LARGE.length || gone > 0)
  assert.ok(performance.now() - began > stalledMs, 'the client was slow for longer than a reply may stand still')
  await new Promise((resolve) => setTimeout(resolve, stalledMs + 700))
  assert.equal(gone, 0)
  // Cut off long ago: what had been sent is there, and no more.
  let got = 0
  await new Promise<void>((resolve) => { stuck.on('data', (chunk: Buffer) => { got += chunk.length }).on('close', () => resolve()).resume() })
  assert.ok(got < LARGE.length, `${got} bytes`)
  stream.destroy()
})

test('those who take the same file at the same time share one copy of it', async () => {
  const { port } = await serve(async () => ({ status: 200, headers: { 'cache-control': 'no-cache' }, body: Buffer.from(LARGE) }))
  const before = process.memoryUsage().arrayBuffers
  const sockets = await Promise.all(Array.from({ length: 20 }, () => silent(port, GET)))
  await new Promise((resolve) => setTimeout(resolve, 1500))
  setFlagsFromString('--expose_gc')
  runInNewContext('gc')()
  const more = process.memoryUsage().arrayBuffers - before
  for (const socket of sockets) socket.destroy()
  assert.ok(more < 20 * LARGE.length / 2, `${Math.round(more / 1024 / 1024)} MB more`)
})

test('close ends open streams and may be called twice; the port is free afterwards', async () => {
  let ended = 0, open = false
  const server = await serve(streaming((sink) => { sink.send('x'); open = true; return () => { ended++ } }))
  const whole = ask(server.port)
  await until('open', () => open)
  await Promise.all([server.close(), server.close()])
  assert.equal((await whole).body.toString(), 'x')
  assert.equal(ended, 1)
  const next = await listen(async () => ({ status: 200, headers: {} }), { port: server.port, bind: '127.0.0.1' })
  await next.close()
})

test('no stream is opened for HEAD, or for a client that left before the reply', async () => {
  let opened = 0, asked = 0, answerNow = (): void => {}
  const open = streaming(() => { opened++; return () => {} })
  const { port } = await serve(async (request) => {
    asked++
    if (request.target === '/slow') await new Promise<void>((resolve) => { answerNow = resolve })
    return open(request)
  })
  const reply = await ask(port, { method: 'HEAD' })
  assert.deepEqual([reply.status, reply.headers['content-type']], [200, 'text/event-stream'])
  const socket = connect(port, '127.0.0.1')
  socket.write('GET /slow HTTP/1.1\r\nHost: localhost\r\n\r\n')
  await until('asked', () => asked === 2)
  socket.destroy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  answerNow()
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(opened, 0)
})

test('a failing handler gives 500 without the reason', async () => {
  const { port } = await serve(async () => { throw new Error('/secret/path') })
  const reply = await ask(port)
  assert.equal(reply.status, 500)
  assert.doesNotMatch(reply.body.toString(), /secret/)
})

test('a port in use is a plain sentence', async () => {
  const { port } = await serve(async () => ({ status: 200, headers: {} }))
  await assert.rejects(listen(async () => ({ status: 200, headers: {} }), { port, bind: '127.0.0.1' }),
    (error) => error instanceof StartupError && error.message.includes(`Port ${port} is already in use`))
  await assert.rejects(listen(async () => ({ status: 200, headers: {} }), { port: 0, bind: '192.0.2.1' }), StartupError)
})
