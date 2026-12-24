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
type Origin = 'public' | 'private'
type Found = { origin: Origin } & ReturnType<typeof findVisuals>
const root = resolve(options().root ?? fileURLToPath(new URL('../', import.meta.url)))
const dirs = { public: join(root, 'visuals'), private: join(root, 'plugins/visuals') }
// One in plugins/ may have the name of a public one.
const nameOf = (origin: Origin, item: string): string => `${origin === 'private' ? 'plugins/visuals/' : ''}${item}`
const [open, own] = (['public', 'private'] as const).map((origin) => ({ origin, ...findVisuals([{ dir: dirs[origin], origin }]) })) as [Found, Found]
const models = [...open.models, ...own.models], maps = [...open.maps, ...own.maps]
const catalog = createCatalog(models.flatMap((model) => model.catalog ?? []))

const found = [open, own].flatMap(({ origin, problems }) => problems.map(({ kind, id, severity, message }) => ({ item: nameOf(origin, `${kind}/${id}`), severity, message })))
for (const model of models) {
  const facts = readGlb(readFileSync(join(dirs[model.origin], 'aircraft', model.id, model.file)))
  for (const problem of checkModelFile(model, facts, catalog)) found.push({ item: nameOf(model.origin, `aircraft/${model.id}`), ...problem })
}
const items = [...new Set([...models.map(({ id, origin }) => nameOf(origin, `aircraft/${id}`)), ...maps.map(({ id, origin }) => nameOf(origin, `map/${id}`)), ...found.map(({ item }) => item)])].sort()
for (const item of items) {
  const mine = found.filter((one) => one.item === item)
  console.log(mine.length === 0 ? `${item}: good` : mine.map(({ severity, message }) => `${item}: ${severity}: ${message}.`).join('\n'))
}
const broken = new Set(found.filter(({ severity }) => severity === 'error').map(({ item }) => item)).size
console.log(`${items.length} looked at, ${broken} cannot be used.`)
process.exitCode = broken > 0 ? 1 : 0
