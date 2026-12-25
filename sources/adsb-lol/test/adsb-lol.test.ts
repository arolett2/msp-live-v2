import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConfigValues, SourceContext } from '@msp-live/model'
import { configureSources, loadConfig } from '@msp-live/server'
import adsbLol from '../index.ts'

const asked = async (config: ConfigValues): Promise<{ url: string; key: string | null }> => {
  let request: Request | undefined
  await adsbLol.poll({
    pack: { center: { lat: 1.5, lon: -2.5 }, range: { feedNm: 60 } }, config,
    fetch: async (url: string, init?: RequestInit) => { request = new Request(url, init); return new Response('{"now":1800000000,"ac":[]}') },
  } as unknown as SourceContext)
  return { url: request!.url, key: request!.headers.get('x-api-key') }
}

test('sends the key in its header, never in the address, and no header without a key', async () => {
  const url = 'https://api.adsb.lol/v2/point/1.5/-2.5/60'
  assert.deepEqual(await asked({ standby: true, key: 'k-1' }), { url, key: 'k-1' })
  assert.deepEqual(await asked({ standby: true }), { url, key: null })
})

test('the key comes from ADSB_LOL_KEY, and the settings of the README give it more requests a day', () => {
  const { config } = loadConfig('{ "sources": { "adsb-lol": { "perDay": 1000 } } }', {})
  const [set] = configureSources([{ folder: 'adsb-lol', source: adsbLol }], config, { ADSB_LOL_KEY: 'k-1' })
  assert.deepEqual([set!.config, set!.secrets, set!.source.limits.perDay, set!.standby], [{ standby: true, key: 'k-1', perDay: 1000 }, ['k-1'], 1000, true])
  assert.equal(adsbLol.limits.perDay, 500, 'without a key')
})
