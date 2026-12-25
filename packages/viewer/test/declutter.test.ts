import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASKED_FOR, claimOf, createDeclutter } from '@msp-live/viewer'
import type { LabelClaim, LabelWish } from '@msp-live/viewer'

const wish = (key: string, x: number, priority: number): LabelWish => ({ key, priority, rect: { x, y: 0, width: 60, height: 20 } })
function make() {
  let now = 1_768_500_000_000
  const choice = createDeclutter()
  return { choice, check(times: number, ...wishes: LabelWish[]) { for (let i = 0; i < times; i++) choice.check(now += 120, wishes, [{ x: 500, y: 0, width: 100, height: 100 }]) }, solid: (key: string) => choice.opacity(key, now + 150) === 1 }
}

test('a label that is there keeps its place against a slightly better claim, not against a much better one', () => {
  const { check, solid } = make()
  check(5, wish('there', 0, 450))
  check(20, wish('there', 0, 450), wish('near', 30, 489))
  assert.deepEqual([solid('there'), solid('near')], [true, false])
  check(20, wish('there', 0, 450), wish('better', 30, 491))
  assert.deepEqual([solid('there'), solid('better')], [false, true])
})

test('a label stays away for 1.2 s after it went, and then waits for two checks', () => {
  const { check, solid } = make(), low = wish('low', 0, 300)
  check(2, low)
  check(1, low, wish('high', 30, 500))
  check(9, low)                        // 1,080 ms later
  assert.equal(solid('low'), false)
  check(2, low)
  assert.equal(solid('low'), true)
})

test('one that is asked for comes at once, also on a panel, but two of them do not lie on each other', () => {
  const { check, solid, choice } = make()
  check(1, wish('hovered', 510, ASKED_FOR), wish('other', 520, 800))
  assert.deepEqual([solid('hovered'), solid('other')], [true, false])
  check(1, wish('hovered', 510, ASKED_FOR), wish('selected', 530, 1000))
  assert.deepEqual([solid('hovered'), solid('selected'), choice.changes], [false, true, 3])
})

const plain: LabelClaim = {
  selected: false, hovered: false, emergency: false, switchedOn: true, kind: 'jet', role: 'passing', named: true, onSurface: false, groundSpeedKt: 200, distanceM: 0, cameraHeightM: 1000, drawnPx: 30,
}
const claim = (change: Partial<LabelClaim>) => claimOf({ ...plain, ...change })

test('the order of claims: selected, hovered, arriving and departing, moving, passing, parked', () => {
  const list = [
    claim({ selected: true }), claim({ hovered: true }), claim({ role: 'arriving' }), claim({ onSurface: true, role: 'ground', groundSpeedKt: 3 }), claim({}), claim({ onSurface: true, role: 'ground', groundSpeedKt: 2.9 }),
  ]
  assert.deepEqual(list, [1000, ASKED_FOR, 600, 500, 450, 300])
  assert.equal(claim({ distanceM: 10_000 }), 440, 'the nearer one of two equals')
  assert.ok(claim({ role: 'arriving', distanceM: 1e6 })! > claim({ onSurface: true })!)
})

test('who calls for help has a label before all that nobody asked for, also where others have none', () => {
  const calls = claim({ emergency: true, switchedOn: false, named: false, distanceM: 1e6 })!
  assert.ok(calls < ASKED_FOR && calls > claim({ role: 'arriving' })!)
  assert.deepEqual([claim({ emergency: true, selected: true }), claim({ emergency: true, film: { subject: false, close: true }, drawnPx: 0 })], [1000, undefined])
})

test('who has none, unless asked for', () => {
  const parked = { onSurface: true, role: 'ground', groundSpeedKt: 0 } as const
  for (const change of [{ kind: 'vehicle' }, { named: false }, { switchedOn: false }, { ...parked, distanceM: 5501 }, { ...parked, groundSpeedKt: 20, cameraHeightM: 25_001 }] as Partial<LabelClaim>[]) {
    assert.equal(claim(change), undefined, JSON.stringify(change))
    assert.equal(claim({ ...change, selected: true }), 1000)
    assert.equal(claim({ ...change, hovered: true }), ASKED_FOR)
  }
  assert.notEqual(claim({ ...parked, distanceM: 5499 }), undefined)
  assert.notEqual(claim({ cameraHeightM: 25_001 }), undefined, 'one in the air')
})

test('while a camera runs: its subject, and those that arrive or depart in the air', () => {
  const wide = { subject: false, close: false }, close = { subject: false, close: true }
  assert.equal(claim({ film: { subject: true, close: true }, onSurface: true, switchedOn: false, drawnPx: 90 }), 1000)
  assert.equal(claim({ film: { subject: true, close: false }, drawnPx: 91 }), undefined, 'the caption names it')
  assert.equal(claim({ film: wide }), undefined)
  assert.equal(claim({ film: wide, role: 'departing', onSurface: true }), undefined)
  assert.equal(claim({ film: wide, role: 'departing' }), 600)
  assert.equal(claim({ film: close, role: 'departing', drawnPx: 0 }), undefined, 'neither icon nor model')
  assert.equal(claim({ film: close, role: 'departing', drawnPx: 30 }), 600)
})
