import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPack } from '../../tests/harness/test-app.ts'
import { outFolder } from '../compare/index.ts'
import { groundColours } from '../compare/tiles.ts'
import { createTraffic, serveFeed } from '../compare/traffic.ts'

test('pictures go nowhere but into a folder inside plugins/', () => {
  const root = '/a/repository'
  assert.deepEqual(outFolder('plugins/compare', root), { folder: '/a/repository/plugins/compare' })
  assert.deepEqual(outFolder('/a/repository/plugins/one/two', root), { folder: '/a/repository/plugins/one/two' })
  for (const out of [undefined, '', 'plugins', 'docs/compare', 'plugins/../compare', 'plugins-2/compare', '/tmp/compare', '..']) {
    const said = outFolder(out, root)
    assert.ok('refused' in said && said.refused.includes('plugins/'), `${out} is refused`)
  }
})
test('two pages that ask between the same two answers get the same reports, each with its age', () => {
  const start = Date.UTC(2026, 0, 15, 18), one = createTraffic(testPack('kmsp'), start), two = createTraffic(testPack('kmsp'), start)
  const early = one.rowsAt(start + 20_000), late = two.rowsAt(start + 21_500)
  assert.ok(early.length > 100)
  assert.deepEqual(late.map((row) => ({ ...row, seen_pos: 0 })), early.map((row) => ({ ...row, seen_pos: 0 })))
  for (const [i, row] of late.entries()) assert.ok(Math.abs(Number(row['seen_pos']) - Number(early[i]!['seen_pos']) - 1.5) < 1e-9)
  assert.notDeepEqual(one.rowsAt(start + 22_000).map(({ lat }) => lat), early.map(({ lat }) => lat), 'the next answer is another')
  assert.throws(() => one.rowsAt(start + 19_000), RangeError)
})
test('the feed answers for the held time, and says when it was asked', async () => {
  const start = Date.UTC(2026, 0, 15, 18), clock = { now: start }, feed = await serveFeed(createTraffic(testPack('kmsp'), start), () => clock.now)
  try {
    const ask = async () => await (await fetch(feed.url)).json() as { now: number; ac: { seen_pos: number }[] }
    const first = await ask()
    clock.now += 500
    const second = await ask()
    assert.ok(feed.askedAt > 0 && Math.abs(first.now - feed.askedAt - 1000) < 1000)
    assert.ok(Math.abs(second.ac[0]!.seen_pos - first.ac[0]!.seen_pos - 0.5) < 1e-9)
  } finally { await feed.close() }
})
test('a place on the ground has about the same colour in the tiles of two zooms', () => {
  const near = (a: number[], b: number[]): number => Math.max(...a.map((value, i) => Math.abs(value - b[i]!)))
  const coarse = groundColours(15), fine = groundColours(16)
  let same = 0, other = 0
  for (let i = 0; i < 200; i++) {
    const u = 0.241 + i * 1e-6, v = 0.36
    same += near(coarse(u, v), fine(u, v)); other += near(coarse(u, v), coarse(u + 0.001, v))
  }
  assert.ok(same < 0.6 * other, `${same / 200} against ${other / 200}`)
})
