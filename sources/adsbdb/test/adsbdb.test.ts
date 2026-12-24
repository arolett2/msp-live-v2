import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadPayload } from '@msp-live/model'
import type { SourceContext } from '@msp-live/model'
import adsbdb from '../index.ts'

const asked: string[] = []
const lookup = (reply: unknown, status = 200, callsign = 'TST101') => adsbdb.lookup({ fetch: async (url: string) => { asked.push(url); return new Response(JSON.stringify(reply), { status }) } } as unknown as SourceContext, { callsign })
const route = (flightroute: unknown): object => ({ response: { flightroute } })

test('empty names are absent, and a place without any is absent', async () => {
  assert.deepEqual(await lookup(route({ airline: { name: ' ' }, origin: { iata_code: '', icao_code: null, name: 'Alpha', municipality: undefined }, destination: {} })), { found: { callsign: 'TST101', origin: { name: 'Alpha' } } })
  assert.deepEqual(await lookup(route({ airline: { name: 'Test Air' }, origin: null })), { found: { callsign: 'TST101', airline: 'Test Air' } })
})

test('only a plain "unknown callsign" is unknown; anything else could not answer', async () => {
  assert.deepEqual(await lookup({ response: 'unknown callsign' }), { unknown: true })
  assert.deepEqual(await lookup({}, 404), { unknown: true })
  assert.deepEqual(await lookup({ response: 'invalid callsign' }, 400), { unknown: true }, 'a callsign it does not take')
  for (const reply of [{ response: 'busy' }, { response: {} }, route(null), route({}), {}, null, 7]) await assert.rejects(lookup(reply), BadPayload, JSON.stringify(reply))
  await assert.rejects(lookup({ response: 'unknown callsign' }, 403), /HTTP 403/)
})

test('the callsign cannot change the address', async () => {
  await lookup({ response: 'unknown callsign' }, 200, 'A/../B?x')
  assert.equal(asked.at(-1), 'https://api.adsbdb.com/v0/callsign/A%2F..%2FB%3Fx')
})
