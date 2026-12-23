// Aircraft types: names, families and true sizes. Ports the identity half of js/types.js; which model is drawn for a
// type is said by the models themselves.
import { notBuilt } from '@msp-live/model'
import type { CatalogType } from '@msp-live/model'

export interface TypeFamily { id: string; name: string; types: string[] }
export interface TypeInfo {
  known: boolean
  type: string                         // the code as sent, in capitals; '' for none
  name: string                         // for an unknown type, the code or 'Unknown type'
  family?: string; familyName?: string
  generic: string                      // 'narrowbody'; from the size category when the type is unknown
  engines?: number; layout?: CatalogType['layout']
  lengthM?: number; spanM?: number
}
export interface Catalog {
  types: ReadonlyMap<string, CatalogType>
  families: TypeFamily[]               // 14, in the order the picker shows them
  info(typeCode: string | undefined, category?: string): TypeInfo
}
// `extra`: the `catalog` blocks of installed models. The built-in entry wins when both name a type.
export const createCatalog = (extra?: CatalogType[]): Catalog => notBuilt('createCatalog')
