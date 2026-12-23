import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Batch, SourceContext } from '@msp-live/model'
import metar from '../index.ts'

const report = (more: object = {}): object => ({ icaoId: 'XTFD', obsTime: 1_800_000_000, altim: 1003.4, rawOb: 'METAR XTFD', ...more })
const poll = (rows: unknown[]): Promise<Batch> => metar.poll({ pack: { icao: 'XTFD' }, fetch: async () => new Response(JSON.stringify(rows)) } as unknown as SourceContext)

test('the newest report of this airport, and never another airport\'s', async () => {
  const batch = await poll([report({ icaoId: 'XAAA', obsTime: 1_800_009_000 }), report(), report({ obsTime: 1_800_003_600, altim: 1005 }), report({ obsTime: null }), null])
  assert.deepEqual(batch.weather, { observedAt: 1_800_003_600_000, qnhHpa: 1005, rawText: 'METAR XTFD' })
  assert.equal(batch.rejected?.count, 3)
  assert.match(batch.rejected!.sample, /^\[0\]: not a report of XTFD: \{"icaoId":"XAAA"/)
})

test('a report without a pressure is still a report', async () => {
  assert.deepEqual(await poll([report({ altim: null, rawOb: '' })]), { weather: { observedAt: 1_800_000_000_000 } })
})
