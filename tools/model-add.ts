// Adds an aircraft model from a .glb file: makes its folder, copies the file and writes model.json, with what can be told
// from the file filled in. Says what it guessed and what looks wrong. Nothing else is changed.
//   npm run model:add -- file.glb --type A321 --licence CC-BY-4.0 [--airline DAL] [--id name] [--credit "who made it"]
//   npm run model:add -- file.glb --type A321 --private
// --type may also be a shape, such as generic:heli, for every helicopter without a model of its own.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createCatalog } from '@msp-live/engine/shared'
import { BadPayload } from '@msp-live/model'
import type { AircraftModel } from '@msp-live/model'
import { findVisuals, readGlb } from '@msp-live/server'
import type { GlbFacts } from '@msp-live/server'
import { checkModelFile, guessModel } from './model-rules.ts'

const USE = 'Use: npm run model:add -- file.glb --type A321 --licence CC-BY-4.0 [--airline DAL] [--id name] [--credit "who made it"]\nFor a model that stays on this computer, --private takes the place of --licence.'

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

function options() {
  const text = { type: 'string' } as const
  try {
    return parseArgs({ allowPositionals: true, options: { type: text, airline: text, id: text, licence: text, credit: text, root: text, private: { type: 'boolean', default: false } } })
  } catch (error) { return stop(`${(error as Error).message}\n${USE}`) }
}
const { values, positionals: [file, ...more] } = options()
if (file === undefined || more.length > 0) stop(`Name one .glb file.\n${USE}`)
if (values.type === undefined) stop(`Say which aircraft it is, with --type.\n${USE}`)
if (values.licence === undefined && !values.private) {
  stop(`Say under which licence the model may be used, with --licence. A model whose licence is not known may only be used on this computer: add --private, and it goes into plugins/, which is never published.\n${USE}`)
}
const isShape = /^generic:/i.test(values.type), type = isShape ? values.type.toLowerCase() : values.type.toUpperCase(), airline = values.airline?.toUpperCase()

let facts: GlbFacts
try { facts = readGlb(readFileSync(file)) } catch (error) {
  if (error instanceof BadPayload) stop(`${file} cannot be used: ${error.message}.`)
  const { code } = error as NodeJS.ErrnoException
  if (code === undefined) throw error
  stop(code === 'ENOENT' ? `There is no file ${file}.` : `${file} cannot be read (${code}).`)
}

const root = resolve(values.root ?? fileURLToPath(new URL('../', import.meta.url))), origin = values.private ? 'private' : 'public'
const visuals = join(root, values.private ? 'plugins/visuals' : 'visuals')
const id = values.id ?? basename(file).replace(/\.glb$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const folder = join(visuals, 'aircraft', id)
if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) stop(`"${id}" cannot be the name of the folder. Give one of lower-case letters, digits and hyphens with --id.`)
if (existsSync(folder)) stop(`There is already a model called "${id}": ${folder}\nNothing was changed. Choose another name with --id, or delete that folder first.`)

const known = createCatalog(), guess = guessModel(facts, type, known), info = known.info(type)
const model: AircraftModel = {
  modelVersion: 1, kind: 'aircraft', id, name: `${isShape ? id : info.name}${airline ? ` (${airline})` : ''}`, file: 'model.glb',
  draws: [{ type, fit: isShape ? 'scaled' : 'exact', ...(airline ? { airline } : {}) }],
  ...guess.model,
  credit: values.credit ?? 'Maker not given', ...(values.licence === undefined ? {} : { licence: values.licence }),
}

// Made complete beside its place and judged there as the server will, so that a refused one leaves nothing behind.
mkdirSync(visuals, { recursive: true })
const beside = mkdtempSync(join(visuals, '.adding-'))
try {
  const made = join(beside, 'aircraft', id)
  mkdirSync(made, { recursive: true })
  copyFileSync(file, join(made, 'model.glb'))
  writeFileSync(join(made, 'model.json'), `${JSON.stringify(model, null, 2)}\n`)
  const errors = findVisuals([{ dir: beside, origin }]).problems.filter((problem) => problem.severity === 'error')
  if (errors.length > 0) {
    console.error(`${file} was not added.\n${errors.map(({ message }) => `- ${message}.`).join('\n')}`)
    process.exitCode = 1
  } else {
    mkdirSync(dirname(folder), { recursive: true })
    renameSync(made, folder)
    const problems = checkModelFile(model, facts, createCatalog(model.catalog ? [model.catalog] : []))
    console.log([
      `Added "${id}" for ${type}${airline ? ` of ${airline}` : ''}: ${folder}`, ...guess.said,
      ...(values.credit === undefined ? ['Nobody is named as its maker: write that into "credit" in model.json.'] : []),
      ...problems.map(({ message }) => `Look at this: ${message}.`),
      'See it at /models.html on the running app. To take it away, delete the folder.',
    ].join('\n'))
  }
} finally { rmSync(beside, { recursive: true, force: true }) }
