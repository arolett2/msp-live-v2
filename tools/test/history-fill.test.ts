import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHistoryStore, createMemoryStorage, createVirtualClock } from '@msp-live/server'
import type { Storage } from '@msp-live/server'
import type { AircraftId } from '@msp-live/model'
import { testPack } from '../../tests/harness/index.ts'
import { fillHistory } from '../history-fill.ts'

// How it is run, and that the frames are right, is in HIS-6. Here: what it does to the files, and the seam.
const MIN = 60_000, HOUR = 60 * MIN, NOW = Date.UTC(2026, 0, 15, 18, 20, 3), pack = testPack('testfield')
const fill = (storage: Storage, more: { hours?: number; force?: boolean; maxMb?: number } = {}) =>
  fillHistory({ storage, clock: createVirtualClock(NOW), pack, maxMb: 150, hours: 2, force: false, log() {}, ...more })
const file = (hour: number): string => `traffic-2026-01-15T${hour}.ndjson.gz`
const content = (storage: Storage) => Object.fromEntries(storage.list().map(({ name }) => [name, Buffer.from(storage.read(name)!).toString('latin1')]))

test('with a file in the way nothing changes; with force only the files of those hours are replaced', async () => {
  const disk = createMemoryStorage(), mine = new TextEncoder().encode('mine')
  for (const name of [file(12), file(16), file(18), 'engine-state.json', 'notes.txt']) disk.write(name, mine)
  const before = content(disk)
  assert.deepEqual(await fill(disk), { taken: [file(16), file(18)] })
  assert.deepEqual(content(disk), before)

  const done = await fill(disk, { force: true })
  assert.ok('written' in done)
  assert.deepEqual(done.written, [file(16), file(17), file(18)])
  const after = content(disk)
  assert.deepEqual(Object.keys(after).sort(), [...Object.keys(before), file(17)].sort())
  for (const name of [file(12), 'engine-state.json', 'notes.txt']) assert.equal(after[name], 'mine', name)
  const { from, to, frames, simulatedFrames } = done.index
  assert.deepEqual([from, to, frames, simulatedFrames], [NOW - 3000 - 2 * HOUR, NOW - 3000, 1441, 1441])

  // No aircraft of the quiet hour goes on as another one in the rush, and no flight begins before its own scenario.
  const store = createHistoryStore({ pack, clock: createVirtualClock(NOW), storage: disk, maxMb: 150, log() {} }), seam = from! + HOUR
  const ids = (a: number, b: number): Set<AircraftId> => new Set(store.range(a, b).flatMap((frame) => frame.aircraft.map((one) => one.aircraftId)))
  const quiet = ids(seam - 10 * MIN, seam - 1), rush = ids(seam, seam + 10 * MIN)
  assert.ok(quiet.size > 5 && rush.size > 50)
  assert.deepEqual([...quiet].filter((id) => rush.has(id)), [])
  const early = store.movements().filter((m) => m.t >= seam && m.t < seam + 5 * MIN)
  assert.ok(early.length > 5 && early.every((m) => m.since >= seam))
})

test('the size limit holds for the whole folder, and no old file of those hours is left among the new', async () => {
  const disk = createMemoryStorage(), old = new Uint8Array(100_000)
  for (const hour of [16, 17, 18]) disk.write(file(hour), old)
  const done = await fill(disk, { force: true, maxMb: 0.5 })
  assert.ok('written' in done && done.written.includes(file(18)) && !done.written.includes(file(16)))
  assert.ok(disk.list().reduce((sum, { bytes }) => sum + bytes, 0) <= 512 * 1024)
  for (const { name } of disk.list()) assert.ok(done.written.includes(name), `${name} is not new`)
  assert.equal(done.index.simulatedFrames, done.index.frames)
})

test('a number of hours that is none, or out of range, is named and refused', () => {
  for (const hours of ['abc', '0', '25']) {
    const { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, '../history-fill.ts'), '--hours', hours, '--dir', join(import.meta.dirname, 'never-made')], { encoding: 'utf8' })
    assert.deepEqual([status, stderr.includes('--hours') && stderr.includes(`"${hours}"`)], [1, true], stderr)
  }
})
