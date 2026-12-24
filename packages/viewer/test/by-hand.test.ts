// A hand on the map while Arrival or Takeoff Cam runs, event by event as a browser sends them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHand } from '@msp-live/viewer'
import type { HandEvent } from '@msp-live/viewer'

function page() {
  const looker = { active: true, turned: [0, 0], factor: 1, turn(x: number, y: number) { this.turned = [this.turned[0]! + x, this.turned[1]! + y] }, zoom(by: number) { this.factor *= by } }
  const hear = createHand(looker)
  let timeStamp = 0
  const send = (type: string, more: Partial<HandEvent> = {}, afterMs = 5): boolean => hear({ type, timeStamp: timeStamp += afterMs, onMap: true, ...more })
  return { looker, send }
}
const REST = ['mousedown', 'pointerup', 'mouseup', 'click'] as const

test('a drag turns by all of its way, and the map sees nothing of it', () => {
  const { looker, send } = page()
  assert.equal(send('pointermove', { x: 5, y: 5 }), false, 'no button is down')
  assert.equal(send('pointerdown', { x: 10, y: 10 }), true)
  for (const [x, y] of [[12, 10], [40, 25], [110, 60]] as const) assert.equal(send('pointermove', { x, y }), true)
  assert.deepEqual(looker.turned, [100, 50])
  for (const type of REST) assert.equal(send(type, { detail: 1 }), true, type)
  assert.equal(send('pointermove', { x: 200, y: 200 }), false)
  assert.deepEqual([looker.turned, looker.factor], [[100, 50], 1])
})

test('a click, also with a trembling hand, turns nothing and reaches nothing', () => {
  const { looker, send } = page()
  send('pointerdown', { x: 10, y: 10 }); send('pointermove', { x: 12, y: 11 })
  for (const type of REST) assert.equal(send(type, { detail: 1 }), true, type)
  assert.deepEqual(looker.turned, [0, 0])
  assert.equal(send('click', { detail: 0 }), false, 'Enter on a button')
})

test('the wheel, a pinch on a trackpad and two fingers go nearer and farther', () => {
  const { looker, send } = page()
  assert.equal(send('wheel', { turnedPx: 100 }), true)
  assert.ok(looker.factor > 1.1 && looker.factor < 1.3, 'away')
  send('wheel', { turnedPx: -100 }, 300)
  assert.ok(Math.abs(looker.factor - 1) < 1e-9)
  send('wheel', { turnedPx: -10, pinched: true }, 300)
  assert.ok(looker.factor < 0.95, 'nearer')
  looker.factor = 1
  send('pointerdown', { pointerId: 1, x: 0, y: 0 }); send('pointerdown', { pointerId: 2, x: 100, y: 0 }); send('pointermove', { pointerId: 2, x: 200, y: 0 })
  assert.deepEqual([looker.factor, looker.turned], [0.5, [0, 0]], 'twice as far apart is half as far away')
})

test('what goes on when the film has ended still does not reach the map; what begins then does', () => {
  const { looker, send } = page()
  send('pointerdown', { x: 0, y: 0 }); send('wheel', { turnedPx: 9 })
  looker.active = false
  looker.factor = 1
  assert.equal(send('pointermove', { x: 90, y: 0 }), true)
  assert.equal(send('wheel', { turnedPx: 9 }, 50), true)
  for (const type of REST) assert.equal(send(type, { detail: 1 }), true, type)
  assert.deepEqual([looker.turned, looker.factor], [[0, 0], 1])
  for (const type of ['pointerdown', ...REST]) assert.equal(send(type, { detail: 1 }, 100), false, type)
  assert.equal(send('wheel', { turnedPx: 9 }, 300), false)
})

test('off the map, and in the Tour, it takes nothing', () => {
  const { looker, send } = page()
  for (const type of ['pointerdown', 'wheel', ...REST]) assert.equal(send(type, { onMap: false, detail: 1 }), false, type)
  looker.active = false
  for (const type of ['pointerdown', 'wheel', ...REST]) assert.equal(send(type, { detail: 1 }), false, type)
})
