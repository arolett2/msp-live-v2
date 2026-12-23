// The aircraft type filter. Ports js/typefilter.js. Selections are values: every change gives a new one.
// An aircraft passes when nothing is selected, or when any selected option matches it: its exact type, its family, or
// "Unknown" (no type, or one the catalog does not know and that was not itself selected).
import type { Catalog } from './catalog.ts'

export interface TypeSelection { types: ReadonlySet<string>; families: ReadonlySet<string>; unknown: boolean }
export const NO_TYPES: TypeSelection = { types: new Set(), families: new Set(), unknown: false }
export interface TypedAircraft { typeCode?: string | undefined; category?: string | undefined }
export interface TypeOption {
  kind: 'family' | 'type' | 'unknown'
  id: string; label: string; detail: string
  count: number
  selected: boolean
}

export const typeFilterActive = ({ types, families, unknown }: TypeSelection): boolean => types.size > 0 || families.size > 0 || unknown

export const passesTypeFilter = (selection: TypeSelection, catalog: Catalog, { typeCode, category }: TypedAircraft): boolean => {
  if (!typeFilterActive(selection)) return true
  const { type, known, family } = catalog.info(typeCode, category)
  if (selection.types.has(type)) return true
  return known ? selection.families.has(family!) : selection.unknown
}

export const toggleType = (selection: TypeSelection, { kind, id }: Pick<TypeOption, 'kind' | 'id'>): TypeSelection => {
  if (kind === 'unknown') return { ...selection, unknown: !selection.unknown }
  const field = kind === 'family' ? 'families' : 'types', ids = new Set(selection[field])
  if (!ids.delete(id)) ids.add(id)
  return { ...selection, [field]: ids }
}

// What to offer: families in the catalog's order, then exact types, then Unknown. `count` is how many of `aircraft` it
// matches. Without a query: what is here now and what is selected. With one: every option whose code or name holds it,
// so a type can be chosen before one shows up.
export const typeOptions = (selection: TypeSelection, catalog: Catalog, aircraft: TypedAircraft[], query: string): TypeOption[] => {
  const wanted = query.trim().toUpperCase()
  const holds = (...texts: (string | undefined)[]): boolean => texts.some((text) => text?.toUpperCase().includes(wanted))
  const ofType = new Map<string, number>(), ofFamily = new Map<string, number>()
  const add = (counts: Map<string, number>, id: string): void => { counts.set(id, (counts.get(id) ?? 0) + 1) }
  let unknown = 0
  for (const { typeCode, category } of aircraft) {
    const { type, known, family } = catalog.info(typeCode, category)
    if (type) add(ofType, type)
    if (known) add(ofFamily, family!)
    else unknown++
  }

  const families = catalog.families.map(({ id, name, types }): TypeOption => ({
    kind: 'family', id, label: name, detail: types.filter((type) => ofType.has(type)).join(' ') || 'none here now', count: ofFamily.get(id) ?? 0, selected: selection.families.has(id),
  })).filter(({ id, label, count, selected }) => (wanted ? holds(id, label) : count > 0 || selected))

  const codes = new Set([...ofType.keys(), ...selection.types, ...(wanted ? catalog.types.keys() : [])])
  const types = [...codes].filter((id) => !wanted || holds(id, catalog.types.get(id)?.name, catalog.info(id).familyName)).map((id): TypeOption => ({
    kind: 'type', id, label: id, detail: catalog.types.get(id)?.name ?? 'not in the type catalog', count: ofType.get(id) ?? 0, selected: selection.types.has(id),
  })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))

  // A code typed in full comes first of all, so that Enter picks it.
  const options = [...types.filter(({ id }) => id === wanted), ...families, ...types.filter(({ id }) => id !== wanted)]
  if (selection.unknown || holds('Unknown')) {
    options.push({ kind: 'unknown', id: 'unknown', label: 'Unknown type', detail: 'no type reported, or not in the catalog', count: unknown, selected: selection.unknown })
  }
  return options
}

// 'CRJ9, A321', or 'Boeing 737, CRJ9 +2'
export const typeFilterWords = ({ types, families, unknown }: TypeSelection, catalog: Catalog): string => {
  const parts = [...[...families].map((id) => catalog.families.find((family) => family.id === id)?.name ?? id), ...types, ...(unknown ? ['Unknown type'] : [])]
  return parts.length <= 3 ? parts.join(', ') : `${parts.slice(0, 2).join(', ')} +${parts.length - 2}`
}
