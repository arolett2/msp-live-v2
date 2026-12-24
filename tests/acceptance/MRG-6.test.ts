// MRG-6: when an aircraft is held, and when it goes (SPEC section 7, "When an aircraft disappears"). Sources are polled
// every 2 s. "Listed" is the time of the last good answer that had the aircraft.
import assert from 'node:assert/strict'
import type { AircraftId, Ms } from '@msp-live/model'
import { acceptance, createTestApp, pushedSource } from '../harness/index.ts'
import type { Check, TestApp, TestAppOptions } from '../harness/index.ts'
import { aircraft, feed, flightOf, mustHave, POLL_MS, rowAt, seconds, START, watch, watchUntil } from '../fixtures/merge.ts'
import type { Feed } from '../fixtures/merge.ts'

const open = async (check: Check, feeds: Feed[], settings: TestAppOptions['settings'] = {}): Promise<TestApp> => {
  const app = await createTestApp({ pack: 'testfield', startMs: START, sources: feeds.map(({ source }) => source), settings })
  check.after(() => app.close())
  return app
}
// Rows of these aircraft, each heard half a second ago.
const rows = (now: Ms, ...numbers: number[]) => numbers.map((n) => rowAt(n, now - 500))
const lastGood = (source: Feed): Ms => source.good.at(-1)!
// Just after an answer, so that a change is seen by the next one, 2 s later.
const nextAnswer = async (app: TestApp, source: Feed): Promise<Ms> => {
  const before = source.good.length
  await watchUntil(app, 10_000, `an answer from ${source.id}`, () => source.good.length > before)
  return lastGood(source)
}
// It must be there until `stays` and gone from `gone` on. Both count from `from`.
const mustGo = async (check: Check, app: TestApp, id: AircraftId, from: Ms, staysMs: number, goneMs: number, about: string, look: (now: Ms) => void = () => {}): Promise<void> => {
  await watch(app, from + goneMs + 5_000 - app.clock.now(), (now) => {
    const there = flightOf(app, id) !== undefined
    if (now - from <= staysMs) assert.ok(there, `${about}: gone after ${seconds(from, now)}`)
    if (now - from >= goneMs) assert.ok(!there, `${about}: still there after ${seconds(from, now)}`)
    look(now); check.sample()
  })
}

const [A, B, C, D] = [aircraft(1), aircraft(2), aircraft(3), aircraft(4)]

acceptance('MRG-6', 'removed 30 s after the first good answer without it; a return starts the count again', { samples: 80 }, async (check) => {
  let listed = [1, 2]
  const main = feed('main', (now) => rows(now, ...listed))
  const app = await open(check, [main])
  await watch(app, 10_000)

  // Away for 24 s, back for one answer, away for 24 s: never 30 s in one go.
  await nextAnswer(app, main)
  for (let round = 0; round < 2; round++) {
    listed = [1]
    await watch(app, 24_000, (now) => { assert.equal(mustHave(app, B, `after ${seconds(START, now)}`).held, false, 'held though its source works'); check.sample() })
    listed = [1, 2]
    await nextAnswer(app, main)
  }

  listed = [1]
  const missedAt = lastGood(main) + POLL_MS
  await mustGo(check, app, B, missedAt, 29_000, 31_000, 'left out of good answers', () => {
    assert.equal(mustHave(app, A, 'beside it').held, false)
    const flight = flightOf(app, B)
    if (flight) assert.equal(flight.held, false, 'held though its source works')
  })
})

acceptance('MRG-6', 'a healthy but empty answer: nothing goes at once, everything after 30 s', { samples: 70 }, async (check) => {
  let empty = false
  const main = feed('main', (now) => empty ? [] : rows(now, 1, 2, 3))
  const app = await open(check, [main])
  await watch(app, 10_000)
  await nextAnswer(app, main)
  empty = true
  await nextAnswer(app, main)
  assert.equal(app.flights().length, 3, 'one empty answer removed aircraft'); check.sample()
  empty = false
  await watch(app, 40_000, () => { assert.equal(app.flights().length, 3); check.sample() })
  await nextAnswer(app, main)
  empty = true
  const missedAt = lastGood(main) + POLL_MS
  await mustGo(check, app, C, missedAt, 29_000, 31_000, 'empty answers')
  assert.deepEqual(app.flights(), [])
})

acceptance('MRG-6', 'a position over 60 s old counts as absent, though its source still lists it', { samples: 80 }, async (check) => {
  let stoppedAt: Ms | undefined
  const main = feed('main', (now) => [...rows(now, 1), rowAt(2, stoppedAt ?? now)])
  const app = await open(check, [main])
  await watch(app, 10_000)
  stoppedAt = await nextAnswer(app, main)
  // Listed in vain from 60 s on; the first answer after that starts the 30 s.
  await mustGo(check, app, B, stoppedAt, 88_000, 95_000, 'the same report again and again', () => {
    const flight = flightOf(app, B)
    if (flight) assert.equal(flight.position.observedAt, stoppedAt, 'the same report became news')
    mustHave(app, A, 'beside it')
  })
})

acceptance('MRG-6', 'one source fails: what another full source sees decides', { samples: 150 }, async (check) => {
  const main = feed('main', (now) => rows(now, 1, 2))
  const other = feed('other', (now) => rows(now, 2, 3))
  const app = await open(check, [main, other], { priority: { positions: ['main', 'other'] } })
  // While both work, an aircraft stays as long as one of them lists it.
  await watch(app, 100_000, () => { for (const id of [A, B, C]) mustHave(app, id, 'while both work'); check.sample() })

  const listedAt = await nextAnswer(app, main)
  main.down = true
  await mustGo(check, app, A, listedAt, 29_000, 37_000, 'only the failed source had it', (now) => {
    assert.equal(mustHave(app, C, 'of the working source').held, false)
    const lost = flightOf(app, A)
    if (lost) assert.equal(lost.held, false, 'held though a full source works')
    const both = mustHave(app, B, 'in both')
    if (now - listedAt >= 8_000) assert.deepEqual([both.position.source, both.held], ['other', false])
  })
  await watch(app, 60_000, () => { assert.deepEqual(app.flights().map((flight) => flight.aircraftId).sort(), [B, C]); check.sample() })
})

acceptance('MRG-6', 'all sources fail for 3 min: everything is held, the count pauses, and goes on when they return', { samples: 200, timeoutMs: 60_000 }, async (check) => {
  // 1 comes back. 2 goes missing 20 s before the failure. 3 is there until the failure and not after it. 4 is new.
  let numbers = [1, 2, 3]
  const main = feed('main', (now) => rows(now, ...numbers))
  const other = feed('other', (now) => rows(now, ...numbers))
  const app = await open(check, [main, other])
  await watch(app, 10_000)
  await nextAnswer(app, main)
  numbers = [1, 3]
  const missedAt = await nextAnswer(app, main)
  await watch(app, 20_000)
  const failedAt = lastGood(main)
  assert.equal(failedAt - missedAt, 20_000)
  main.down = other.down = true
  const held = (now: Ms) => {
    for (const id of [A, B, C]) {
      const flight = mustHave(app, id, `${seconds(failedAt, now)} into the failure`)
      if (now - failedAt >= 4_000) assert.equal(flight.held, true, `not held ${seconds(failedAt, now)} into the failure`)
      // Held means the last known position, with its own time.
      if (id !== B) assert.equal(flight.position.observedAt, failedAt - 500)
    }
    check.sample()
  }
  await watch(app, 180_000, held)

  numbers = [1, 4]
  main.down = other.down = false
  await watchUntil(app, 6 * 60_000, 'an answer after the failure', () => lastGood(main) > failedAt || lastGood(other) > failedAt, (now) => {
    if (lastGood(main) === failedAt && lastGood(other) === failedAt) held(now)
  })
  const backAt = main.good.concat(other.good).filter((at) => at > failedAt).reduce((a, b) => Math.min(a, b))
  const look = (now: Ms) => {
    const when = `${seconds(backAt, now)} after the return`
    const back = mustHave(app, A, when)
    assert.equal(back.held, false, `still held ${when}`)
    assert.ok(now - back.position.observedAt <= 5_000, `an old position ${when}`)
    assert.equal(mustHave(app, D, when).held, false)
    // 2 had 20 to 22 of its 30 s behind it. 3 starts now.
    if (now - backAt <= 6_000) mustHave(app, B, when)
    if (now - backAt >= 14_000) assert.equal(flightOf(app, B), undefined, `the pause threw away its count: there ${when}`)
    const lost = now - backAt <= 28_000 ? mustHave(app, C, when) : flightOf(app, C)
    if (lost) assert.equal(lost.held, false, `held ${when}, though the sources work`)
    if (now - backAt >= 35_000) assert.equal(lost, undefined, `there ${when}`)
    check.sample()
  }
  look(app.clock.now())
  await watch(app, 45_000, look)
})

acceptance('MRG-6', 'with no source at all working, aircraft are held for as long as it takes', { samples: 700, timeoutMs: 60_000 }, async (check) => {
  const main = feed('main', (now) => rows(now, 1))
  const app = await open(check, [main])
  await watch(app, 10_000)
  const failedAt = await nextAnswer(app, main)
  main.down = true
  // The limit of 10 minutes is for when a partial source works.
  await watch(app, 12 * 60_000, (now) => {
    const flight = mustHave(app, A, `${seconds(failedAt, now)} into the failure`)
    if (now - failedAt >= 4_000) assert.equal(flight.held, true)
    check.sample()
  })
})

acceptance('MRG-6', 'a standby takes over while an aircraft lands, and hands back', { samples: 75, timeoutMs: 60_000 }, async (check) => {
  // 1 lands, 2 is seen by the main source only, 3 by the standby only.
  let landsAt = Infinity
  const landing = (now: Ms, offset: number) => {
    const at = now - 500
    const down = at >= landsAt
    return rowAt(1, at, down ? { ground: 'ground', altBaroFt: 0 } : { altBaroFt: Math.min(3000, 100 + Math.max(0, landsAt - at) / 100) }, offset)
  }
  const main = feed('main', (now) => [landing(now, 0), ...rows(now, 2)])
  const spare = feed('spare', (now) => [landing(now, 0.001), ...rows(now, 3)])
  const app = await open(check, [main, spare], { sources: { spare: { standby: true } } })
  await watch(app, 20_000)
  assert.equal(flightOf(app, C), undefined, 'the standby was asked while the main source worked')

  const failedAt = await nextAnswer(app, main)
  landsAt = failedAt + 30_000
  main.down = true
  let observedAt = 0
  const from: string[] = []
  const lander = (now: Ms) => {
    const flight = mustHave(app, A, `${seconds(failedAt, now)} after the failure`)
    assert.ok(flight.position.observedAt >= observedAt, 'observedAt went back')
    observedAt = flight.position.observedAt
    if (from.at(-1) !== flight.position.source) from.push(flight.position.source)
    if (now - failedAt >= 8_000) {
      assert.equal(flight.held, false, 'held though the standby sees it')
      assert.ok(now - observedAt <= 6_000, `its position is ${seconds(observedAt, now)} old`)
    }
    assert.equal(flight.position.ground, observedAt >= landsAt ? 'ground' : 'air')
  }
  await watchUntil(app, 8_000, 'an answer from the standby', () => spare.good.length > 0, lander)
  const tookOverAt = spare.good[0]!
  // The standby covers the area, so it decides about 2: neither held for ever nor gone at once.
  await mustGo(check, app, B, tookOverAt, failedAt + 29_000 - tookOverAt, 35_000, 'only the main source had it', (now) => {
    lander(now)
    if (now > tookOverAt + 1000) mustHave(app, C, 'which the standby lists')
  })
  assert.deepEqual(from, ['main', 'spare'])

  main.down = false
  await watchUntil(app, 3 * 60_000, 'the return of the main source', () => lastGood(main) > failedAt, lander)
  const backAt = main.good.find((at) => at > failedAt)!
  // The standby rests again, so the main source decides about 3.
  await mustGo(check, app, C, backAt, 25_000, 37_000, 'only the standby had it', (now) => {
    lander(now)
    const lost = flightOf(app, C)
    if (lost) assert.equal(lost.held, false, 'held though the main source works')
    if (now - backAt >= 4_000) assert.equal(mustHave(app, B, 'which is back').held, false)
  })
  assert.ok(lastGood(spare) <= backAt + 2 * POLL_MS, 'the standby is still asked')
  assert.deepEqual(from, ['main', 'spare', 'main'])
})

acceptance('MRG-6', 'only a partial receiver works: others are held for at most 10 min, its own are its own', { samples: 700, timeoutMs: 60_000 }, async (check) => {
  // 1 is in the main source only, 2 in both, 3 in the receiver only, and it leaves during the failure.
  let near = [2, 3]
  const main = feed('main', (now) => rows(now, 1, 2))
  const receiver = feed('receiver', (now) => rows(now, ...near))
  const app = await open(check, [main, receiver], { sources: { receiver: { partial: true } }, priority: { positions: ['main', 'receiver'] } })
  // A receiver that does not hear an aircraft says nothing about it.
  await watch(app, 70_000, () => { for (const id of [A, B, C]) assert.equal(mustHave(app, id, 'while both work').held, false); check.sample() })

  const failedAt = await nextAnswer(app, main)
  main.down = true
  let leftAt = Infinity
  await watch(app, 11 * 60_000, (now) => {
    const when = `${seconds(failedAt, now)} into the failure`
    const far = flightOf(app, A)
    if (now - failedAt <= 9 * 60_000 + 55_000) {
      assert.ok(far, `gone ${when}`)
      if (now - failedAt >= 4_000) assert.equal(far.held, true, `not held ${when}`)
    }
    if (now - failedAt >= 10 * 60_000 + 40_000) assert.equal(far, undefined, `still held ${when}`)

    const both = mustHave(app, B, when)
    if (now - failedAt >= 8_000) assert.deepEqual([both.position.source, both.held], ['receiver', false], `${when}, though the receiver hears it`)

    if (now - failedAt === 120_000) { near = [2]; leftAt = lastGood(receiver) + POLL_MS }
    const own = flightOf(app, C)
    if (now - leftAt <= 29_000 || leftAt === Infinity) assert.ok(own, `the receiver's own aircraft is gone ${when}`)
    if (own) assert.equal(own.held, false, `the receiver's own aircraft is held ${when}`)
    if (now - leftAt >= 31_000) assert.equal(own, undefined, `the receiver's own aircraft is still there ${when}`)
    check.sample()
  })
})

acceptance('MRG-6', 'a partial receiver never removes what the main source had, and the main source never waits for it', { samples: 35 }, async (check) => {
  let numbers = [1, 2]
  const main = feed('main', (now) => rows(now, ...numbers))
  const receiver = feed('receiver', (now) => rows(now, 3))
  const app = await open(check, [main, receiver], { sources: { receiver: { partial: true } } })
  await watch(app, 10_000)
  await nextAnswer(app, main)
  numbers = [1]
  await mustGo(check, app, B, lastGood(main) + POLL_MS, 29_000, 31_000, 'the main source alone decides', () => { mustHave(app, A, 'beside it'); mustHave(app, C, 'of the receiver') })
})

acceptance('MRG-6', 'an aircraft known from a stream alone goes 60 s after its last report', { samples: 100 }, async (check) => {
  const stream = pushedSource({ id: 'stream', provides: ['positions'] })
  const app = await createTestApp({ pack: 'testfield', startMs: START, sources: [stream.source] })
  check.after(() => app.close())
  await app.advance(1000)
  const lastAt = app.clock.now()
  stream.push({ providerNow: lastAt, positions: [rowAt(1, lastAt), rowAt(2, lastAt)] })
  await app.advance(0)
  assert.equal(app.flights().length, 2)
  // 2 goes on reporting. Its batches leave 1 out, which means nothing.
  await watch(app, 70_000, (now) => {
    stream.push({ providerNow: now, positions: [rowAt(2, now)] })
    const there = flightOf(app, A) !== undefined
    if (now - lastAt <= 59_000) assert.ok(there, `gone ${seconds(lastAt, now)} after its last report`)
    if (now - lastAt >= 62_000) assert.ok(!there, `still there ${seconds(lastAt, now)} after its last report`)
    mustHave(app, B, 'which still reports')
    check.sample(2)
  })
})

acceptance('MRG-6', 'a slow source that still lists an aircraft must agree before it goes', { samples: 200 }, async (check) => {
  // Asked every 40 s, so between its answers 30 s of the other's pass without the aircraft.
  let listed = [1, 2]
  const main = feed('main', (now) => rows(now, 1))
  const slow = feed('slow', (now) => rows(now, ...listed))
  slow.source = { ...slow.source, intervalMs: 40_000, idleIntervalMs: 40_000 }
  const app = await open(check, [main, slow])
  await watch(app, 200_000, (now) => { assert.equal(mustHave(app, B, `after ${seconds(START, now)}, listed by the slow source`).held, false); check.sample() })
  assert.ok(slow.good.length >= 5)
  listed = [1]
  await watchUntil(app, 45_000, 'an answer from the slow source without it', () => app.clock.now() - lastGood(slow) < 1000 && lastGood(slow) > START + 200_000)
  await mustGo(check, app, B, lastGood(slow), 0, 35_000, 'neither lists it')
})

acceptance('MRG-6', 'held twice, together for over 10 min: the limit counts from each failure', { samples: 540, timeoutMs: 60_000 }, async (check) => {
  const main = feed('main', (now) => rows(now, 1))
  const receiver = feed('receiver', (now) => rows(now, 3))
  const app = await open(check, [main, receiver], { sources: { receiver: { partial: true } } })
  // With a failure of 270 s the wait for the next question, which doubles from 5 s, ends 315 s after the last answer.
  let heldMs = 0
  for (const time of ['first', 'second']) {
    await watch(app, 10_000)
    const failedAt = await nextAnswer(app, main)
    main.down = true
    await watch(app, 270_000, (now) => {
      const flight = mustHave(app, A, `${seconds(failedAt, now)} into the ${time} failure`)
      if (now - failedAt >= 4_000) assert.equal(flight.held, true)
      check.sample()
    })
    main.down = false
    await watchUntil(app, 90_000, 'the return of the main source', () => lastGood(main) > failedAt, () => { mustHave(app, A, `before the end of the ${time} failure`) })
    assert.equal(mustHave(app, A, 'which is back').held, false)
    heldMs += app.clock.now() - failedAt
  }
  assert.ok(heldMs > 10 * 60_000 + 10_000, `held for only ${heldMs / 1000} s in all`)
})

acceptance('MRG-6', 'one that was removed starts anew, but a wanted one is remembered for 60 s more', { samples: 6 }, async (check) => {
  // 1 and 3 are wanted, 2 is not. All fly level, so `asOf` of the phase says how far back the memory goes.
  let listed = [1, 2, 3, 4]
  const main = feed('main', (now) => rows(now, ...listed))
  const app = await open(check, [main])
  await watch(app, 10_000)
  await nextAnswer(app, main)
  listed = [4]
  const missedAt = lastGood(main) + POLL_MS, first = mustHave(app, A, 'at the start').phase.asOf
  for (const id of [A, B, C]) assert.equal(mustHave(app, id, 'at the start').phase.asOf, first)
  await watch(app, missedAt + 34_000 - app.clock.now(), (now) => {
    if ((now - START) % 5000 === 0) for (const id of [A, C]) if (flightOf(app, id)) void app.get(`/api/v1/flights/${encodeURIComponent(id)}`)
  })
  for (const id of [A, B, C]) { assert.equal(flightOf(app, id), undefined, `${id} is still there`); check.sample() }

  // Removed at 30 s. 1 and 2 return 50 to 55 s after that, 3 more than 60 s after it.
  await watch(app, missedAt + 80_000 - app.clock.now())
  listed = [1, 2, 4]
  await nextAnswer(app, main)
  assert.equal(mustHave(app, A, 'which is back').phase.asOf, first, 'a wanted one was forgotten within 60 s'); check.sample()
  const anew = mustHave(app, B, 'which is back')
  assert.equal(anew.phase.asOf, anew.position.observedAt, 'one that nobody wanted is still remembered'); check.sample()
  await watch(app, missedAt + 100_000 - app.clock.now())
  listed = [1, 2, 3, 4]
  await nextAnswer(app, main)
  const late = mustHave(app, C, 'which is back')
  assert.equal(late.phase.asOf, late.position.observedAt, 'a wanted one is remembered for more than 60 s'); check.sample()
})
