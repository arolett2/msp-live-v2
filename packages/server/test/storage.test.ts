import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createMemoryStorage, createRequestCounts, createVirtualClock, openStorage, writeSafely } from '@msp-live/server'
import type { Storage } from '@msp-live/server'
import { temporaryFolder } from '../../../tests/harness/folders.ts'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const text = (data: Uint8Array | undefined): string | undefined => data && new TextDecoder().decode(data)
const NOON = Date.parse('2026-01-15T12:00:00Z'), DAY = 86_400_000

test('a folder and the memory behave the same', () => {
  const dir = join(temporaryFolder('storage'), 'made', 'by', 'it')
  const disk = openStorage(dir)
  mkdirSync(join(dir, 'a-folder')) // not a file, so not listed
  for (const storage of [disk, createMemoryStorage()]) {
    assert.deepEqual(storage.list(), [])
    assert.equal(storage.read('a'), undefined)
    const data = bytes('one')
    storage.write('a', data)
    data[0] = 0
    storage.read('a')![1] = 0
    assert.equal(text(storage.read('a')), 'one', 'copies go in and out')
    storage.write('b', bytes('four'))
    storage.rename('a', 'b')
    assert.deepEqual(storage.list(), [{ name: 'b', bytes: 3 }])
    assert.throws(() => storage.rename('a', 'c'))
    storage.remove('b'); storage.remove('b')
    assert.deepEqual(storage.list(), [])
    for (const name of ['', '.', '..', '../a', 'a/b', 'a\\b', 'a\0']) {
      assert.throws(() => storage.write(name, data), /plain file name/, name)
      assert.throws(() => storage.read(name), /plain file name/, name)
      assert.throws(() => storage.remove(name), /plain file name/, name)
    }
  }
})

test('a file that cannot be read is an error, not a missing file', () => {
  const dir = temporaryFolder('storage-unreadable')
  mkdirSync(join(dir, 'a'))
  assert.throws(() => openStorage(dir).read('a'), /EISDIR/)
})

test('writeSafely leaves the old file whole when the write is cut off', () => {
  const storage = createMemoryStorage()
  writeSafely(storage, 'a', bytes('old'))
  assert.deepEqual(storage.list().map((f) => f.name), ['a'])
  const cut: Storage = { ...storage, rename: () => { throw new Error('killed') } }
  assert.throws(() => writeSafely(cut, 'a', bytes('new')), /killed/)
  assert.equal(text(storage.read('a')), 'old')
})

test('counts are saved before the request when asked for, and belong to one UTC day', async () => {
  const storage = createMemoryStorage(), clock = createVirtualClock(NOON), counts = createRequestCounts(storage, clock)
  counts.add('free', false)
  assert.deepEqual(storage.list(), [], 'a source without a daily limit costs no write')
  counts.add('limited', true); counts.add('limited', true)
  const again = createRequestCounts(storage, clock)
  assert.deepEqual([again.today('limited'), again.today('other')], [2, 0])
  await clock.advance(DAY / 2 - 1)
  assert.equal(again.today('limited'), 2)
  await clock.advance(1)
  assert.equal(again.today('limited'), 0)
  assert.equal(createRequestCounts(storage, clock).today('limited'), 0, 'yesterday’s file')
  again.add('limited', true)
  assert.equal(createRequestCounts(storage, clock).today('limited'), 1)
})

test('a computer clock that was wrong for a while does not lose the count of today', () => {
  const storage = createMemoryStorage()
  let now = NOON
  const clock = { now: () => now, setTimer: () => () => {} }, counts = createRequestCounts(storage, clock)
  for (let i = 0; i < 10; i++) counts.add('limited', true)
  for (const wrong of [NOON + DAY, NOON + 1500 * DAY, NOON - 1500 * DAY]) {
    now = wrong
    assert.equal(counts.today('limited'), 0)
    counts.add('limited', true)
    now = NOON
    assert.deepEqual([counts.today('limited'), createRequestCounts(storage, clock).today('limited')], [10, 10])
  }
  for (let day = 1; day <= 100; day++) { now = NOON + day * DAY; counts.add('limited', true) }
  assert.ok(storage.list()[0]!.bytes < 1000, 'old days are forgotten')
})

test('a request that cannot be saved is refused', () => {
  const full: Storage = { ...createMemoryStorage(), write: () => { throw new Error('ENOSPC') } }
  assert.throws(() => createRequestCounts(full, createVirtualClock(NOON)).add('limited', true), /ENOSPC/)
})

test('a damaged file counts as none, and names from outside do no harm', () => {
  const clock = createVirtualClock(NOON), dir = temporaryFolder('storage-damaged')
  for (const content of ['', '{', 'null', '[1]', '{"2026-01-15":null}', '{"2026-01-15":{"a":"9","b":-1,"c":1.5}}']) {
    writeFileSync(join(dir, 'request-counts.json'), content)
    const counts = createRequestCounts(openStorage(dir), clock)
    assert.deepEqual(['a', 'b', 'c', 'constructor'].map(counts.today), [0, 0, 0, 0], content)
  }
  const memory = createRequestCounts(undefined, clock)
  memory.add('a', true)
  assert.equal(memory.today('a'), 1)
})
