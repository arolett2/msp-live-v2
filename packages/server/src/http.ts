// The only file that opens a port. Size limits, compression and ETags; everything else is api.ts.
import { createHash } from 'node:crypto'
import { STATUS_CODES, createServer } from 'node:http'
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { promisify } from 'node:util'
import { brotliCompress, constants, createGzip, gzip } from 'node:zlib'
import type { ApiError } from '@msp-live/model'
import { LIMITS } from './api.ts'
import type { ApiRequest, ApiResponse, Handle } from './api.ts'
import { StartupError } from './config.ts'
import type { StreamSink } from './stream.ts'

export interface Listening { port: number; url: string; close(): Promise<void> } // close() ends open streams too

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|wasm)\b|image\/svg\+xml|model\/gltf-binary)/
const SMALLEST_TO_COMPRESS = 1024
const KEEP_COMPRESSED_BYTES = 64 * 1024 * 1024
const ENDING_MS = 2_000                // how long a closed stream or a last reply may take to leave before it is cut off

// Replies wait in memory until the client takes them, so there may not be many for one that does not.
const STALLED_MS = 30_000              // a reply of which nothing is taken for this long is given up
const MOST_CONNECTIONS = 100           // a browser opens about six
const MOST_IN_LINE = 16                // requests sent on one connection before the first is answered; browsers send one

const compressBrotli = promisify(brotliCompress), compressGzip = promisify(gzip)

type Encoding = 'br' | 'gzip'

// 'gzip;q=0' refuses gzip.
function accepted(header: string | undefined): Set<string> {
  const names = (header ?? '').toLowerCase().split(',').map((part) => part.split(';').map((piece) => piece.trim()))
  return new Set(names.filter(([, ...rest]) => !rest.some((piece) => /^q=0(\.0*)?$/.test(piece))).map(([name]) => name!))
}

// Compressing the pages takes longer than sending them, so each version of a file is compressed once.
function createCompressor(): (body: Buffer, encoding: Encoding, key: string | undefined) => Promise<Buffer> {
  const kept = new Map<string, Buffer>()
  let keptBytes = 0
  return async (body, encoding, key) => {
    const name = `${encoding} ${key}`
    const known = key === undefined ? undefined : kept.get(name)
    if (known) return known
    const packed = encoding === 'br'
      ? await compressBrotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
      : await compressGzip(body, { level: 4 })
    if (key !== undefined && !kept.has(name)) {
      kept.set(name, packed)
      keptBytes += packed.length
      for (const [oldest, old] of kept) {
        if (keptBytes <= KEEP_COMPRESSED_BYTES) break
        kept.delete(oldest)
        keptBytes -= old.length
      }
    }
    return packed
  }
}

// Clients that ask for the same version of a file while others are still taking it share one copy.
function createSharer(): (etag: string, body: Buffer) => Buffer {
  const shared = new Map<string, WeakRef<Buffer>>()
  return (etag, body) => {
    const known = shared.get(etag)?.deref()
    if (known) return known
    for (const [old, ref] of shared) if (!ref.deref()) shared.delete(old)
    shared.set(etag, new WeakRef(body))
    return body
  }
}

// Undefined when it is too large. The rest is still read, but not kept: a client that is cut off while it sends would
// see a broken connection in place of the reply. An endless one meets the request time-out.
const readBody = (request: IncomingMessage): Promise<string | undefined> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = []
  let bytes = 0
  request.on('data', (chunk: Buffer) => {
    bytes += chunk.length
    if (bytes <= LIMITS.bodyBytes) chunks.push(chunk)
  })
  request.on('end', () => resolve(bytes > LIMITS.bodyBytes ? undefined : Buffer.concat(chunks).toString()))
  request.on('error', reject)
})

const headerBytes = (request: IncomingMessage): number => request.rawHeaders.reduce((sum, text) => sum + Buffer.byteLength(text, 'latin1') + 2, 0)

function refusal(status: number, code: ApiError['error']['code'], message: string): ApiResponse {
  const body: ApiError = { error: { code, message } }
  return { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, body: JSON.stringify(body) }
}

function sendStream(request: IncomingMessage, response: ServerResponse, reply: ApiResponse, open: Set<() => void>): void {
  const headers: OutgoingHttpHeaders = { ...reply.headers, vary: 'accept-encoding' }
  const packed = accepted(request.headers['accept-encoding']).has('gzip')
  if (packed) headers['content-encoding'] = 'gzip'
  response.writeHead(reply.status, headers)
  if (request.method === 'HEAD') { response.end(); return }
  response.flushHeaders()

  // Flushed after each message, or the client would get it with a later one.
  const zip = packed ? createGzip({ level: 4, flush: constants.Z_SYNC_FLUSH }) : undefined
  zip?.pipe(response)
  const out = zip ?? response
  let ended = false
  const sink: StreamSink = {
    send(text) { if (!ended) out.write(text) },
    behindBytes: () => response.writableLength + (zip ? zip.writableLength + zip.readableLength : 0),
    close() {
      if (ended) return
      ended = true
      out.end()
      // A client that has stopped reading never takes the rest.
      const cutOff = setTimeout(() => response.destroy(), ENDING_MS)
      response.once('close', () => clearTimeout(cutOff))
    },
  }
  const stop = reply.stream!(sink)
  open.add(sink.close)
  response.once('close', () => {
    ended = true
    open.delete(sink.close)
    zip?.destroy()
    stop()
  })
}

// `stalledMs` is for tests.
export function listen(handle: Handle, options: { port: number; bind: string; stalledMs?: number }): Promise<Listening> {
  const compress = createCompressor(), share = createSharer()
  const openStreams = new Set<() => void>()

  async function sendBody(request: IncomingMessage, response: ServerResponse, reply: ApiResponse): Promise<void> {
    const given = reply.body ?? ''
    let body = typeof given === 'string' ? Buffer.from(given) : Buffer.from(given.buffer, given.byteOffset, given.byteLength)
    const headers: OutgoingHttpHeaders = { ...reply.headers }
    // What api.ts marks 'no-store' differs each time; all else is a file, and its content names its version.
    const isFile = reply.status === 200 && !/no-store/.test(reply.headers['cache-control'] ?? '')
    const etag = isFile ? `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"` : undefined
    if (etag) { headers['etag'] = etag; body = share(etag, body) }
    const type = reply.headers['content-type'] ?? ''
    if (COMPRESSIBLE.test(type)) headers['vary'] = 'accept-encoding'
    if (etag) {
      const known = (request.headers['if-none-match'] ?? '').split(',').map((tag) => tag.trim().replace(/^W\//, ''))
      if (known.includes('*') || known.includes(etag.slice(2))) { response.writeHead(304, headers).end(); return }
    }
    if (COMPRESSIBLE.test(type) && body.length >= SMALLEST_TO_COMPRESS) {
      const takes = accepted(request.headers['accept-encoding'])
      // Brotli is smaller but slower, so it is for what is compressed once.
      const encoding = etag && takes.has('br') ? 'br' : takes.has('gzip') ? 'gzip' : undefined
      if (encoding) {
        body = await compress(body, encoding, etag)
        headers['content-encoding'] = encoding
      }
    }
    headers['content-length'] = body.length
    // Node starts the count again whenever the client takes something, and ends it with the reply.
    response.setTimeout(options.stalledMs ?? STALLED_MS, () => request.socket.destroy())
    response.writeHead(reply.status, headers).end(body)
  }

  async function answer(request: IncomingMessage): Promise<ApiResponse> {
    if (headerBytes(request) > LIMITS.headerBytes) return refusal(431, 'too-large', 'The headers are too large.')
    const body = await readBody(request)
    if (body === undefined) return refusal(413, 'too-large', 'The body is too large.')
    const headers: Record<string, string | undefined> = {}
    for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value.join(', ') : value
    const passed: ApiRequest = { method: request.method ?? '', target: request.url ?? '', headers }
    return handle(body === '' ? passed : { ...passed, body })
  }

  async function respond(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const reply = await answer(request)
      if (response.destroyed || request.socket.destroyed) return // the client left; a stream opened now would never close
      if (reply.stream) sendStream(request, response, reply, openStreams)
      else await sendBody(request, response, reply)
    } catch {
      // The client broke off, or compressing failed. Nothing about it may reach the page.
      const { status, headers, body } = refusal(500, 'internal', 'Something went wrong.')
      if (response.headersSent) response.destroy()
      else response.writeHead(status, headers).end(body)
    }
  }

  // One request at a time for each connection: the next is looked at when the reply before it has been taken.
  const queues = new WeakMap<Socket, { length: number; last: Promise<void> }>()
  async function inTurn(request: IncomingMessage, response: ServerResponse, before: Promise<void>): Promise<void> {
    await before
    if (request.socket.destroyed) return
    request.socket.setTimeout(0)       // what the reply before it had set
    const taken = new Promise<void>((resolve) => { response.once('close', resolve) })
    await respond(request, response)   // of its own, or this function would hold the file while it waits
    await taken
  }

  const refused = new WeakSet<Socket>()
  // Node counts the first line too, and refuses above this by itself. The exact limits are checked here and, for the
  // address, in api.ts.
  const server = createServer({ maxHeaderSize: LIMITS.targetBytes + LIMITS.headerBytes + 1024, requestTimeout: 30_000 }, (request, response) => {
    const { socket } = request, line = queues.get(socket) ?? { length: 0, last: Promise.resolve() }
    queues.set(socket, line)
    if (line.length >= MOST_IN_LINE) { socket.destroy(); return }
    line.length++
    line.last = inTurn(request, response, line.last).then(() => { line.length-- })
  })
  server.maxConnections = MOST_CONNECTIONS

  // Requests that Node refuses by itself. Its own way is to reply and cut the client off at once; one that is still
  // sending then sees a broken connection in place of the reply. So the rest is read and dropped, for a short time.
  server.on('clientError', (error: NodeJS.ErrnoException, stream) => {
    const socket = stream as Socket
    if (refused.has(socket)) return    // more of the same request
    refused.add(socket)
    if (!socket.writable || queues.get(socket)?.length) { socket.destroy(); return }
    const { status, headers, body } = error.code === 'HPE_HEADER_OVERFLOW' ? refusal(431, 'too-large', 'The headers are too large.')
      : error.code === 'ERR_HTTP_REQUEST_TIMEOUT' ? refusal(408, 'bad-request', 'The request took too long.')
        : refusal(400, 'bad-request', 'This is not a request the server understands.')
    const lines = Object.entries({ ...headers, 'content-length': Buffer.byteLength(body as string), connection: 'close' }).map(([name, value]) => `${name}: ${value}\r\n`)
    const cutOff = setTimeout(() => socket.destroy(), ENDING_MS)
    socket.once('close', () => clearTimeout(cutOff))
    socket.removeAllListeners('data').resume()
    socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n${lines.join('')}\r\n${body}`)
  })

  let closing: Promise<void> | undefined
  const close = (): Promise<void> => closing ??= new Promise((resolve) => {
    const cutOff = setTimeout(() => server.closeAllConnections(), ENDING_MS + 500)
    server.close(() => { clearTimeout(cutOff); resolve() })
    for (const end of [...openStreams]) end()
  })

  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => reject(new StartupError(
      error.code === 'EADDRINUSE' ? `Port ${options.port} is already in use. Choose another with PORT or "server.port".`
        : error.code === 'EACCES' ? `This computer does not allow port ${options.port}. Choose another with PORT or "server.port".`
          : `Cannot listen on ${options.bind}, port ${options.port} (${error.code ?? error.message}).`)))
    server.listen(options.port, options.bind, () => {
      const { port } = server.address() as AddressInfo
      const host = ['127.0.0.1', '0.0.0.0', '::'].includes(options.bind) ? 'localhost' : options.bind.includes(':') ? `[${options.bind}]` : options.bind
      resolve({ port, url: `http://${host}:${port}`, close })
    })
  })
}
