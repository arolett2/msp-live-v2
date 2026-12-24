import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AircraftId, LookupSource } from '@msp-live/model'
import { createRouteBook, createVirtualClock } from '@msp-live/server'
import type { LookupOutcome, SourceStanding } from '@msp-live/server'
import { configured, runScheduler } from '../../../tests/fixtures/scheduler.ts'
import { routeSource } from '../../../tests/harness/index.ts'

const START = Date.parse('2026-01-15T12:00:00Z'), SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN
const ID: AircraftId = 'icao:a00001'
const found = (airline: string): LookupOutcome => ({ found: { callsign: 'X', airline } })
const CACHE = { foundMs: 6 * HOUR, unknownMs: 2 * HOUR, errorMs: MIN }

// Sources that say what `says` holds at that moment, after `afterMs`.
function setup(says: Record<string, LookupOutcome>, options: { priority?: string[]; afterMs?: number; active?: (id: string) => boolean } = {}) {
  const clock = createVirtualClock(START), shift = { ms: 0 }, asked: string[] = [], told: [string, string][] = []
  const source = (id: string): LookupSource => ({
    interfaceVersion: 1, id, name: id, mode: 'lookup', provides: ['route'], cache: CACHE, limits: { minRequestGapMs: 0, maxConcurrent: 2, timeoutMs: 6000 },
    terms: { attribution: id, use: 'any', mayRecord: false, mayRedistribute: true }, lookup: () => assert.fail('the scheduler runs plugins'),
  })
  const active = options.active ?? (() => true)
  const book = createRouteBook({
    sources: Object.keys(says).map((id) => ({ source: source(id), enabled: true, standby: false, partial: false, config: {}, secrets: [] })), priority: options.priority ?? [],
    clock: { now: () => clock.now() + shift.ms, setTimer: clock.setTimer },
    standings: () => Object.keys(says).map((id): SourceStanding => ({ id, mode: 'lookup', provides: ['route'], partial: false, active: active(id), working: true })),
    lookup: async (id, callsign) => {
      asked.push(`${id} ${callsign}`)
      if (options.afterMs !== undefined) await new Promise<void>((resolve) => clock.setTimer(resolve, options.afterMs!))
      return says[id]!
    },
    onAnswer: (callsign) => { told.push([callsign, book.claim(callsign).state]) },
  })
  const want = async (callsign: string): Promise<void> => { book.want(ID, callsign); await clock.settle() }
  return { clock, shift, asked, told, book, want }
}

test('eight looks at once are one question, and its answer is told once', async () => {
  const { clock, asked, told, book } = setup({ one: found('A') }, { afterMs: 500 })
  for (let i = 0; i < 8; i++) book.want(`icao:a0000${i}`, i % 2 ? 'TST1' : 'tst1')
  await clock.advance(400)
  book.want(ID, 'TST1')
  assert.deepEqual([asked, told, book.claim('TST1').state], [['one TST1'], [], 'pending'])
  await clock.advance(200)
  book.want(ID, 'TST1')
  await clock.settle()
  assert.deepEqual([asked.length, told], [1, [['TST1', 'found']]])
  assert.deepEqual(book.claim('tst1'), { state: 'found', source: 'one', asOf: START + 500, route: { callsign: 'X', airline: 'A' } })
})

test('an answer is used until its time is over, and then nothing is claimed until it is asked again', async () => {
  for (const [outcome, ms, state] of [[found('A'), CACHE.foundMs, 'found'], [{ unknown: true }, CACHE.unknownMs, 'not-found'], [{ failed: true }, CACHE.errorMs, 'source-down']] as const) {
    const { clock, asked, book, want } = setup({ one: outcome })
    await want('TST1')
    await clock.advance(ms - 1)
    await want('TST1')
    assert.deepEqual([asked.length, book.claim('TST1').state], [1, state])
    await clock.advance(1)
    assert.equal(book.claim('TST1').state, 'pending')
    await want('TST1')
    assert.deepEqual([asked.length, book.claim('TST1').state], [2, state])
  }
})

test('when one source fails the next is asked, and later only the one that failed', async () => {
  const says: Record<string, LookupOutcome> = { b: { unknown: true }, a: { failed: true } }
  const { clock, asked, book, want } = setup(says, { priority: ['a'] })
  await want('TST1')
  assert.deepEqual([asked, book.claim('TST1').state], [['a TST1', 'b TST1'], 'source-down'], 'one that could not answer may know it')
  await clock.advance(MIN)
  says['a'] = { unknown: true }
  await want('TST1')
  assert.deepEqual([asked.slice(2), book.claim('TST1')], [['a TST1'], { state: 'not-found', source: 'a', asOf: START + MIN }])
  says['a'] = { failed: true }; says['b'] = found('B')
  await want('TST2')
  assert.equal(book.claim('TST2').state, 'found')
  await clock.advance(2 * MIN)
  await want('TST2')
  assert.equal(asked.length, 5, 'with an answer in hand the one that failed is left alone')
})

test('a standby at rest is not asked, and one woken by the failure is', async () => {
  let awake = false
  const says: Record<string, LookupOutcome> = { first: { unknown: true }, spare: found('S') }
  const { asked, book, want } = setup(says, { active: (id) => id === 'first' || awake })
  await want('TST1')
  assert.deepEqual([asked, book.claim('TST1').state], [['first TST1'], 'not-found'])
  const failing = setup({ first: { failed: true }, spare: found('S') }, { active: (id) => id === 'first' || failing.asked.length > 0 })
  await failing.want('TST1')
  assert.deepEqual([failing.asked, failing.book.claim('TST1').state], [['first TST1', 'spare TST1'], 'found'])
  awake = true
  assert.equal(book.claim('TST1').state, 'pending', 'there is somebody new to ask')
})

test('without a source that is on there is nobody to ask', async () => {
  const none = setup({}), off = setup({ one: found('A') }, { active: () => false })
  for (const { book, want, asked, told } of [none, off]) {
    await want('TST1')
    assert.deepEqual([book.claim('TST1').state, asked, told, book.isWanted(ID)], ['source-off', [], [], true])
  }
})

test('the clock set back neither keeps an answer for longer nor leaves an aircraft wanted', async () => {
  const { shift, asked, book, want } = setup({ one: found('A') })
  await want('TST1')
  shift.ms = -24 * HOUR
  assert.deepEqual([book.claim('TST1').state, book.isWanted(ID)], ['pending', false])
  await want('TST1')
  assert.deepEqual([asked.length, book.claim('TST1').state], [2, 'found'])
})

test('the oldest answers go when there are over 5000', async () => {
  const { asked, book, want } = setup({ one: found('A') })
  for (let i = 0; i < 5001; i++) await want(`T${i}`)
  assert.deepEqual([asked.length, book.claim('T0').state, book.claim('T1').state, book.claim('T5000').state], [5001, 'pending', 'found', 'found'])
})

test('with the real scheduler: two at a time, one request a callsign, and a standby that a failure wakes', async () => {
  const limits = { minRequestGapMs: 0, maxConcurrent: 2, timeoutMs: 6000 }, main = 'https://main.example/', spare = 'https://spare.example/', names = ['XA1', 'XB2', 'XC3', 'XD4', 'XE5', 'XF6']
  const routes = Object.fromEntries([...names, 'LATE1'].map((callsign) => [callsign, { callsign }]))
  let broken = false
  const sources = [configured(routeSource(routes, { id: 'main', url: main, limits }).source), configured(routeSource(routes, { id: 'spare', url: spare, limits }).source, { standby: true })]
  const { scheduler, clock, web } = await runScheduler(sources, { web: (fake) => { fake.on(main, () => broken ? { fails: 'never' } : { body: 'ok', afterMs: 800 }); fake.on(spare, { body: 'ok' }) } })
  const book = createRouteBook({ sources, priority: [], clock, standings: scheduler.standings, lookup: scheduler.lookup, onAnswer: () => {} })
  for (const name of [...names, ...names]) book.want(ID, name)
  await clock.advance(700)
  assert.equal(web.requests(main).length, 2)
  await clock.advance(5000)
  assert.deepEqual([web.requests(main).length, web.mostAtOnce(main), names.map((name) => book.claim(name).state)], [6, 2, names.map(() => 'found')])
  broken = true
  book.want(ID, 'LATE1')
  await clock.advance(5900)
  assert.deepEqual([book.claim('LATE1').state, web.requests(spare).length], ['pending', 0])
  await clock.advance(200)
  const claim = book.claim('LATE1')
  assert.deepEqual([claim.state, 'source' in claim && claim.source, web.requests(spare).length], ['found', 'spare', 1])
  scheduler.stop()
})

test('a callsign that is never looked up has no route; it is not waiting for one', async () => {
  const { book, want, asked } = setup({ one: found('A') })
  for (const callsign of ['A', 'ABCDEFGHI', 'TST 1']) { await want(callsign); assert.deepEqual(book.claim(callsign), { state: 'not-found' }) }
  assert.deepEqual(asked, [])
  assert.deepEqual(setup({}).book.claim('A'), { state: 'source-off' })
})
