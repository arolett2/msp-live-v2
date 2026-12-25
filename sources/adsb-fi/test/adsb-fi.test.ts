import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadPayload } from '@msp-live/model'
import type { Batch, SourceContext } from '@msp-live/model'
import adsbFi from '../index.ts'

const NOW = 1_800_000_000_000, rows = [{ hex: 'a00001', lat: 1, lon: 2, seen_pos: 2 }], asked: string[] = []
const poll = (reply: unknown): Promise<Batch> => adsbFi.poll({
  pack: { center: { lat: 1.5, lon: -2.5 }, range: { feedNm: 60 } },
  fetch: async (url: string) => { asked.push(url); return new Response(JSON.stringify(reply)) },
} as unknown as SourceContext)

test('asks the v3 address, for the airport of the pack', async () => {
  await poll({ now: NOW, ac: [] })
  assert.deepEqual(asked, ['https://opendata.adsb.fi/api/v3/lat/1.5/lon/-2.5/dist/60'])
})

test('reads the reply with either name for its list, and nothing else', async () => {
  for (const reply of [{ now: NOW, ac: rows }, { now: NOW / 1000, aircraft: rows }]) {
    const batch = await poll(reply)
    assert.deepEqual(batch.positions?.map((p) => [p.aircraftId, p.observedAt]), [['icao:a00001', NOW - 2000]])
  }
  for (const wrong of [null, 7, [], {}, { now: NOW }, { now: NOW, ac: 'none' }]) await assert.rejects(poll(wrong), BadPayload)
})
