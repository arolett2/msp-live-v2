// The aircraft type filter. Ports js/typefilter.js. Selections are values: every change gives a new one.
import { notBuilt } from '@msp-live/model'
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
export const typeFilterActive = (selection: TypeSelection): boolean => notBuilt('typeFilterActive')
export const passesTypeFilter = (selection: TypeSelection, catalog: Catalog, aircraft: TypedAircraft): boolean => notBuilt('passesTypeFilter')
export const toggleType = (selection: TypeSelection, option: Pick<TypeOption, 'kind' | 'id'>): TypeSelection => notBuilt('toggleType')
export const typeOptions = (selection: TypeSelection, catalog: Catalog, aircraft: TypedAircraft[], query: string): TypeOption[] => notBuilt('typeOptions')
export const typeFilterWords = (selection: TypeSelection, catalog: Catalog): string => notBuilt('typeFilterWords') // 'CRJ9, A321'
