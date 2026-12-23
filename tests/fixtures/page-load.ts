// How many bytes a page costs, the first time and again, with the rules a browser follows for its cache. For API-6.
import assert from 'node:assert/strict'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { askHttp } from './api.ts'
import type { HttpReply } from './api.ts'

const textOf = ({ headers, body }: HttpReply): string => (headers['content-encoding'] === 'br' ? brotliDecompressSync(body) : headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString()
// Headers count too: a repeat load is little else.
const bytesOf = ({ headers, body }: HttpReply): number => body.length + Object.entries(headers).reduce((sum, [name, value]) => sum + name.length + String(value).length + 4, 17)

// What a file asks for as it loads: scripts, style sheets and preloads of a page, imports of a script, urls of a style
// sheet. Not import(): that is for later.
export function namedIn(path: string, type: string, text: string): string[] {
  const found: string[] = []
  if (/html/.test(type)) {
    for (const [tag] of text.matchAll(/<(script|link|img)\b[^>]*>/gi)) {
      const at = /\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1]
      if (at && (!/^<link/i.test(tag) || /\brel\s*=\s*["']?(stylesheet|modulepreload|preload|icon)/i.test(tag))) found.push(at)
    }
  } else if (/javascript/.test(type)) {
    for (const [, at] of text.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{][^"'();]*?from\s*)?["']([^"'\n]+)["']/g)) found.push(at!)
  } else if (/css/.test(type)) for (const [, at] of text.matchAll(/url\(\s*["']?([^"')]+)/g)) found.push(at!)
  return found.filter((at) => !/^(data|blob|https?):/.test(at)).map((at) => { const url = new URL(at, `http://localhost${path}`); return url.pathname + url.search })
}

// `more`: addresses known to be loaded besides, as a browser reported them.
export async function loadPage(port: number, page: string, more: string[] = []): Promise<{ first: number; again: number; addresses: string[] }> {
  const waiting = [page, ...more], seen = new Map<string, HttpReply>(), headers = { 'accept-encoding': 'gzip, deflate, br' }
  let first = 0, again = 0
  for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
    if (seen.has(path)) continue
    const reply = await askHttp(port, path, { headers })
    assert.equal(reply.status, 200, `${page} asks for ${path}`)
    seen.set(path, reply)
    first += bytesOf(reply)
    waiting.push(...namedIn(path, reply.headers['content-type'] ?? '', textOf(reply)))
  }
  for (const [path, { headers: { etag, 'cache-control': rule = '' } }] of seen) {
    if (Number(/\bmax-age=(\d+)/.exec(rule)?.[1] ?? 0) > 0 && !/no-cache|no-store/.test(rule)) continue // still fresh: not asked for
    again += bytesOf(await askHttp(port, path, { headers: { ...headers, ...(etag && !/no-store/.test(rule) ? { 'if-none-match': etag } : {}) } }))
  }
  return { first, again, addresses: [...seen.keys()] }
}
