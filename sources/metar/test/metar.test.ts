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

test('wind, visibility and clouds, each only when it can be read', async () => {
  const of = async (more: object) => { const { observedAt, qnhHpa, rawText, ...rest } = (await poll([report(more)])).weather!; return rest }
  assert.deepEqual(await of({ wdir: 310, wspd: 18, wgst: 29, visib: 2.5, clouds: [{ cover: 'BKN', base: 1200 }, { cover: 'OVC', base: 3500 }] }), {
    wind: { fromDeg: 310, speedKt: 18, gustKt: 29 }, visibility: { statuteMi: 2.5 }, clouds: [{ cover: 'broken', baseFt: 1200 }, { cover: 'overcast', baseFt: 3500 }],
  })
  assert.deepEqual(await of({ wdir: 'VRB', wspd: 4, wgst: null, visib: '10+', clouds: [{ cover: 'CLR' }] }), { wind: { fromDeg: 'variable', speedKt: 4 }, visibility: { statuteMi: 10, orMore: true }, clouds: [] })
  assert.deepEqual(await of({ clouds: [{ cover: 'FEW', base: 900 }, { cover: 'SCT', base: 4000 }] }), { clouds: [{ cover: 'few', baseFt: 900 }, { cover: 'scattered', baseFt: 4000 }] })
  for (const cover of ['SKC', 'CAVOK']) assert.deepEqual(await of({ clouds: [{ cover }] }), { clouds: [] }, cover)
  assert.deepEqual(await of({ wdir: 0, wspd: 0, visib: '0.25', vertVis: 200, clouds: [{ cover: 'OVX', base: null }] }), { wind: { fromDeg: 0, speedKt: 0 }, visibility: { statuteMi: 0.25 }, clouds: [{ cover: 'obscured', baseFt: 200 }] })
  assert.deepEqual(await of({ wdir: null, wspd: 5, wgst: 20, visib: 'M', clouds: [] }), {}, 'a wind without a direction, and no word about the sky')
  assert.deepEqual(await of({ wdir: 200, wspd: null, visib: null, clouds: [{ cover: 'FEW', base: 900 }, { cover: 'XXX', base: 300 }, null] }), {}, 'a layer that cannot be read')
})

test('a report without a pressure is still a report', async () => {
  assert.deepEqual(await poll([report({ altim: null, rawOb: '' })]), { weather: { observedAt: 1_800_000_000_000 } })
})
