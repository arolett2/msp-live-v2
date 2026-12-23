// Which model draws an aircraft. Pure, and used by the page, the models page and the tools.
import type { Catalog } from '@msp-live/engine/shared'
import type { AircraftKind, VisualsReply } from '@msp-live/model'
import { notBuilt } from '@msp-live/model'

export type UsableModel = VisualsReply['aircraft'][number]
export interface ModelNeed { type?: string; airline?: string /* the callsign's three letters */; kind: AircraftKind; category?: string }

export interface ModelChoice { model: UsableModel; step: 'airline-exact' | 'exact' | 'airline-scaled' | 'scaled' | 'generic-type' | 'generic-size' }

/** Best first. The page takes the first that loads; `light` leaves out those over 10,000 triangles without a farFile. */
export function chooseModels(models: readonly UsableModel[], need: ModelNeed, catalog: Catalog, options?: { light?: boolean }): ModelChoice[] {
  return notBuilt('chooseModels')
}
