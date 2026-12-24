// CAM-7 in Node: the session that remembers what the viewer was doing, with stand-in parts that only write down what
// they are asked. SPEC.md C-04: the replay's time, speed and pause come back too, with the selection and Follow.
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { NO_TYPES } from '@msp-live/engine/shared'
import { createCameraSession, endsCamera } from '@msp-live/viewer'
import type { CameraSession, EndReason, FilmState, SessionHandle, SessionInput, SessionParts, ViewerSnapshot } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { NOW, filming, idOf } from '../fixtures/camera-rules.ts'

const CAMERAS = ['arrival', 'takeoff', 'tour'] as const
const key = (name: string, withModifier = false): SessionInput => ({ kind: 'key', key: name, withModifier })
const on = (kind: 'click' | 'wheel', onMap = true): SessionInput => ({ kind, onMap })

// Every item differs from its start value, so one that is left out shows.
const before = (replay: boolean): ViewerSnapshot => ({
  camera: { lon: -93.3, lat: 44.9, heightM: 1234, headingDeg: 77, pitchDeg: -21, rollDeg: 0, fovDeg: 41 },
  ui: {
    selected: idOf(5), following: 'close', filters: { groups: { arriving: true, departing: false, ground: true, passing: false, vehicle: true }, types: { ...NO_TYPES, types: new Set(['CRJ9']) } },
    layers: { labels: false, trails: true, stems: false, surface: true }, lighting: 'night', search: 'dal', sort: 'largest', groundOnly: true, panelSmall: true, hudHidden: false,
    popover: 'filters', openGroups: ['views', 'layers'], activeView: 'Close-up',
  },
  ...(replay ? { replay: { at: NOW - 1_234_567, rate: 10, playing: false } } : {}), address: '#follow=a00005', focus: 'search',
})

interface Asked { film?: FilmState | undefined; letterbox?: boolean | undefined; restored: { snapshot: ViewerSnapshot; toFirstView: boolean; durationMs: number }[]; captured: number; order: string[] }
const session = (first: ViewerSnapshot): { session: CameraSession; asked: Asked } => {
  const asked: Asked = { restored: [], captured: 0, order: [] }
  const parts: SessionParts = {
    // What a second look would find: a camera has moved everything.
    capture() { asked.order.push('capture'); return asked.captured++ === 0 ? structuredClone(first) : { ...before(false), camera: { ...first.camera, heightM: 1 }, address: '#wrong' } },
    async restore(snapshot, { toFirstView, durationMs }) { asked.order.push('restore'); await turn(); asked.restored.push({ snapshot, toFirstView, durationMs }) },
    setFilm(film, look) { asked.order.push(film ? 'film' : 'no film'); asked.film = film; asked.letterbox = look?.letterbox ?? asked.letterbox },
  }
  return { session: createCameraSession(parts), asked }
}
const restored = async (asked: Asked): Promise<Asked['restored']> => {
  for (let i = 0; i < 50 && asked.restored.length === 0; i++) await turn()
  for (let i = 0; i < 5; i++) await turn() // a second one would come now
  return asked.restored
}

acceptance('CAM-7', 'every way of leaving gives back exactly what was there, once', { samples: 52 }, async (check) => {
  const reasons: EndReason[] = ['left', 'finished', 'lost', 'rejected', 'abandoned', 'holding', 'nothing-shown']
  for (const camera of CAMERAS) for (const replay of [false, true]) {
    const snapshot = before(replay)
    for (const reason of reasons) {
      const { session: cameras, asked } = session(snapshot)
      const handle = await cameras.begin(filming(camera), { letterbox: camera === 'tour' })
      assert.equal(asked.order.indexOf('capture') < asked.order.indexOf('film'), true, 'it remembers before it changes anything')
      assert.deepEqual([asked.film, asked.letterbox, cameras.active, handle.ended], [filming(camera), camera === 'tour', filming(camera), false])
      handle.setShot(filming(camera, 'side'))
      assert.deepEqual([asked.film?.shot, cameras.active?.shot], ['side', 'side'])
      await handle.end(reason)
      const [first, second] = await restored(asked), what = `${camera}, ${replay ? 'mid-replay' : 'live'}, ${reason}`
      assert.deepEqual(first?.snapshot, snapshot, what)
      // Only a Tour that plays to its end finishes on Airport.
      assert.equal(first!.toFirstView, camera === 'tour' && reason === 'finished', what)
      assert.ok(first!.durationMs >= 0 && first!.durationMs <= 2000, `${what}: back within 2 s`)
      assert.equal(second, undefined, `${what}: once`)
      assert.deepEqual([handle.ended, cameras.active, asked.film], [true, undefined, undefined], what)
      check.sample()
    }
    for (const input of camera === 'tour' ? [key('Escape'), on('click'), on('wheel')] : [key('Escape')]) {
      const { session: cameras, asked } = session(snapshot)
      const handle = await cameras.begin(filming(camera), { letterbox: false })
      assert.equal(cameras.handleInput(input), true, 'the event does nothing else: the click selects nothing')
      // At once: the very next event finds no camera, and is an ordinary one again.
      assert.deepEqual([handle.ended, cameras.active, cameras.handleInput(input)], [true, undefined, false])
      const got = await restored(asked)
      assert.deepEqual(got.map(({ snapshot, toFirstView }) => [snapshot, toFirstView]), [[snapshot, false]])
      // The camera's own code may still call end() after that.
      await handle.end('finished')
      assert.equal((await restored(asked)).length, 1)
      assert.equal(asked.film, undefined)
      check.sample()
    }
  }
})

acceptance('CAM-7', 'a camera that follows another gives back what was there before the first', { samples: 9 }, async (check) => {
  for (const first of CAMERAS) for (const second of CAMERAS) {
    const snapshot = before(true), { session: cameras, asked } = session(snapshot)
    const one = await cameras.begin(filming(first), { letterbox: first === 'tour' })
    const two: SessionHandle = await cameras.begin(filming(second, 'side', idOf(2)), { letterbox: second === 'tour' })
    assert.deepEqual([one.ended, two.ended, cameras.active?.subject, asked.film?.subject, asked.letterbox], [true, false, idOf(2), idOf(2), second === 'tour'])
    // The first one's runner is late to notice. It must not end or change the second.
    await one.end('finished')
    one.setShot(filming(first, 'rollout'))
    assert.deepEqual([two.ended, cameras.active?.shot, asked.film?.shot], [false, 'side', 'side'])
    const already = asked.restored.length
    await two.end('left')
    for (let i = 0; i < 10; i++) await turn()
    const last = asked.restored.at(-1)
    assert.ok(last && asked.restored.length > already, 'it is put back')
    assert.deepEqual([last.snapshot, last.toFirstView], [snapshot, false], `${first}, then ${second}`)
    check.sample()
  }
})

acceptance('CAM-7', 'which keys, clicks and turns of the wheel end which camera', { samples: 40 }, async (check) => {
  await check.row('P-H18', () => {
    for (const input of [key('Escape'), key('x'), key('t'), key(' '), key('ArrowLeft'), key('1'), key('Enter'), on('click'), on('wheel'), on('click', false), on('wheel', false)]) {
      assert.equal(endsCamera('tour', input), true, `the Tour: ${JSON.stringify(input)}`); check.sample()
    }
    for (const input of [key('u'), key('U'), key('c', true), key('l', true), key('+', true)]) { assert.equal(endsCamera('tour', input), false, `the Tour: ${JSON.stringify(input)}`); check.sample() }
  })
  for (const camera of ['arrival', 'takeoff'] as const) {
    assert.equal(endsCamera(camera, key('Escape')), true, camera); check.sample()
    // On the map they look around: C-143.
    for (const input of [on('click'), on('wheel'), key('x'), key('u'), key('f'), key('1'), key('c', true), on('click', false), on('wheel', false)]) { assert.equal(endsCamera(camera, input), false, `${camera}: ${JSON.stringify(input)}`); check.sample() }
  }
  // The same through the session: an event that ends nothing is left to the page, and without a camera every event is.
  const { session: cameras, asked } = session(before(false))
  assert.equal(cameras.handleInput(key('Escape')), false); check.sample()
  const handle = await cameras.begin(filming('arrival'), { letterbox: false })
  assert.deepEqual([cameras.handleInput(key('f')), cameras.handleInput(on('click', false)), handle.ended], [false, false, false]); check.sample()
  await handle.end('left')
  assert.equal((await restored(asked)).length, 1)
  const tour = await cameras.begin(filming('tour'), { letterbox: true })
  assert.deepEqual([cameras.handleInput(key('u')), tour.ended, cameras.handleInput(key('x')), tour.ended], [false, false, true, true]); check.sample(2)
})
