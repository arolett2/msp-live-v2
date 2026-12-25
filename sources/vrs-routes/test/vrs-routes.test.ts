import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadPayload } from '@msp-live/model'
import type { SourceContext } from '@msp-live/model'
import routes from '../index.ts'

const asked: string[] = []
const lookup = (reply: unknown, status = 200, callsign = 'TST101') => routes.lookup({ fetch: async (url: string) => { asked.push(url); return new Response(JSON.stringify(reply), { status }) } } as unknown as SourceContext, { callsign })
// Invented, in the form that data/generate-jsons.py of adsblol/vrs-standing-data writes.
const airport = (icao: string, iata: string, name: string, location: string): object => ({ name, icao, iata, location, countryiso2: 'XX', lat: 45, lon: 7, alt_feet: 1000, alt_meters: 304.8 })
const ALPHA = airport('XAAA', 'AAA', 'Alpha Field', 'Alpha'), BETA = airport('XBBB', 'BBB', 'Beta Field', 'Beta')
const file = (airport_codes: unknown, _airports: unknown = [ALPHA, BETA]): object => ({ callsign: 'TST101', number: '101', airline_code: 'TST', airport_codes, _airport_codes_iata: 'AAA-BBB', _airports })

test('the two airports of a route, with what the list knows of each', async () => {
  assert.deepEqual(await lookup(file('XAAA-XBBB')), { found: { callsign: 'TST101',
    origin: { icao: 'XAAA', iata: 'AAA', name: 'Alpha Field', city: 'Alpha' }, destination: { icao: 'XBBB', iata: 'BBB', name: 'Beta Field', city: 'Beta' } } })
  assert.equal(asked.at(-1), 'https://vrs-standing-data.adsb.lol/routes/TS/TST101.json')
  // The list leaves out airports that it does not know.
  assert.deepEqual(await lookup(file('XAAA-XBBB', [airport('XBBB', '', '', '')])), { found: { callsign: 'TST101', origin: { icao: 'XAAA' }, destination: { icao: 'XBBB' } } })
  assert.deepEqual(await lookup(file('XAAA-XBBB', null)), { found: { callsign: 'TST101', origin: { icao: 'XAAA' }, destination: { icao: 'XBBB' } } })
})

test('unknown: no file, or a route with stops; anything else could not answer', async () => {
  assert.deepEqual(await lookup('<html>', 404), { unknown: true })
  for (const codes of ['XAAA-XBBB-XCCC', 'XAAA-XBBB-XAAA']) assert.deepEqual(await lookup(file(codes)), { unknown: true }, codes)
  for (const reply of [file(''), file('XAAA'), file('XAAA-'), file(null), {}, [], null, 7]) await assert.rejects(lookup(reply), BadPayload, JSON.stringify(reply))
  await assert.rejects(lookup(file('XAAA-XBBB'), 403), /HTTP 403/)
})

test('the callsign cannot change the address', async () => {
  await lookup({}, 404, '/../B?x')
  assert.equal(asked.at(-1), 'https://vrs-standing-data.adsb.lol/routes/%2F./%2F..%2FB%3Fx.json')
})
