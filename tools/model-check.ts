// Checks every model and map folder, the public ones and your own, and says in a line what is wrong with each.
//   npm run model:check
// Ends with 1 when something cannot be used.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createCatalog } from '@msp-live/engine/shared'
import { findVisuals, readGlb } from '@msp-live/server'
import { checkModelFile } from './model-rules.ts'

function options(): { root?: string } {
  try { return parseArgs({ options: { root: { type: 'string' } } }).values } catch (error) {
    console.error(`${(error as Error).message}\nUse: npm run model:check`)
    process.exit(1)
  }
}
const root = resolve(options().root ?? fileURLToPath(new URL('../', import.meta.url)))
const dirs = { public: join(root, 'visuals'), private: join(root, 'plugins/visuals') }
const { models, maps, problems } = findVisuals([{ dir: dirs.public, origin: 'public' }, { dir: dirs.private, origin: 'private' }])
const catalog = createCatalog(models.flatMap((model) => model.catalog ?? []))

const found = [...problems.map(({ kind, id, severity, message }) => ({ item: `${kind}/${id}`, severity, message }))]
for (const model of models) {
  const facts = readGlb(readFileSync(join(dirs[model.origin], 'aircraft', model.id, model.file)))
  for (const problem of checkModelFile(model, facts, catalog)) found.push({ item: `aircraft/${model.id}`, ...problem })
}
const items = [...new Set([...models.map(({ id }) => `aircraft/${id}`), ...maps.map(({ id }) => `map/${id}`), ...found.map(({ item }) => item)])].sort()
for (const item of items) {
  const mine = found.filter((one) => one.item === item)
  console.log(mine.length === 0 ? `${item}: good` : mine.map(({ severity, message }) => `${item}: ${severity}: ${message}.`).join('\n'))
}
const broken = new Set(found.filter(({ severity }) => severity === 'error').map(({ item }) => item)).size
console.log(`${items.length} looked at, ${broken} cannot be used.`)
process.exitCode = broken > 0 ? 1 : 0
