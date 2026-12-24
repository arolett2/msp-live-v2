import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Flight, Ms } from '@msp-live/model'
import { createMemory, findLinked, readLink, startAddress, writeLink } from '@msp-live/viewer'
import type { AddressParts, UiState } from '@msp-live/viewer'

const flight = (aircraftId: string, callsign?: string, registration?: string) => ({ aircraftId, ...(callsign ? { callsign: { value: callsign } } : {}), ...(registration ? { registration: { value: registration } } : {}) }) as unknown as Flight
const A = flight('icao:a00300', 'DAL300', 'N300-DN'), B = flight('icao:a0000a')

test('what a link says, and what it cannot say', () => {
  assert.deepEqual(readLink('#view=rwy30L'), { view: 'rwy30L' })
  assert.deepEqual(readLink('#sel=dal%20101&follow=1'), { select: 'dal 101', follow: true })
  assert.deepEqual(readLink('#sel=DAL1&follow=yes&other=2'), { select: 'DAL1' })
  assert.deepEqual(readLink('#flight=a.b.c&view='), { flight: 'a.b.c' })
  for (const hash of ['', '#', '#%', '#&&==', '#__proto__=1']) assert.deepEqual(readLink(hash), {}, hash)
  assert.equal(typeof readLink('#sel=%E0%A4%A').select, 'string', 'a broken escape does not throw')
})

test('what is written can be read', () => {
  assert.equal(writeLink({}), '')
  assert.equal(writeLink({ view: 'rwy30l' }), '#view=rwy30l')
  const link = { view: 'topdown', select: 'icao:a0000a&x=1', follow: true }
  assert.deepEqual(readLink(writeLink(link)), link)
})

test('an aircraft by callsign, registration or id, in any spelling', () => {
  for (const text of ['DAL300', 'dal 300', 'n300dn', 'N300-DN', 'A00300', 'icao:a00300']) assert.equal(findLinked([B, A], text), 'icao:a00300', text)
  assert.equal(findLinked([A, B], 'A0000A'), 'icao:a0000a')
  // One aircraft's callsign may read like another's id; the exact id is what the page itself writes.
  assert.equal(findLinked([flight('icao:a00001', 'icao:a0000a'), B], 'icao:a0000a'), 'icao:a0000a')
  for (const text of ['', ' - ', 'DAL', '__proto__']) assert.equal(findLinked([A, B], text), undefined, text)
})

const storage = (kept: Record<string, string> = {}) => ({ kept, getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => { kept[key] = value } }) as unknown as Storage & { kept: Record<string, string> }

test('memory keeps the view, the lighting and the card, and believes nothing else', () => {
  const store = storage(), memory = createMemory(() => store)
  assert.deepEqual(memory.read(), {})
  memory.write({ view: 'Top-down', welcomed: true })
  memory.write({ lighting: 'night' })
  memory.write({ view: 'Close-up' })
  assert.deepEqual(memory.read(), { view: 'Top-down', lighting: 'night', welcomed: true })
  assert.deepEqual(Object.keys(store.kept).sort(), ['viewer.lighting', 'viewer.view', 'viewer.welcomed'])
  assert.deepEqual(createMemory(() => storage({ 'viewer.lighting': 'dusk', 'viewer.view': 'Close-up', 'viewer.welcomed': 'no' })).read(), {})
})

test('blocked or full storage is an empty one', () => {
  const refuse = () => { throw new Error('no') }
  for (const memory of [createMemory(refuse), createMemory(() => ({ getItem: () => null, setItem: refuse }) as unknown as Storage)]) {
    memory.write({ view: 'Airport', lighting: 'day', welcomed: true })
    assert.deepEqual(memory.read(), {})
  }
})

// A page with only what the address needs. Its clock moves by hand.
function page(hash: string, remembered: Record<string, string> = {}) {
  let now: Ms = 0, timers: { due: Ms; fn: () => void }[] = []
  const kept = storage(remembered), did: string[] = [], written: string[] = [], listeners: (() => void)[] = []
  const flights = new Map<string, Flight>()
  const state = { ui: { following: false, lighting: 'auto' } as UiState, film: undefined as object | undefined, connection: { state: 'open' } }
  const store = {
    state, shown: { flights }, on: (_: string, fn: () => void) => { listeners.push(fn); return () => {} },
    setUi(change: Partial<UiState>) { state.ui = { ...state.ui, ...change }; for (const fn of listeners) fn() },
  }
  const parts = {
    store, clock: { now: () => now, setTimer(fn: () => void, delay: Ms) { timers.push({ due: now + delay, fn }); return () => {} } },
    viewNames: ['Airport', 'Close-up', 'Rwy 30L', 'Top-down'], memory: createMemory(() => kept),
    address: { read: () => hash, write(next: string) { hash = next; written.push(next) } },
    openView: (name: string) => { did.push(`view ${name}`); store.setUi({ activeView: name }) },
    goTo: (id: string, follow: boolean) => { did.push(`${follow ? 'follow' : 'fly'} ${id}`); store.setUi({ selected: id as Flight['aircraftId'], following: follow && 'normal' }) },
    say: (text: string | undefined) => did.push(`say ${text}`),
  } as unknown as AddressParts
  startAddress(parts)
  return { did, written, kept: kept.kept, flights, store, state, get hash() { return hash }, stepBack(ms: number) { now -= ms; for (const timer of timers) timer.due -= ms }, advance(ms: number) { for (const end = now + ms; now < end;) { now += 50; const due = timers.filter((t) => t.due <= now); timers = timers.filter((t) => t.due > now); for (const { fn } of due) fn() } } }
}

test('a link opens a view in any spelling, never Close-up or one that is not there', () => {
  assert.deepEqual(page('#view=RWY_30-l').did, ['view Rwy 30L'])
  for (const name of ['close-up', 'rwy99', '__proto__', '']) assert.deepEqual(page(`#view=${name}`).did, [], name)
})

test('without an address the last view comes back; an address says more', () => {
  assert.deepEqual(page('', { 'viewer.view': 'Top-down' }).did, ['view Top-down'])
  assert.deepEqual(page('#view=airport', { 'viewer.view': 'Top-down' }).did, ['view Airport'])
  assert.deepEqual(page('#sel=DAL1', { 'viewer.view': 'Top-down' }).did, [])
  assert.equal(page('', { 'viewer.lighting': 'night' }).state.ui.lighting, 'night')
})

test('it waits 60 s for an aircraft, and keeps the link in the address meanwhile', () => {
  const late = page('#sel=dal300&follow=1')
  late.advance(50_000)
  assert.deepEqual([late.did, late.hash], [[], '#sel=dal300&follow=1'])
  late.flights.set(A.aircraftId, A)
  late.advance(300)
  assert.deepEqual(late.did, ['follow icao:a00300'])
  late.advance(1000)
  assert.equal(late.hash, '#sel=DAL300&follow=1')

  const never = page('#sel=TST 404')
  never.advance(59_500)
  assert.deepEqual(never.did, [])
  never.advance(1000)
  assert.deepEqual(never.did, ['say TST 404 is not in range.'])
  never.advance(6500)
  assert.equal(never.did.length, 1)
  never.advance(2000)
  assert.deepEqual(never.did.slice(1), ['say undefined'])
  never.flights.set(B.aircraftId, flight(B.aircraftId, 'TST404'))
  never.advance(2000)
  assert.deepEqual([never.did.length, never.hash], [2, ''], 'and is then forgotten')
})

test('the 60 s run only while traffic comes in, not in a hidden tab', () => {
  const it = page('#sel=DAL300&follow=1')
  it.advance(20_000)
  it.state.connection.state = 'paused'
  it.advance(300_000)
  assert.deepEqual([it.did, it.hash], [[], '#sel=DAL300&follow=1'])
  it.state.connection.state = 'open'
  it.advance(39_000)
  assert.deepEqual(it.did, [])
  it.flights.set(A.aircraftId, A)
  it.advance(300)
  assert.deepEqual(it.did, ['follow icao:a00300'])
})

test('a clock that the server sets back at the start makes nobody wait longer', () => {
  const it = page('#sel=DAL300')
  it.stepBack(6000)
  it.advance(60_500)
  assert.deepEqual(it.did, ['say DAL300 is not in range.'])
})

test('someone who chooses another aircraft while it waits keeps that one', () => {
  const { store, flights, advance, did } = page('#sel=DAL300')
  flights.set(B.aircraftId, B)
  store.setUi({ selected: B.aircraftId })
  advance(1000)
  flights.set(A.aircraftId, A)
  advance(70_000)
  assert.deepEqual(did, [])
})

test('the address follows the view, the aircraft and Follow, and is written only when it changes', () => {
  const it = page('')
  it.flights.set(A.aircraftId, A)
  it.flights.set(B.aircraftId, B)
  it.store.setUi({ activeView: 'Rwy 30L', selected: A.aircraftId, following: 'normal' })
  it.advance(1000)
  assert.equal(it.hash, '#view=rwy30l&sel=DAL300&follow=1')
  it.store.setUi({ activeView: undefined as never, selected: B.aircraftId, following: false })
  it.advance(1000)
  assert.equal(readLink(it.hash).select, 'icao:a0000a', 'without a callsign, the id')
  it.advance(5000)
  assert.equal(it.written.length, 2)
  // While a camera has the page its choices are not the viewer's.
  it.state.film = {}
  it.store.setUi({ selected: A.aircraftId })
  it.advance(1000)
  assert.equal(it.written.length, 2)
})

test('the address of a recorded flight is left alone', () => {
  const it = page('#flight=x.1.arrival')
  it.store.setUi({ activeView: 'Airport' })
  it.advance(2000)
  assert.equal(it.hash, '#flight=x.1.arrival')
})

test('the chosen view and lighting are remembered', () => {
  const it = page('')
  assert.deepEqual(it.kept, {}, 'nothing before anything is chosen')
  it.store.setUi({ activeView: 'Top-down' })
  it.store.setUi({ lighting: 'day' })
  it.store.setUi({ activeView: 'Close-up' })
  assert.deepEqual(it.kept, { 'viewer.view': 'Top-down', 'viewer.lighting': 'day' })
})
