// Asking a server from outside, for the API tests: over a socket exactly as typed, over HTTP, and as a stream read by a
// reader that is not the product's own. Also small invented files for it to serve. Every wait has an end.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createGunzip } from 'node:zlib'
import type { AircraftModel, ApiError, StreamMessage } from '@msp-live/model'

const WAIT_MS = 10_000

export interface HttpReply { status: number; headers: IncomingHttpHeaders; body: Buffer }
export interface HttpAsk { method?: string; headers?: Record<string, string>; body?: string; onOpen?(): void /* the reply has begun */ }

// The path goes out as it is given: Node's client changes nothing in it, unlike fetch(). Nothing is unpacked.
export const askHttp = (port: number, path: string, { method = 'GET', headers = {}, body, onOpen }: HttpAsk = {}): Promise<HttpReply> => new Promise((resolve, reject) => {
  const request = httpRequest({ host: '127.0.0.1', port, path, method, headers: { host: `localhost:${port}`, ...headers }, agent: false, timeout: WAIT_MS }, (response) => {
    const chunks: Buffer[] = []
    onOpen?.()
    response.on('data', (chunk: Buffer) => chunks.push(chunk)).on('error', reject)
    response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }))
  })
  request.on('timeout', () => request.destroy(new assert.AssertionError({ message: `no answer to ${method} ${path.slice(0, 80)}` })))
  request.on('error', reject)
  request.end(body)
})

// Bytes as they are, for what no HTTP client would send. Undefined: the server hung up without a word.
export const askRaw = (port: number, bytes: string | Buffer): Promise<{ status: number; text: string } | undefined> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = []
  const socket = connect(port, '127.0.0.1', () => { socket.write(bytes) })
  const late = setTimeout(() => { socket.destroy(); reject(new assert.AssertionError({ message: `no end to the answer to ${JSON.stringify(bytes.toString('latin1').slice(0, 80))}` })) }, WAIT_MS)
  socket.on('data', (chunk) => chunks.push(chunk))
  socket.on('error', () => {})         // cut off while still sending: what came before it counts
  socket.on('close', () => {
    clearTimeout(late)
    const text = Buffer.concat(chunks).toString('latin1'), status = /^HTTP\/1\.1 (\d{3})/.exec(text)?.[1]
    resolve(status === undefined ? undefined : { status: Number(status), text })
  })
})
export const rawGet = (target: string, headers = 'Host: localhost\r\n'): string => `GET ${target} HTTP/1.1\r\n${headers}Connection: close\r\n\r\n`

export async function until(what: string, done: () => boolean): Promise<void> {
  for (const end = performance.now() + WAIT_MS; performance.now() < end;) { if (done()) return; await new Promise((resolve) => setTimeout(resolve, 5)) }
  assert.fail(`never happened: ${what}`)
}

// ---------------------------------------------------------------- streams

// Server-sent events by the standard's own rules, not by the product's decodeEvents.
export function readEvents(text: string): { events: Record<string, string>[]; rest: string } {
  const parts = text.replace(/\r\n?/g, '\n').split('\n\n'), rest = parts.pop()!
  const events = parts.map((part) => {
    const event: Record<string, string> = {}
    for (const line of part.split('\n')) {
      if (line === '' || line.startsWith(':')) continue
      const at = line.indexOf(':'), name = at < 0 ? line : line.slice(0, at), value = at < 0 ? '' : line.slice(at + 1).replace(/^ /, '')
      event[name] = name === 'data' && event['data'] !== undefined ? `${event['data']}\n${value}` : value
    }
    return event
  }).filter((event) => event['data'] !== undefined)
  return { events, rest }
}
export const messagesIn = (text: string): StreamMessage[] => readEvents(text).events.map((event) => JSON.parse(event['data']!) as StreamMessage)

// GET /api/v1/stream over a real connection. `text` grows as it arrives, unpacked when `gzip` is asked for.
export async function openHttpStream(port: number, { gzip = false } = {}): Promise<{ response: IncomingMessage; text(): string; ended(): boolean; hangUp(): void }> {
  let text = '', ended = false, request: ClientRequest
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request = httpRequest({ host: '127.0.0.1', port, path: '/api/v1/stream', headers: { host: `localhost:${port}`, accept: 'text/event-stream', ...(gzip ? { 'accept-encoding': 'gzip' } : {}) }, agent: false }, resolve)
    request.setTimeout(WAIT_MS, () => { if (text === '') request.destroy(new assert.AssertionError({ message: 'the stream never opened' })) })
    request.on('error', reject)
    request.end()
  })
  const readable = gzip ? response.pipe(createGunzip()) : response
  readable.setEncoding('utf8')
  readable.on('data', (chunk: string) => { text += chunk }).on('error', () => {})
  response.on('error', () => {}).on('close', () => { ended = true })
  return { response, text: () => text, ended: () => ended, hangUp: () => { request.destroy() } }
}

// ---------------------------------------------------------------- refusals

export const STATUS_OF: Record<ApiError['error']['code'], number[]> = {
  'bad-request': [400], forbidden: [403], 'not-found': [404], method: [405], 'too-large': [413, 414, 431], internal: [500],
}
// A refusal in the shape of ApiError whose code and status say the same. Gives the code.
export function refusedWith(status: number, body: unknown, what: string): ApiError['error']['code'] {
  const error = (body as Partial<ApiError> | undefined)?.error
  assert.ok(error && typeof error.message === 'string' && error.message !== '', `${what}: ${status} without an ApiError`)
  assert.ok(STATUS_OF[error.code]?.includes(status), `${what}: ${status} with the code ${error.code}`)
  return error.code
}

// ---------------------------------------------------------------- files to serve

// The smallest honest 3D file: triangles between nose, tail, wing tips, fin and wheels of something the size of an
// A321, in metres, nose to +z. Repeated, so that it is worth compressing.
export function tinyGlb(repeat = 60): Buffer {
  const nose = [0, 3, 22.2], tail = [0, 3, -22.3], left = [17.9, 3, 0], right = [-17.9, 3, 0], fin = [0, 11.8, -21], belly = [0, 0, 0]
  const corners = Array.from({ length: repeat }, () => [nose, left, right, tail, right, left, tail, fin, nose, belly, nose, tail]).flat()
  const data = Buffer.from(new Float32Array(corners.flat()).buffer)
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'body', mesh: 0 }], materials: [{ name: 'white' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }], buffers: [{ byteLength: data.length }], bufferViews: [{ buffer: 0, byteLength: data.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: corners.length, type: 'VEC3', min: [-17.9, 0, -22.3], max: [17.9, 11.8, 22.2] }],
  }))
  const padded = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, ' ')])
  const chunk = (type: number, body: Buffer): Buffer => { const head = Buffer.alloc(8); head.writeUInt32LE(body.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, body]) }
  const body = Buffer.concat([chunk(0x4e4f534a, padded), chunk(0x004e4942, data)]), head = Buffer.alloc(12)
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8)
  return Buffer.concat([head, body])
}
// Puts a model folder into <dir>/aircraft/<id>/, as SPEC.md section 10 says a person would. Gives the folder.
export function addModel(dir: string, id = 'sample-a321', glb = tinyGlb()): string {
  const folder = join(dir, 'aircraft', id)
  const model: AircraftModel = { modelVersion: 1, kind: 'aircraft', id, name: 'Sample', file: 'model.glb', draws: [{ type: 'A321', fit: 'exact' }], credit: 'Invented for a test', licence: 'MIT' }
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'model.json'), JSON.stringify(model))
  writeFileSync(join(folder, 'model.glb'), glb)
  return folder
}
// A map with one tile host, as <dir>/map/<id>/map.json.
export function addMap(dir: string, id: string, more: object = {}): void {
  mkdirSync(join(dir, 'map', id), { recursive: true })
  writeFileSync(join(dir, 'map', id, 'map.json'), JSON.stringify({
    mapVersion: 1, kind: 'map', id, name: `Map ${id}`, tiles: [], drawnSurface: 'always', credit: 'Invented for a test', licence: 'MIT', use: 'open', ...more,
  }))
}
