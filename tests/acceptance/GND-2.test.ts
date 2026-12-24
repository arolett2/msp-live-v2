// GND-2, the rule alone: which data the ground map accepts, to the millisecond, and the reason when it does not.
// SPEC section 10 "Ground map"; docs/ARCHITECTURE-viewer.md section 8.
import assert from 'node:assert/strict'
import type { LivePicture, Ms } from '@msp-live/model'
import { groundFeed } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'
import { pictureOf, surfaceFlight } from '../fixtures/ground.ts'
import { kmsp } from '../fixtures/page.ts'
import { SEC, START } from '../fixtures/resolving.ts'

const NOW = START
acceptance('GND-2', 'simulated, late, future-dated and failing data are refused, each with its reason', { samples: 16 }, (check) => {
  const parked = surfaceFlight('icao:a00101', NOW)
  const verdict = (more: Partial<LivePicture>, lastMessageAt: Ms = NOW, flights = [parked]): string => {
    const feed = groundFeed(pictureOf(NOW, flights, more), kmsp(), NOW, lastMessageAt)
    if (!feed.ok) assert.ok(!('aircraft' in feed), 'a refusal carries no aircraft')
    return feed.ok ? `${feed.aircraft.length} shown` : feed.reason
  }
  const heard = (agoMs: number, ok = true): Partial<LivePicture> => ({ positions: { ok, lastOkAt: NOW - agoMs } })
  for (const [what, got, want] of [
    ['live and fresh', verdict({}), '1 shown'], ['nobody on the ground', verdict({}, NOW, []), '0 shown'],
    ['simulated', verdict({ mode: 'simulated', scenario: 'rush' }), 'simulated'], ['simulated and late', verdict({ mode: 'simulated', ...heard(60 * SEC) }), 'simulated'],
    ['positions 20 s old', verdict(heard(20 * SEC)), '1 shown'], ['just over', verdict(heard(20 * SEC + 1)), 'delayed'],
    // One failed poll is not yet a failure: the last good answer counts for its 20 s.
    ['failing for 20 s', verdict(heard(20 * SEC, false)), '1 shown'], ['just over', verdict(heard(20 * SEC + 1, false)), 'failing'], ['no answer yet, and failing', verdict({ positions: { ok: false } }), 'failing'],
    ['last message 20 s ago', verdict({}, NOW - 20 * SEC), '1 shown'], ['just over', verdict({}, NOW - 20 * SEC - 1), 'server-lost'],
    ['positions 2 s in the future', verdict(heard(-2 * SEC)), '1 shown'], ['just over', verdict(heard(-2 * SEC - 1)), 'future'], ['a day in the future', verdict(heard(-86_400 * SEC)), 'future'],
  ] as const) { assert.equal(got, want, what); check.sample() }
  // One aircraft with a time of its own: "nothing over 2 s in the future". Whether the map refuses all or drops the one is not said;
  // it must not be shown.
  const dated = (aheadMs: number) => groundFeed(pictureOf(NOW, [surfaceFlight('icao:a00102', NOW, { ageMs: -aheadMs })]), kmsp(), NOW, NOW)
  const [slightly, far] = [dated(2 * SEC), dated(2 * SEC + 1)]
  assert.ok(slightly.ok && slightly.aircraft.length === 1 && !slightly.aircraft[0]!.stale, 'clocks may differ by 2 s'); check.sample()
  assert.ok(far.ok ? far.aircraft.length === 0 : far.reason === 'future', 'a report from the future is never shown'); check.sample()
})
