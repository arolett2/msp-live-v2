// The gesture that ends a camera, event by event as a browser sends them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEnding } from '@msp-live/viewer'
import type { HeardEvent } from '@msp-live/viewer'

function page(more: { ends?: boolean } = {}) {
  const state = { filming: true, restoring: false, ended: 0 }
  const hear = createEnding({
    get filming() { return state.filming },
    get restoring() { return state.restoring },
    handleInput() {
      if (more.ends === false) return false
      Object.assign(state, { filming: false, restoring: true, ended: state.ended + 1 })
      return true
    },
  })
  let timeStamp = 0
  const send = (type: string, more: Partial<HeardEvent> = {}, afterMs = 5): boolean => hear({ type, timeStamp: timeStamp += afterMs, onMap: true, onHudToggle: false, ...more })
  return { state, send }
}
const CLICK = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const

test('the whole turn of the wheel that ends a camera is swallowed, also after the way back', () => {
  const { state, send } = page()
  assert.equal(send('wheel'), true)
  for (let i = 0; i < 40; i++) {
    if (i === 12) state.restoring = false
    assert.equal(send('wheel', {}, 50), true, `event ${i}`)
  }
  assert.equal(state.ended, 1)
  assert.equal(send('wheel', {}, 250), false, 'the next turn is an ordinary one')
  assert.equal(send('wheel', {}, 50), false)
})

test('a slow wheel does not stop the way back, but still scrolls the list', () => {
  const { state, send } = page()
  send('wheel')
  assert.equal(send('wheel', {}, 300), true)
  assert.equal(send('wheel', { onMap: false }, 300), false)
  state.restoring = false
  assert.equal(send('wheel', {}, 300), false)
})

test('the click that ends a camera is swallowed whole, and nothing after it', () => {
  const { send } = page()
  for (const type of CLICK) assert.equal(send(type, { detail: 1 }), true, type)
  assert.equal(send('keydown', { key: 'Enter' }), false)
  assert.equal(send('click', { detail: 0 }), false, 'Enter on a button, or a shortcut that presses one')
  for (const type of CLICK) assert.equal(send(type, { detail: 1 }), false, type)
})

test('a drag that ends a camera, and gives no click, leaves the keyboard alive', () => {
  const { send } = page()
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) assert.equal(send(type), true, type)
  assert.equal(send('click', { detail: 0 }), false)
})

test('a key held down ends a camera once and then does nothing until it is pressed again', () => {
  const { state, send } = page()
  assert.equal(send('keydown', { key: 'Escape' }), true)
  assert.equal(send('keydown', { key: 'Escape', repeat: true }, 500), true, 'or it would go on to clear the selection')
  assert.equal(send('keydown', { key: 'ArrowDown', repeat: true }), false)
  assert.equal(send('keydown', { key: 'Escape' }), false)
  assert.equal(state.ended, 1)
})

test('what ends no camera is left alone; Hide HUD is never asked', () => {
  const { state, send } = page({ ends: false })
  for (const type of ['keydown', 'wheel', ...CLICK]) assert.equal(send(type, { key: 'f', detail: 1 }), false, type)
  const other = page()
  for (const type of CLICK) assert.equal(other.send(type, { onHudToggle: true, detail: 1 }), false, type)
  assert.deepEqual([state.ended, other.state.ended], [0, 0])
})
