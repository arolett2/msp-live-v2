// Which model draws an aircraft. Pure, and used by the page, the models page and the tools.
import { genericOfCategory } from '@msp-live/engine/shared'
import type { Catalog, TypeInfo } from '@msp-live/engine/shared'
import type { AircraftKind, AircraftModel, Vec3, VisualsReply } from '@msp-live/model'

export type UsableModel = VisualsReply['aircraft'][number]
export interface ModelNeed { type?: string; airline?: string /* the callsign's three letters */; kind: AircraftKind; category?: string }

export interface ModelChoice { model: UsableModel; step: 'airline-exact' | 'exact' | 'airline-scaled' | 'scaled' | 'generic-type' | 'generic-size' }

const LIGHT_TRIANGLES = 10_000

// What the aircraft was seen to be wins over a type code that says otherwise: a van or a helicopter sending an airliner's
// code is not drawn as an airliner, nor at its size. Undefined: go by the kind and the category.
function believed(need: ModelNeed, catalog: Catalog): TypeInfo | undefined {
  const info = catalog.info(need.type)
  if (info.type === '' || need.kind === 'vehicle') return undefined
  return need.kind === 'heli' && info.known && info.generic !== 'heli' ? undefined : info
}

/** Best first. The page takes the first that loads; `light` leaves out those over 10,000 triangles without a farFile. */
export function chooseModels(models: readonly UsableModel[], need: ModelNeed, catalog: Catalog, options?: { light?: boolean }): ModelChoice[] {
  const info = believed(need, catalog), byCategory = genericOfCategory(need.category)
  const type = info?.type, shapeOfType = info?.known ? info.generic : undefined
  const shapesOfSize = need.kind === 'vehicle' || need.kind === 'heli' ? [need.kind] : [byCategory, need.kind === 'light' ? 'light' : 'narrowbody']

  const steps: [ModelChoice['step'], (use: UsableModel['draws'][number]) => boolean][] = [
    ['airline-exact', (use) => use.type === type && use.fit === 'exact' && use.airline !== undefined],
    ['exact', (use) => use.type === type && use.fit === 'exact'],
    ['airline-scaled', (use) => use.type === type && use.airline !== undefined],
    ['scaled', (use) => use.type === type],
    ['generic-type', (use) => use.type === `generic:${shapeOfType}`],
    ...shapesOfSize.map((shape): typeof steps[number] => ['generic-size', (use) => use.type === `generic:${shape}`]),
  ]
  const chosen = new Map<UsableModel, ModelChoice>()
  for (const [step, fits] of steps) for (const model of models) {
    if (chosen.has(model) || (options?.light && model.triangles > LIGHT_TRIANGLES && !model.farFile)) continue
    // A model in one airline's colours is for that airline only.
    if (model.draws.some((use) => (use.airline === undefined || use.airline === need.airline) && fits(use))) chosen.set(model, { model, step })
  }
  return [...chosen.values()]
}

// Length and span by ADS-B category, for an aircraft whose type is not known.
const SIZES: ReadonlyMap<string, [lengthM: number, spanM: number]> = new Map(Object.entries({ A1: [9, 11], A2: [17, 17], A3: [38, 35], A4: [47, 38], A5: [65, 62] }))

/** The size to draw a chosen model at: the type's true size, else for a generic aeroplane the usual size of its category,
 * else the model's own. The model is stretched to it: width by span, the rest by length. Undefined when nobody says. */
export function drawnSize({ model, step }: ModelChoice, need: ModelNeed, catalog: Catalog): { lengthM: number; spanM: number } | undefined {
  const { lengthM, spanM } = believed(need, catalog) ?? {}
  if (lengthM !== undefined && spanM !== undefined) return { lengthM, spanM }
  const usual = step === 'generic-size' && (need.kind === 'jet' || need.kind === 'light') ? SIZES.get(need.category ?? '') : undefined
  return usual ? { lengthM: usual[0], spanM: usual[1] } : model.sizeM && { lengthM: model.sizeM.length, spanM: model.sizeM.span }
}

/** From the file's own units and axes to the aircraft's: metres, x to the left wing, y up, z to the nose. */
export function fromFile({ noseAxis = '+z', metresPerUnit = 1 }: Pick<AircraftModel, 'noseAxis' | 'metresPerUnit'>, [x, y, z]: Vec3): Vec3 {
  const turned: Vec3 = noseAxis === '+z' ? [x, y, z] : noseAxis === '-z' ? [-x, y, -z] : noseAxis === '+x' ? [-z, y, x] : [z, y, -x]
  return turned.map((v) => v * metresPerUnit) as Vec3
}

/** How far a model is stretched for this size: its width by the span, the rest by the length. */
export function stretch(model: UsableModel, size: { lengthM: number; spanM: number } | undefined, catalog: Catalog): Vec3 {
  const own = model.sizeM ?? catalogSize(model, catalog)
  if (!own || !size) return [1, 1, 1]
  const along = size.lengthM / own.length
  return [size.spanM / own.span, along, along]
}
// A model that does not say its size has that of the first type it stands for exactly.
function catalogSize({ draws }: UsableModel, catalog: Catalog): AircraftModel['sizeM'] {
  for (const { type, fit } of draws) {
    const { lengthM, spanM } = catalog.info(type)
    if (fit === 'exact' && lengthM !== undefined && spanM !== undefined) return { length: lengthM, span: spanM }
  }
  return undefined
}

/** What this model takes the place of, for the first thing it draws: the next best one made for the same. */
export function replacedBy(model: UsableModel, models: readonly UsableModel[], catalog: Catalog): UsableModel | undefined {
  const { type, airline } = model.draws[0]!
  const same = models.filter(({ draws }) => draws.some((use) => use.type === type && (use.airline === undefined || use.airline === airline)))
  const best = type.startsWith('generic:') ? same : chooseModels(same, { type, kind: 'jet', ...(airline ? { airline } : {}) }, catalog).map((choice) => choice.model)
  return best[best.indexOf(model) + 1]
}
