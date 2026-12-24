// PAR-3P, private: tools/compare/ makes every pair of pictures, old and new, without errors. A fresh reviewer then judges
// them. They stay in plugins/compare/, which this repository does not track, because they show the owner's map and names.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, basename } from 'node:path'
import { acceptance, repositoryRoot, testPack } from '../harness/index.ts'
import { PICTURE, lookOf, nameOf, sameCamera, unlike, wantedPairs } from '../fixtures/pairs.ts'
import type { PairReport, PictureInfo } from '../fixtures/pairs.ts'
import { readPng } from '../fixtures/stage.ts'
import type { Picture } from '../fixtures/stage.ts'
import { runTool } from '../fixtures/tool.ts'

const OUT = join('plugins', 'compare')
const SIDES = ['old', 'new'] as const

acceptance('PAR-3P', 'a picture of old and new for 13 views by day and by night, 3 cameras and the ground map', { browser: true, samples: 60, timeoutMs: 9.5 * 60_000 }, async (check) => {
  const wanted = wantedPairs(testPack('kmsp')), began = Date.now()
  assert.equal(wanted.length, 13 * 2 + 3 + 1)
  const { code, output } = await runTool(check, ['tools/compare/index.ts', '--out', OUT], 8.5 * 60_000)
  assert.equal(code, 0, `tools/compare: ${output}`)
  const folder = join(repositoryRoot, OUT), list = join(folder, 'pairs.json')
  assert.ok(existsSync(list) && statSync(list).mtimeMs >= began - 1000, `tools/compare wrote no list: ${output}`)
  const report = JSON.parse(readFileSync(list, 'utf8')) as PairReport

  assert.deepEqual(report.errors, [], 'no page had an error')
  assert.deepEqual(report.outside, [], 'nothing outside this computer was asked for')
  assert.ok(report.tiles.old > 0 && report.tiles.new > 0, `both had local map tiles: ${JSON.stringify(report.tiles)}`)
  assert.deepEqual(report.pairs.map(nameOf).sort(), [...wanted].sort(), 'every pair, once')

  const read = (what: string, file: string, size: { width: number; height: number }): Picture => {
    assert.equal(basename(file), file, `${what}: a file name without a folder`)
    const path = join(folder, file)
    assert.ok(existsSync(path) && statSync(path).mtimeMs >= began - 1000, `${what}: ${file} was made now`)
    const picture = readPng(readFileSync(path))
    assert.deepEqual([picture.width, picture.height], [size.width, size.height], `${what}: its size`)
    return picture
  }
  const files = new Set<string>(), daylight = new Map<string, number>(), days = { old: new Map<string, Picture>(), new: new Map<string, Picture>() }
  for (const pair of [...report.pairs].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) { // 'day' comes before 'night'
    const name = nameOf(pair)
    const pictures = SIDES.map((side) => {
      const what = `${name}, ${side}`, info: PictureInfo = pair[side], picture = read(what, info.file, PICTURE), look = lookOf(picture)
      assert.ok(!files.has(info.file), `${what}: a picture of its own`)
      files.add(info.file)
      // Text and panels alone give a handful of colours. The night is dark, but its lights and its panels are not.
      assert.ok(look.spread >= 5 && look.colours >= 12, `${what}: there is something in it (${JSON.stringify(look)})`)
      if (pair.kind === 'view' && pair.light === 'day') { daylight.set(`${pair.view} ${side}`, look.mean); days[side].set(pair.view, picture) }
      if (pair.kind === 'view' && pair.light === 'night') assert.ok(look.mean < 0.85 * daylight.get(`${pair.view} ${side}`)!, `${what}: darker than by day, not ${look.mean.toFixed(0)} against ${daylight.get(`${pair.view} ${side}`)!.toFixed(0)}`)
      check.sample()
      return picture
    })
    assert.ok(unlike(pictures[0]!, pictures[1]!) > 0, `${name}: two apps, not one picture twice`)
    read(`${name}, side by side`, pair.both, { width: 2 * PICTURE.width, height: PICTURE.height })
    assert.ok(!files.has(pair.both), `${name}: a picture of its own`)
    files.add(pair.both)

    // The same moment of the same traffic, seen from the same place.
    assert.ok(pair.old.aircraft.length >= (pair.kind === 'ground' ? 5 : 20), `${name}: ${pair.old.aircraft.length} aircraft`)
    assert.deepEqual(pair.new.aircraft, pair.old.aircraft, `${name}: the same aircraft`)
    if (pair.kind === 'view') sameCamera(name, pair.old.camera, pair.new.camera)
    if (pair.kind === 'camera') for (const side of SIDES) {
      assert.equal(pair[side].film?.camera, pair.camera, `${name}, ${side}: its film is running`)
      if (pair.camera !== 'tour') assert.ok(pair[side].film?.aircraft && pair[side].film.aircraft === pair.old.film?.aircraft, `${name}: both follow the same aircraft`)
    }
  }
  // Each side has its own view and not one of the others.
  for (const side of SIDES) {
    const views = [...days[side]]
    for (const [i, [view, picture]] of views.entries()) for (const [other, another] of views.slice(i + 1)) {
      assert.ok(unlike(picture, another) > 1, `${side}: "${view}" and "${other}" show the same`)
    }
  }
})

acceptance('PAR-3P', 'the pictures cannot get into a folder that is tracked', { browser: true, samples: 2 }, async (check) => {
  for (const out of [join('docs', 'compare'), join('plugins', '..', 'compare')]) {
    const { code, output } = await runTool(check, ['tools/compare/index.ts', '--out', out], 60_000)
    assert.ok(code !== 0 && code !== null && /plugins/.test(output), `--out ${out} is refused, and it says what to use: ${code} ${output}`)
    assert.ok(!existsSync(join(repositoryRoot, out)), 'nothing was written')
    check.sample()
  }
})
