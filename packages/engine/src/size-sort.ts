// Largest and smallest by true length. Ports js/plane-size.js.
import { FT_M } from '@msp-live/model'
import type { Catalog } from './catalog.ts'
import type { TypedAircraft } from './type-filter.ts'

export interface PlaneSize { lengthM: number; spanM: number }
// None for vehicles, helicopters and unknown types: a size category is good enough to draw with, not to compare by.
export const planeSize = (catalog: Catalog, { typeCode, category }: TypedAircraft): PlaneSize | undefined => {
  const { family, lengthM, spanM } = catalog.info(typeCode)
  if (category === 'A7' || category?.startsWith('C') || family === 'HELI' || !lengthM || !spanM) return undefined
  return { lengthM, spanM }
}
export const feetWords = (metres: number): string => `${Math.round(metres / FT_M)} ft` // '146 ft'

export interface SizeRow { id: string; filteredOut: boolean; old: boolean; size?: PlaneSize }
// Shown before filtered out, current before old, known before unknown, then by length, then by id. The first three hold
// in either direction. Lengths are compared before they are rounded, and the id keeps equals in place at each refresh.
export const sortBySize = <T>(rows: T[], order: 'largest' | 'smallest', describe: (row: T) => SizeRow): T[] => {
  const sign = order === 'largest' ? -1 : 1
  return rows.map((row) => ({ row, ...describe(row) }))
    .sort((a, b) => Number(a.filteredOut) - Number(b.filteredOut) || Number(a.old) - Number(b.old) || Number(!a.size) - Number(!b.size) ||
      (a.size && b.size ? sign * (a.size.lengthM - b.size.lengthM) : 0) || a.id.localeCompare(b.id))
    .map(({ row }) => row)
}
