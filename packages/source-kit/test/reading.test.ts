import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadPayload, checkBatch } from '@msp-live/model'
import type { Batch, SourceContext } from '@msp-live/model'
import { aircraftIdFrom, fetchJson, HttpError, readReadsb, readText, zonedTime } from '@msp-live/source-kit'

const T = Date.parse('2026-01-15T18:00:00Z')
const read = (rows: unknown[], now: unknown = T): Batch => readReadsb({ now, ac: rows }, { sourceId: 'feed', list: 'ac' })
const row = (more: object = {}): object => ({ hex: '4b1a01', lat: 45, lon: 7, ...more })

test('text and ids', () => {
  assert.deepEqual([readText(1200), readText(0), readText(NaN), readText(true), readText({})], ['1200', '0', undefined, undefined, undefined])
  assert.equal(aircraftIdFrom('TRACK7', 'feed'), 'local:feed:track7')
  for (const unusable of ['a b', 'x'.repeat(65), '\u0000']) assert.equal(aircraftIdFrom(unusable, 'feed'), undefined)
})

test('an aircraft that is heard but not placed is left out and not counted', () => {
  const batch = read([row(), { hex: '4b1a02' }, { hex: '4b1a03', lat: null, lon: null }])
  assert.equal(batch.positions?.length, 1)
  assert.equal(batch.rejected, undefined)
  assert.equal(read([{ hex: '4b1a02', lat: 45 }, { lat: 1, lon: 1 }, {}]).rejected?.count, 3, 'half a place, and no id')
})

test('the sample names the first bad row and why', () => {
  const sample = read([row(), row({ lat: 91, note: 'x'.repeat(500) }), null]).rejected!.sample
  assert.ok(sample.startsWith('ac[1]: no usable position: {"hex":"4b1a01","lat":91'), sample)
  assert.equal(sample.length, 200)
})

test('no report is newer than its reply, and a reply without a clock is refused', () => {
  assert.equal(read([row({ seen_pos: -5 })]).positions![0]!.observedAt, T)
  assert.equal(read([], String(T / 1000)).providerNow, T, 'a clock sent as text')
  for (const now of [undefined, null, 0, -1, 'noon']) assert.throws(() => readReadsb({ now, ac: [] }, { sourceId: 'feed', list: 'ac' }), BadPayload, String(now))
})

test('what is read passes the check of the core unchanged', () => {
  const batch = read([row({ alt_baro: 'ground', gs: 0, type: 'tisb_trackfile', squawk: 1200 }), row({ hex: '~4b1a02', type: 'constructor' })])
  assert.deepEqual(checkBatch(batch, ['positions']), batch)
  assert.deepEqual(batch.positions!.map((p) => p.method), ['tisb', 'other'])
  assert.ok(!('method' in read([row()]).positions![0]!), 'no word, no method')
})

const answering = (body: string | null, status = 200): { ctx: SourceContext; headers: Record<string, string>[] } => {
  const headers: Record<string, string>[] = []
  const fetch: SourceContext['fetch'] = async (_, init) => { headers.push(init?.headers ?? {}); return new Response(body, { status }) }
  return { headers, ctx: { fetch } as SourceContext }
}

test('fetchJson says who is calling, and throws what the core can name', async () => {
  const good = answering('{"a":1}')
  assert.deepEqual(await fetchJson(good.ctx, 'https://sample.example/'), { a: 1 })
  assert.match(good.headers[0]!['User-Agent']!, /^msp-live-v2 /)
  await assert.rejects(fetchJson(answering('{"a":1}', 404).ctx, 'https://sample.example/'), (e) => e instanceof HttpError && e.status === 404)
  await assert.rejects(fetchJson(answering('<html>').ctx, 'https://sample.example/'), BadPayload)
})

test('local times: old board.mjs, any zone', () => {
  const chicago = 'America/Chicago'
  const at = (month: number, day: number, hour: number, minute: number, near: string, zone = chicago, year?: number): string | undefined => {
    const t = zonedTime({ month, day, hour, minute, ...(year === undefined ? {} : { year }) }, zone, Date.parse(near))
    return t === undefined ? undefined : new Date(t).toISOString().slice(0, 16)
  }
  assert.equal(at(12, 12, 8, 29, '2026-12-12T00:00Z'), '2026-12-12T14:29', 'winter')
  assert.equal(at(7, 4, 0, 0, '2026-07-04T00:00Z'), '2026-07-04T05:00', 'summer, midnight')
  assert.equal(at(12, 31, 23, 30, '2027-01-01T06:00Z'), '2027-01-01T05:30', 'last year')
  assert.equal(at(1, 1, 0, 30, '2026-12-31T22:00Z'), '2027-01-01T06:30', 'next year')
  assert.equal(at(1, 1, 0, 30, '2026-12-31T22:00Z', chicago, 2026), '2026-01-01T06:30', 'the year given')
  assert.equal(at(3, 8, 2, 30, '2026-03-08T08:00Z'), undefined, 'the hour skipped in spring')
  assert.equal(at(3, 8, 3, 0, '2026-03-08T08:00Z'), '2026-03-08T08:00')
  assert.equal(at(11, 1, 1, 30, '2026-11-01T05:00Z'), '2026-11-01T06:30', 'the hour that comes twice: the first')
  assert.equal(at(11, 1, 1, 30, '2026-11-01T09:00Z'), '2026-11-01T07:30', 'and the second')
  assert.equal(at(6, 1, 12, 0, '2026-06-01T00:00Z', 'Asia/Kathmandu'), '2026-06-01T06:15')
  for (const [month, day, hour, minute] of [[2, 30, 1, 0], [13, 1, 1, 0], [1, 0, 1, 0], [1, 1, 24, 0], [1, 1, 1, 60], [2, 29, 1, 0]] as const) assert.equal(at(month, day, hour, minute, '2026-02-01T00:00Z'), undefined, `${month}-${day} ${hour}:${minute}`)
  assert.equal(at(2, 29, 1, 0, '2027-12-01T00:00Z'), '2028-02-29T07:00', 'a leap year next door')
})
