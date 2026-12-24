// VIEW-15: the tab is hidden for a while. Every aircraft is moved sideways as the tab goes away, so that what the page
// goes on to predict is wrong, and gliding to the new place can be told from being there at once.
import assert from 'node:assert/strict'
import type { AircraftId, PositionReport } from '@msp-live/model'
import type { TestSurface } from '@msp-live/viewer'
import { acceptance, controlledSource } from '../harness/index.ts'
import {
  KT, SECOND, advance, batchOf, hex, movers, noErrors, openViewer, readings, settled, startFrames, stopFrames, until,
} from '../fixtures/frame-page.ts'
import type { Mover } from '../fixtures/frame-page.ts'

const world = movers(), ASIDE_M = 400
const FLEET: Mover[] = [
  { id: hex(1), callsign: 'TST1', typeCode: 'A320', category: 'A3', eastM: 4000, northM: -15_000, track: 0, kt: 240, heightFt: 6000 },
  { id: hex(2), callsign: 'TST2', typeCode: 'B77W', category: 'A5', eastM: -30_000, northM: 15_000, track: 90, kt: 430, heightFt: 30_000 },
  { id: hex(3), callsign: 'TST3', typeCode: 'C172', category: 'A1', eastM: -12_000, northM: 9000, track: 180, kt: 100, heightFt: 3500 },
]
const GOES: Mover = { id: hex(8), callsign: 'GOES8', typeCode: 'A320', category: 'A3', eastM: 9000, northM: 9000, track: 0, kt: 200, heightFt: 8000 }
const COMES: Mover = { ...GOES, id: hex(9), callsign: 'COMES9', eastM: 12_000 }

// More than 5 s hidden: jump. Both sides of that limit, the two times the spec names, and a short one after a long one.
const HIDDEN = [{ ms: 3_000, jumps: false }, { ms: 4_500, jumps: false }, { ms: 6_000, jumps: true }, { ms: 60_000, jumps: true }, { ms: 3_000, jumps: false }]

acceptance('VIEW-15', 'after a hidden tab aircraft glide, or after more than 5 s jump, to where they are', { browser: true, samples: HIDDEN.length * (FLEET.length + 1), timeoutMs: 170_000 }, async (check) => {
  let moves = 0, changed = false        // how often they were moved aside; whether one has left and one has come
  const aside = (m: Mover, times: number): Mover => (m.track === 0 ? { ...m, eastM: m.eastM + ASIDE_M * times } : m.track === 180 ? { ...m, eastM: m.eastM - ASIDE_M * times } : { ...m, northM: m.northM - ASIDE_M * times })
  const rows = (now: number): PositionReport[] => [...FLEET.map((m) => aside(m, moves)), changed ? COMES : GOES].map((m) => world.report(m, now - 500))
  const source = controlledSource((now) => batchOf(now, rows(now)), { intervalMs: SECOND, idleIntervalMs: SECOND }).source
  const opened = await openViewer(check, { sources: [source], settings: { map: 'plain' } }), { page } = opened
  const connection = () => page.evaluate(() => { const t = viewerTest as TestSurface, { streamOpens, streamMessages } = t.counters(); return { state: t.connection().state, streamOpens, streamMessages } })
  const ids = FLEET.map((m) => m.id)

  for (const { ms, jumps } of HIDDEN) {
    const what = `after ${ms / 1000} s hidden`
    await advance(page, 15_000, { frameMs: 50 }) // well settled before it goes
    const before = await connection()
    assert.equal(before.state, 'open')
    await page.evaluate(() => (viewerTest as TestSurface).setHidden(true))
    moves++
    if (ms === 60_000) changed = true
    await advance(page, ms, { frameMs: 100 })
    const hidden = await connection()
    assert.deepEqual([hidden.state, hidden.streamOpens], ['paused', before.streamOpens], `${what} the stream is closed`)
    assert.ok(hidden.streamMessages <= before.streamMessages + 1, `${hidden.streamMessages - before.streamMessages} messages while hidden`)

    await startFrames(page, ids)
    await page.evaluate(() => (viewerTest as TestSurface).setHidden(false))
    await until(page, 'the stream is open again', () => (viewerTest as TestSurface).connection().state === 'open')
    await settled(page)                // its snapshot has arrived
    const back = await page.evaluate(() => (viewerTest as TestSurface).clock.serverNow)
    assert.equal((await connection()).streamOpens, before.streamOpens + 1, `${what} it is opened once`)
    const [soonAfter] = await readings(page, 500, 500)
    const known = await page.evaluate(() => (viewerTest as TestSurface).ids())
    assert.ok(soonAfter!.level === 'live' && !soonAfter!.banner && !soonAfter!.stale, `${what} all is well: ${JSON.stringify(soonAfter)}`)
    assert.deepEqual([...known].sort(), [...ids, changed ? COMES.id : GOES.id].sort(), `${what} the page knows who is there`); check.sample()
    await advance(page, 9_500)
    const places = await stopFrames(page)

    for (const m of FLEET) {
      const mine = aside(m, moves), mps = m.kt * KT
      // `right` is 0 at the new place and -400 at the old one.
      const frames = places[m.id as AircraftId]!.filter(({ now }) => now > back).map((place) => ({ seconds: (place.now - back) / 1000, ...world.apart(mine, place, place.now) }))
      assert.ok(frames.length > 500, `${m.callsign}: ${frames.length} frames`)
      const at = (seconds: number) => frames.find((frame) => frame.seconds >= seconds)!, left = (seconds: number) => -at(seconds).right / ASIDE_M
      const last = frames.at(-1)!
      if (jumps) {
        // From the very first frame.
        for (const { seconds, ahead, right } of frames) {
          assert.ok(Math.abs(right) <= 3 && ahead <= 5 && ahead >= -0.6 * mps - 5, `${m.callsign} ${what}: ${right.toFixed(0)} m beside and ${ahead.toFixed(0)} m ahead of its true place, ${seconds.toFixed(2)} s later`)
        }
      } else {
        assert.ok(left(0) >= 0.85, `${m.callsign} ${what}: ${(left(0) * 100).toFixed(0)}% of the way is left in the first frame, so it jumped`)
        assert.ok(left(0.5) >= 0.25 && left(0.5) <= 0.97, `${m.callsign} ${what}: ${(left(0.5) * 100).toFixed(0)}% left after 0.5 s`)
        assert.ok(Math.abs(left(9)) <= 0.05, `${m.callsign} ${what}: ${(left(9) * 100).toFixed(0)}% left after 9 s`)
        frames.forEach(({ right }, i) => {
          const step = i ? right - frames[i - 1]!.right : 0
          assert.ok(step <= 0.1 * ASIDE_M && step >= -0.5, `${m.callsign} ${what}: ${step.toFixed(1)} m sideways in one frame`)
          assert.ok(right <= 0.02 * ASIDE_M, `${m.callsign} ${what}: ${right.toFixed(1)} m past its line`)
        })
      }
      assert.ok(last.ahead <= 5 && last.ahead >= -0.6 * mps - 5, `${m.callsign} ${what}: ${last.ahead.toFixed(0)} m ahead of its true place in the end`)
      check.sample()
    }
  }
  await noErrors(opened)
})
