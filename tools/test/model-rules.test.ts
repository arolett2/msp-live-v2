import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createCatalog } from '@msp-live/engine/shared'
import type { AircraftModel, Vec3 } from '@msp-live/model'
import { readGlb } from '@msp-live/server'
import type { GlbFacts } from '@msp-live/server'
import { fromFile } from '@msp-live/viewer'
import { makeGlb } from '../../tests/fixtures/made-glb.ts'
import { repositoryRoot, temporaryFolder } from '../../tests/harness/folders.ts'
import { checkModelFile, guessModel } from '../model-rules.ts'

const catalog = createCatalog(), A321 = { lengthM: 44.5, spanM: 35.8 }
const facts = (made: Parameters<typeof makeGlb>[0]): GlbFacts => readGlb(makeGlb(made))
/** The same aircraft lying along x, as many files on the internet do. */
function lyingAlongX(from: GlbFacts, nose: 1 | -1): GlbFacts {
  const turn = ([x, y, z]: Vec3): Vec3 => [z * nose, y, -x * nose], a = turn(from.min), b = turn(from.max)
  return { ...from, lowPoints: from.lowPoints.map(turn), min: a.map((v, i) => Math.min(v, b[i]!)) as Vec3, max: a.map((v, i) => Math.max(v, b[i]!)) as Vec3 }
}

test('size, unit, nose and wheels are told from the shape', () => {
  const ways: [string, GlbFacts, Partial<AircraftModel>][] = [
    ['as it should be', facts(A321), {}],
    ['centimetres', facts({ ...A321, unitsPerMetre: 100 }), { metresPerUnit: 0.01 }],
    ['feet', facts({ ...A321, unitsPerMetre: 1 / 0.3048 }), { metresPerUnit: 0.3048 }],
    ['backwards', facts({ ...A321, noseToMinusZ: true }), { noseAxis: '-z' }],
    ['along x', lyingAlongX(facts(A321), 1), { noseAxis: '+x' }],
    ['along x, backwards, in inches', lyingAlongX(facts({ ...A321, unitsPerMetre: 1 / 0.0254 }), -1), { noseAxis: '-x', metresPerUnit: 0.0254 }],
  ]
  for (const [what, file, want] of ways) {
    const { model } = guessModel(file, 'A321', catalog), { noseAxis, metresPerUnit, sizeM, wheels, lights, ...rest } = model
    assert.deepEqual({ ...(noseAxis ? { noseAxis } : {}), ...(metresPerUnit ? { metresPerUnit } : {}) }, want, what)
    assert.deepEqual([sizeM, rest], [{ length: 44.5, span: 35.8 }, {}], what)
    // The made aircraft has its nose wheel 0.39 of its length ahead, and two main wheels just behind the middle.
    assert.deepEqual(wheels?.map((w) => w.main).sort(), [false, true, true], what)
    const nose = wheels!.find((w) => !w.main)!.at, main = wheels!.filter((w) => w.main).map((w) => w.at)
    assert.ok(Math.abs(nose[2] - 0.39 * 44.5) < 0.1 && Math.abs(nose[0]) < 0.05 && nose[1] === 0, `${what}: ${String(nose)}`)
    assert.ok(main.every((at) => Math.abs(at[2] + 0.03 * 44.5) < 0.1 && Math.abs(Math.abs(at[0]) - 3.9) < 0.1), `${what}: ${main.join(' ')}`)
    assert.deepEqual(checkModelFile({ draws: [{ type: 'A321', fit: 'exact' }], ...model } as AircraftModel, file, catalog), [], `${what}: and then nothing is wrong`)
    assert.ok(lights!.leftWing![0] > 17 && lights!.rightWing![0] < -17 && lights!.tail![2] < -22 && lights!.landing![2] > 15, `${what}: lights on the right ends`)
    // Both ways of turning agree, so that wheels are where the wheels are drawn.
    assert.ok(file.lowPoints.some((p) => { const at = fromFile(model, p); return Math.hypot(at[0] - nose[0], at[2] - nose[2]) < 1 }), what)
  }
})

test('what cannot be told is said, not made up', () => {
  const bare = facts({ ...A321, gear: false, status: false }), { model: { lights: _, ...model }, said } = guessModel(bare, 'A321', catalog)
  assert.deepEqual(model, { sizeM: { length: 44.5, span: 35.8 } })
  assert.match(said.join('\n'), /nose points cannot be told/)
  const unknown = guessModel(facts({ lengthM: 25, spanM: 22 }), 'Q97X', catalog).model.catalog
  assert.deepEqual(unknown, { type: 'Q97X', name: 'Q97X', family: 'Q97X', generic: 'regional', engines: 2, layout: 'wing', lengthM: 25, spanM: 22 })
  assert.equal(guessModel(facts({ lengthM: 12, spanM: 10 }), 'generic:heli', catalog).model.catalog, undefined)
})

test('a file that does not fit its model.json', () => {
  const words = (more: Partial<AircraftModel>, file = facts(A321)): string =>
    checkModelFile({ draws: [{ type: 'A321', fit: 'exact' }], lights: {}, wheels: [{ at: [0, 0, 0], main: true }], ...more } as AircraftModel, file, catalog).map((p) => { assert.doesNotMatch(p.message, /\.$/, 'the tools end the sentence'); return p.message }).join('\n')
  assert.equal(words({}), '')
  assert.match(words({}, facts({ ...A321, unitsPerMetre: 100 })), /4,450 m long.*a real A321 is 44\.5.*centimetres: metresPerUnit should be 0\.01/)
  assert.match(words({ metresPerUnit: 0.01 }), /in millimetres|wrong size/)
  assert.match(words({ sizeM: { length: 30, span: 35.8 } }), /sizeM says 30/)
  assert.match(words({ draws: [{ type: 'B744', fit: 'exact' }], sizeM: { length: 44.5, span: 35.8 } }), /a real B744 is 70\.7.*stretched/)
  assert.match(words({ noseAxis: '-z' }), /nose seems to point the other way/)
  assert.match(words({ noseAxis: '+x' }), /wrong size/)
  assert.match(words({ statusPart: 'stripe', gearPart: 'legs', spinParts: [{ node: 'rotor', axis: [0, 1, 0], turnsPerSecond: 5 }] }), /"stripe".*\n.*"legs".*\n.*"rotor"/)
  assert.match(words({ draws: [{ type: 'Q97X', fit: 'exact' }] }), /size is not known[^]*Q97X is not known/)
  assert.match(words({ wheels: [{ at: [0, 3, 0], main: true }] }), /wheels are given at a height of 3 m/)
  assert.match(words({}, { ...facts(A321), triangles: 20_000 }), /20,000 triangles.*farFile/)
})

test('model:add writes nothing where it should not', () => {
  const root = temporaryFolder('model-add'), file = join(root, 'My Plane (1).glb')
  writeFileSync(file, makeGlb(A321))
  writeFileSync(join(root, 'text.glb'), 'not a model')
  mkdirSync(join(root, 'visuals'))
  const add = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(repositoryRoot, 'tools/model-add.ts'), ...args, '--root', root], { encoding: 'utf8' })
    assert.doesNotMatch(stdout + stderr, /\n\s+at /)
    return { status, said: stdout + stderr }
  }
  for (const [args, word] of [
    [[file, '--type', 'A321'], /licence/], [[file, '--licence', 'MIT'], /--type/], [[file, '--type', 'A321', '--licence', 'MIT', '--id', '../../out'], /cannot be the name/],
    [[file, '--type', 'A321', '--licence', 'MIT', '--airline', 'Delta'], /airline/], [[join(root, 'text.glb'), '--type', 'A321', '--licence', 'MIT'], /not a \.glb/], [['--colour', 'red'], /Use: /],
  ] as const) {
    const { status, said } = add(...args)
    assert.equal(status, 1, args.join(' '))
    assert.match(said, word)
    assert.deepEqual([readdirSync(root).sort(), readdirSync(join(root, 'visuals'))], [['My Plane (1).glb', 'text.glb', 'visuals'], []], args.join(' '))
  }
  const { status, said } = add(file, '--type', 'a321', '--airline', 'dal', '--private')
  assert.equal(status, 0, said)
  const model = JSON.parse(readFileSync(join(root, 'plugins/visuals/aircraft/my-plane-1/model.json'), 'utf8')) as AircraftModel
  assert.deepEqual([model.id, model.name, model.draws, model.licence], ['my-plane-1', 'Airbus A321 (DAL)', [{ type: 'A321', fit: 'exact', airline: 'DAL' }], undefined])
  assert.ok(!existsSync(join(root, 'visuals/aircraft')))
  assert.deepEqual(readdirSync(join(root, 'plugins/visuals')), ['aircraft'], 'the working folder is gone')
})
