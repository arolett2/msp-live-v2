import assert from 'node:assert/strict'
import type { Flight, PositionReport, Source } from '@msp-live/model'
import type { Storage } from '@msp-live/server'
import { acceptance, createTestApp, testPack, weatherSource } from '../harness/index.ts'
import type { TestApp } from '../harness/index.ts'
import { HOUR, LISTING, MIN, SEC, START, feed, finalReport, landingEnd, listed, listing, onCentreline, orbitReport, parkedReport, readable } from '../fixtures/resolving.ts'

const pack = () => testPack('testfield')
const OPEN = 'open-feed', CLOSED = 'closed-feed'
const LANDER = 'icao:d00001', CIRCLER = 'icao:d00002', FRESH = 'icao:d00003', SECRET = 'icao:d00004', PARKED = 'icao:d00005'
const TOUCHDOWN = START + 100 * SEC, OUT_OF_REACH = TOUCHDOWN - 25 * SEC

// What may be recorded. It loses the lander 25 s before the touchdown and hears two aircraft only by multilateration.
const open = () => feed((now) => [
  ...(now < OUT_OF_REACH ? [finalReport(LANDER, now, TOUCHDOWN - now, pack(), { method: 'mlat', callsign: 'DAL100' })] : []),
  orbitReport(CIRCLER, now, pack(), { method: 'mlat', callsign: 'DAL200' }),
  orbitReport(FRESH, now + 60 * SEC, pack(), { observedAt: now, callsign: 'DAL300' }),
  parkedReport(PARKED, now, pack(), { callsign: 'DAL400' }),
], { id: OPEN, intervalMs: 2000, idleIntervalMs: 2000 })

// What may not. It wins the lander and the circler by direct reception, and says other things of them: the landing, and
// a descent. It loses the third with old reports. One aircraft it alone sees. It answers at other times than the open one.
const landerSeen = (now: number): PositionReport => {
  const rolled = (now - TOUCHDOWN) / SEC, end = landingEnd(pack())
  if (rolled < 0) return finalReport(LANDER, now, TOUCHDOWN - now, pack(), { callsign: 'DAL100', registration: 'N1SECRET' })
  const s = Math.min(rolled, 50)
  return { aircraftId: LANDER, observedAt: now, ...onCentreline(end, -(60 * s - 0.6 * s * s)), ground: 'ground', groundSpeedKt: Math.round(117 - 2.34 * s), trackDeg: end.trueBearingDeg, method: 'adsb', callsign: 'DAL100', category: 'A3' }
}
const closed = () => feed((now) => {
  const circling = orbitReport(CIRCLER, now, pack(), { callsign: 'DAL200', squawk: '4242' })
  return [landerSeen(now), { ...circling, altBaroFt: circling.altBaroFt! - 400, baroRateFpm: -1500 },
    orbitReport(FRESH, now + 52 * SEC, pack(), { observedAt: now - 8 * SEC, method: 'other', callsign: 'OLD300' }), orbitReport(SECRET, now + 200 * SEC, pack(), { observedAt: now, callsign: 'DAL500' })]
}, { id: CLOSED, mayRecord: false, intervalMs: 3000, idleIntervalMs: 3000 })

// 200 s with a restart in the middle. Whatever fails, fails and recovers inside it.
const run = async (sources: Source[], failing?: { fail?: Error | undefined }): Promise<{ disk: Storage; early: Flight[]; late: Flight[]; app: TestApp }> => {
  let app = await createTestApp({ sources })
  await app.advance(19 * SEC)
  const early = app.flights()
  if (failing) failing.fail = new Error('closed for lunch')
  await app.advance(20 * SEC)
  if (failing) failing.fail = undefined
  await app.advance(76 * SEC)
  const late = app.flights()
  await app.advance(10 * SEC)
  app = await app.restart()
  await app.advance(75 * SEC)
  await app.close()
  return { disk: app.storage, early, late, app }
}
const by = (flights: Flight[], id: string): Flight | undefined => flights.find((f) => f.aircraftId === id)
const identical = (found: Storage, wanted: Storage): void => {
  assert.deepEqual(readable(found), readable(wanted)) // says what differs
  assert.deepEqual(found.list(), wanted.list())
  for (const { name } of wanted.list()) assert.deepEqual(Buffer.from(found.read(name)!), Buffer.from(wanted.read(name)!), name)
}

acceptance('HIS-2', 'a source that may not be recorded wins, loses, changes a status and fails: no file differs', { samples: 12 }, async (check) => {
  const plain = await run([open().source])
  const secret = closed(), both = await run([open().source, secret.source], secret)

  // It really did all that on screen, or equal files would prove nothing.
  assert.equal(by(plain.early, CIRCLER)?.phase.value, 'level')
  assert.equal(by(both.early, CIRCLER)?.phase.value, 'descending')
  assert.equal(by(both.early, CIRCLER)?.position.source, CLOSED)
  assert.equal(by(both.early, LANDER)?.position.source, CLOSED)
  assert.equal(by(both.early, LANDER)?.registration?.value, 'N1SECRET')
  assert.deepEqual([by(both.early, FRESH)?.position.source, by(both.early, FRESH)?.callsign?.value], [OPEN, 'DAL300'])
  assert.ok(by(both.early, SECRET) && !by(plain.early, SECRET))
  check.sample(3)
  assert.deepEqual([by(both.late, LANDER)?.role.value, by(both.late, LANDER)?.landedHere], ['ground', true])
  assert.equal(by(plain.late, LANDER), undefined)
  assert.ok(secret.polls.length > 30)
  check.sample()

  // The files are worth comparing: they hold the open traffic, with the open source's own view of it.
  const files = plain.disk.list().map((f) => f.name)
  assert.ok(files.some((n) => n.startsWith('traffic-')) && files.includes('engine-state.json'), files.join(' '))
  const frames = plain.app.history!.range(START, START + 200 * SEC)
  assert.ok(frames.length > 25)
  const circler = frames.flatMap((f) => f.aircraft.filter((a) => a.aircraftId === CIRCLER))
  assert.ok(circler.length > 25 && circler.every((a) => a.status.phase.value === 'level' && a.position.source === OPEN))
  check.sample()

  identical(both.disk, plain.disk)
  check.sample(files.length)
  assert.deepEqual(both.app.history!.range(START, START + 200 * SEC), frames)
  assert.deepEqual(both.app.history!.movements(), plain.app.history!.movements())
  assert.ok(!plain.app.history!.movements().some((m) => m.aircraftId === LANDER && !m.partial), 'the landing was seen by the closed source only')
  check.sample(3)
  for (const { name, text } of readable(both.disk)) for (const trace of [CLOSED, SECRET, 'N1SECRET', 'DAL500', '4242']) assert.ok(!text.includes(trace) && !text.includes(trace.replace('icao:', '')), `${trace} is in ${name}`)
  check.sample(2)
})

// With the open source down, what it carried is held. The closed one goes on working and would say that some of it is gone.
acceptance('HIS-2', 'while the recordable source is down, the other does not decide who has gone: no file differs', { samples: 3 }, async (check) => {
  const outage = async (others: Source[]): Promise<{ disk: Storage; during: Flight[] }> => {
    const feedOne = open(), app = await createTestApp({ sources: [feedOne.source, ...others] })
    await app.advance(20 * SEC)
    feedOne.fail = new Error('down')
    await app.advance(70 * SEC)
    const during = app.flights()
    feedOne.fail = undefined
    await app.advance(60 * SEC)
    await app.close()
    return { disk: app.storage, during }
  }
  const plain = await outage([]), both = await outage([closed().source])
  assert.equal(by(plain.during, PARKED)?.held, true, 'nobody else can say that it has gone')
  assert.equal(by(both.during, PARKED), undefined, 'on screen the closed source decides')
  check.sample(2)
  identical(both.disk, plain.disk)
  check.sample()
})

acceptance('HIS-2', 'alone, such a source leaves nothing on disk', { samples: 2 }, async (check) => {
  const { disk, app, late } = await run([closed().source])
  assert.ok(late.length >= 3)
  check.sample()
  assert.equal(app.history?.index().frames ?? 0, 0)
  assert.deepEqual(app.history?.movements() ?? [], [])
  for (const { name, text } of readable(disk)) assert.ok(!/d0000\d|DAL\d00|closed-feed/.test(text), name)
  check.sample()
})

acceptance('HIS-2', 'nor does anything from a listing or a weather report reach the files', { samples: 3 }, async (check) => {
  const plain = await run([open().source])
  // The listing turns the circler, which passes, into an arrival, and gives every one a gate.
  const rows = [100, 200, 300, 400].map((flightNumber) => listed({ direction: flightNumber === 400 ? 'departure' : 'arrival', flightNumber, scheduledAt: START + 0.2 * HOUR, gate: 'SECRETGATE' }))
  const informed = await run([open().source, listing(() => ({ schedule: rows }), { intervalMs: 3000, idleIntervalMs: 3000 }).source, weatherSource(() => ({ observedAt: START - MIN, qnhHpa: 960 }), { id: 'sample-weather', intervalMs: 3000, idleIntervalMs: 3000 }).source])
  assert.deepEqual([by(plain.early, CIRCLER)?.role.value, by(informed.early, CIRCLER)?.role.value], ['passing', 'arriving'])
  assert.equal(by(informed.early, CIRCLER)?.role.source, LISTING)
  assert.notEqual(by(informed.early, CIRCLER)?.position.altCorrectedFt, undefined)
  check.sample()
  identical(informed.disk, plain.disk)
  check.sample(2)
})
