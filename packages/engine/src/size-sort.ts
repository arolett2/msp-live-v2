// Largest and smallest by true length. Ports js/plane-size.js.
import { notBuilt } from '@msp-live/model'
import type { Catalog } from './catalog.ts'
import type { TypedAircraft } from './type-filter.ts'

export interface PlaneSize { lengthM: number; spanM: number }
export const planeSize = (catalog: Catalog, aircraft: TypedAircraft): PlaneSize | undefined => notBuilt('planeSize') // none for vehicles, helicopters and unknown types
export const feetWords = (metres: number): string => notBuilt('feetWords') // '146 ft'

export interface SizeRow { id: string; filteredOut: boolean; old: boolean; size?: PlaneSize }
// Shown before filtered out, current before old, known before unknown, then by length, then by id.
export const sortBySize = <T>(rows: T[], order: 'largest' | 'smallest', describe: (row: T) => SizeRow): T[] => notBuilt('sortBySize')
