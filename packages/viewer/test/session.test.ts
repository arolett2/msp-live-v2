import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { createCameraSession, endsCamera } from '@msp-live/viewer'
import type { FilmState, ViewerSnapshot } from '@msp-live/viewer'

const film = (camera: FilmState['camera']): FilmState => ({ camera, shot: 'one', close: true })

test('a camera asked for while the last one is still being put back waits, and then remembers the real place', async () => {
  const log: string[] = []
  let letGo = (): void => {}, place = 'home'
  const session = createCameraSession({
    capture() { log.push(`capture ${place}`); return { address: place } as ViewerSnapshot },
    async restore({ address }) { place = 'on the way'; await new Promise<void>((resolve) => { letGo = resolve }); place = address; log.push(`back ${address}`) },
    setFilm(state) { log.push(state ? state.camera : 'none') },
  })
  const first = await session.begin(film('arrival'), { letterbox: false })
  void first.end('finished')
  const second = session.begin(film('takeoff'), { letterbox: false })
  await turn()
  assert.deepEqual(log, ['capture home', 'arrival', 'none'])
  letGo()
  assert.equal((await second).ended, false)
  assert.deepEqual(log.slice(3), ['back home', 'capture home', 'takeoff'])
})

test('what cannot be put back does not keep the next camera from starting', async () => {
  const session = createCameraSession({ capture: () => ({}) as ViewerSnapshot, restore: () => Promise.reject(new Error('made to fail')), setFilm() {} })
  const first = await session.begin(film('arrival'), { letterbox: false })
  const failing = first.end('lost'), next = session.begin(film('tour'), { letterbox: true })
  await assert.rejects(failing, /made to fail/)
  assert.equal((await next).ended, false)
})

test('Shift on its way to a capital U does not end the Tour', () => {
  assert.equal(endsCamera('tour', { kind: 'key', key: 'Shift', withModifier: false }), false)
})
